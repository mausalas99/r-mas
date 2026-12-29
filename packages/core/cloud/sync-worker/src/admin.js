import { validatePassword } from './auth.js';
import { mintRecoveryForUser } from './auth-recovery.js';
import { decodeRoomState } from './crypto-at-rest.js';
import { SyncError } from './errors.js';
import { summarizeMutationOpsJson } from './mutation-guard.mjs';
import { hashPassword } from './password.js';
import { QUOTAS } from './quotas.js';
import { randomRoomCode, ROOM_CODE_ALPHABET } from './rooms.js';
import { readWrappedFields } from './room-dek.js';
import { assertServiceConfigPin } from './admin-pin.js';
import { ADMIN_ROLES } from './admin-roles.js';
// Namespace import: only the R+ core copy has handleServiceConfigAdmin (HF/Neumo vendor this file).
import * as salaAllowlist from './sala-allowlist.js';
import { decideSalaRequest, listSalaRequests } from './sala-requests.js';
import { recordArchiveBackup } from './ward-archive.js';
import { userFromAuthHeader } from './session.js';
import { assertNotRateLimited, clientIp, rateLimitKeys, recordAuthFailure } from './rate-limit.mjs';
import { loadRoomState, refattenRoomCore } from './sync.js';
const PROMOTABLE_ROLES = new Set(['admin', 'program_admin', 'member']);
const OPS_JSON_TRUNC = 500;
const DEFAULT_MUTATIONS_LIMIT = 50;

/** @param {string} a @param {string} b */
export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * @param {Request} request
 * @param {{ SYNC_ADMIN_KEY?: string }} env
 * @param {{ role?: string } | null} user
 */
export function assertAdmin(request, env, user) {
  const adminKey = env.SYNC_ADMIN_KEY;
  const headerKey = request.headers.get('X-Sync-Admin-Key') ?? '';
  if (adminKey && timingSafeEqual(headerKey, adminKey)) {
    return;
  }
  const role = user?.role;
  if (role && ADMIN_ROLES.has(role)) {
    return;
  }
  throw new SyncError('forbidden', 'Se requiere rol admin o clave de administración.');
}

/** @param {Request} request */
async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
}

/** @param {import('@cloudflare/workers-types').D1Database} db */
async function generateUniqueRoomCode(db) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const code = randomRoomCode(6);
    const existing = await db
      .prepare('SELECT id FROM rooms WHERE code = ? COLLATE NOCASE')
      .bind(code)
      .first();
    if (!existing) return code;
  }
  throw new SyncError('error', 'No se pudo generar un código de sala único.');
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function requireAdminUser(db, request, env) {
  const user = await userFromAuthHeader(db, request);
  // A wrong X-Sync-Admin-Key is a guess at the key: limited per IP like a wrong password.
  const headerKey = request.headers.get('X-Sync-Admin-Key') ?? '';
  if (headerKey) {
    const rlKeys = rateLimitKeys('adminkey', clientIp(request), 'key');
    await assertNotRateLimited(db, rlKeys);
    if (!env.SYNC_ADMIN_KEY || !timingSafeEqual(headerKey, env.SYNC_ADMIN_KEY)) await recordAuthFailure(db, rlKeys);
  }
  assertAdmin(request, env, user);
  return user;
}

/** @param {import('@cloudflare/workers-types').D1Database} db */
async function handleOverview(db) {
  const usersRow = await db.prepare('SELECT COUNT(*) AS n FROM users').first();
  const roomsRow = await db.prepare('SELECT COUNT(*) AS n FROM rooms').first();
  const membersRow = await db.prepare('SELECT COUNT(*) AS n FROM room_members').first();
  const storageRow = await db
    .prepare('SELECT COALESCE(SUM(storage_bytes), 0) AS n FROM rooms')
    .first();

  const users = Number(usersRow?.n ?? 0);
  const rooms = Number(roomsRow?.n ?? 0);
  const members = Number(membersRow?.n ?? 0);
  const storageBytes = Number(storageRow?.n ?? 0);

  return Response.json({
    counts: { users, rooms, members, storageBytes },
    meters: {
      storageBytes,
      storageSoftBytes: QUOTAS.storageSoftBytes,
      storageHardBytes: QUOTAS.storageHardBytes,
    },
  });
}

/** @param {import('@cloudflare/workers-types').D1Database} db */
async function handleListRooms(db) {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.sala, r.code, r.turn_key, r.revision, r.storage_bytes,
              COUNT(rm.user_id) AS member_count
       FROM rooms r
       LEFT JOIN room_members rm ON rm.room_id = r.id
       GROUP BY r.id
       ORDER BY r.updated_at DESC`
    )
    .all();

  const rooms = (results ?? []).map((row) => ({
    id: row.id,
    sala: row.sala,
    code: row.code,
    turnKey: row.turn_key ?? null,
    revision: row.revision,
    storageBytes: Number(row.storage_bytes) || 0,
    memberCount: Number(row.member_count ?? 0),
  }));

  return Response.json({ rooms });
}

/**
 * Pick the current room per sala from a raw `rooms` table scan — highest
 * `turn_key` (sala+month, sorts lexically as `YYYY-MM`), ties broken by
 * revision. Mirrors the client's `currentRoomsBySala` (network-census.mjs).
 * @param {Array<{ id: string, sala?: string, turn_key?: string, revision?: number }>} rows
 */
export function currentRoomsBySala(rows) {
  const bySala = new Map();
  for (const row of rows ?? []) {
    const sala = String(row?.sala || '').trim();
    if (!sala || !salaAllowlist.CLOUD_SALAS.includes(sala)) continue;
    const prev = bySala.get(sala);
    if (!prev) {
      bySala.set(sala, row);
      continue;
    }
    const prevKey = String(prev.turn_key || '');
    const key = String(row.turn_key || '');
    if (key > prevKey || (key === prevKey && Number(row.revision) > Number(prev.revision))) {
      bySala.set(sala, row);
    }
  }
  return bySala;
}

/**
 * Cross-area patient list ("Red" tab), server side. Replaces the old client
 * sweep (join + DEK fetch + pull, per sala, 8 salas = 24 round trips) with
 * one request: this Worker already holds the DB connection, so reading all
 * 8 rooms' state here costs 8 local D1 reads instead of 24 trips over the
 * public internet. The wrapped DEK travels alongside each room's state —
 * unwrapping it still happens on the client, which is the only side that
 * ever holds a room's join code.
 *
 * `loadRoomState(..., { skipLabShards: true })`: the Red tab only ever reads
 * `entries`/`entityVersions`/`clinicalOps` off `state` (see
 * `panel-admin-html.mjs`'s `networkCensusRowFromEntry`), never
 * `state.labSidecars` — so the two lab-shard tables (`room_state_labs`,
 * `room_state_lab_sets`, up to hundreds of rows per room for an active
 * patient list) are skipped entirely: no D1 read, no per-row AES-GCM decrypt.
 * That decrypt loop, not the 8-salas-sequential loop below, was the real
 * cost of this endpoint under real hospital data.
 * @param {{ WORKER_DATA_KEY?: string }} env
 * @param {import('@cloudflare/workers-types').D1Database} db
 */
export async function handleNetworkCensus(env, db) {
  const { results } = await db
    .prepare(
      `SELECT id, sala, code, turn_key, revision, wrapped_dek_ct, wrapped_dek_iv, wrapped_dek_salt
       FROM rooms`
    )
    .all();
  const bySala = currentRoomsBySala(results ?? []);

  // One sala at a time, not Promise.all. Even with skipLabShards this is
  // still a D1 read; 8 rooms in parallel from a single request measurably
  // contributes to D1's own "DB is overloaded, requests queued for too long"
  // errors under real concurrent hospital traffic (seen live via
  // `wrangler tail` 2026-09-08). This is Worker-to-D1, not a network round
  // trip to the client, so going sequential costs a few ms per room —
  // trivial next to the 24-round-trips-over-the-internet problem this
  // endpoint replaced, and it stops one admin click from being the spike
  // that tips D1 over.
  const salas = [];
  for (const sala of salaAllowlist.CLOUD_SALAS) {
    const room = bySala.get(sala);
    if (!room) {
      salas.push({ sala, error: 'Sin sala activa este mes.' });
      continue;
    }
    try {
      const { state } = await loadRoomState(env, db, room.id, { skipLabShards: true });
      salas.push({
        sala,
        roomId: room.id,
        code: room.code,
        dek: room.wrapped_dek_ct
          ? { ct: room.wrapped_dek_ct, iv: room.wrapped_dek_iv, salt: room.wrapped_dek_salt }
          : null,
        state,
      });
    } catch (err) {
      salas.push({ sala, roomId: room.id, code: room.code, error: err?.message || 'Error' });
    }
  }

  return Response.json({ salas });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId */
async function handleRoomDetail(db, roomId) {
  const room = await db
    .prepare(
      `SELECT id, code, name, sala, turn_key, owner_user_id, revision, storage_bytes, created_at, updated_at,
              wrapped_dek_ct, wrapped_dek_iv, wrapped_dek_salt
       FROM rooms WHERE id = ?`
    )
    .bind(roomId)
    .first();

  if (!room) {
    throw new SyncError('not_found', 'Sala no encontrada.');
  }

  const { results: memberRows } = await db
    .prepare(
      `SELECT rm.user_id, rm.role, rm.joined_at, u.username, u.display_name
       FROM room_members rm
       JOIN users u ON u.id = rm.user_id
       WHERE rm.room_id = ?
       ORDER BY rm.joined_at`
    )
    .bind(roomId)
    .all();

  const members = (memberRows ?? []).map((row) => ({
    userId: row.user_id,
    username: row.username,
    displayName: row.display_name ?? '',
    role: row.role,
    joinedAt: row.joined_at,
  }));

  return Response.json({
    room: {
      id: room.id,
      code: room.code,
      name: room.name,
      sala: room.sala,
      turnKey: room.turn_key ?? null,
      ownerUserId: room.owner_user_id,
      revision: room.revision,
      storageBytes: room.storage_bytes,
      createdAt: room.created_at,
      updatedAt: room.updated_at,
      // Locked key only (opaque without the code); admins already get it in network-census.
      dek: room.wrapped_dek_ct
        ? { ct: room.wrapped_dek_ct, iv: room.wrapped_dek_iv, salt: room.wrapped_dek_salt }
        : null,
    },
    members,
  });
}

const ROOM_CODE_RE = new RegExp('^[' + ROOM_CODE_ALPHABET + ']{6}$');

/** Body is optional (older apps send `{}`). @param {Request} request */
async function readOptionalJson(request) {
  const text = await request.text().catch(() => '');
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
}

/** @param {unknown} raw */
function proposedRoomCode(raw) {
  const code = String(raw || '').trim().toLocaleUpperCase('es');
  if (!ROOM_CODE_RE.test(code)) throw new SyncError('invalid_request', 'Código de sala inválido.');
  return code;
}

/**
 * Admin «Cambiar código». A sala whose content is encrypted keeps its key
 * locked with its code, so the new code and the key re-locked under it
 * arrive together (`{ code, dek: { ct, iv, salt } }`) and land in ONE update:
 * there is never a moment where the code changed but the key did not. A
 * locked sala without a new lock is refused (`dek_rewrap_required`) — older
 * apps send `{}`. A sala with no key just gets a new code.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request @param {string} roomId
 */
export async function handleRotateCode(db, request, roomId) {
  const room = await db.prepare('SELECT id, wrapped_dek_ct FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) {
    throw new SyncError('not_found', 'Sala no encontrada.');
  }
  const body = await readOptionalJson(request);
  const locked = !!room.wrapped_dek_ct;
  if (locked && !body?.dek) {
    throw new SyncError('dek_rewrap_required', 'Esta sala está cifrada: actualiza R+ para cambiar su código.');
  }
  const code = body?.code ? proposedRoomCode(body.code) : await generateUniqueRoomCode(db);
  const now = new Date().toISOString();
  let stmt;
  if (locked) {
    const w = readWrappedFields(body.dek);
    // Guard on the old wrap: a key re-locked meanwhile makes this a no-op.
    stmt = db
      .prepare(
        `UPDATE rooms SET code = ?, wrapped_dek_ct = ?, wrapped_dek_iv = ?, wrapped_dek_salt = ?, updated_at = ?
         WHERE id = ? AND wrapped_dek_ct = ?`
      )
      .bind(code, w.ct, w.iv, w.salt, now, roomId, room.wrapped_dek_ct);
  } else {
    stmt = db
      .prepare('UPDATE rooms SET code = ?, updated_at = ? WHERE id = ? AND wrapped_dek_ct IS NULL')
      .bind(code, now, roomId);
  }
  let res;
  try {
    res = await stmt.run();
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message || ''))) {
      throw new SyncError('conflict', 'Ese código ya existe. Intenta de nuevo.');
    }
    throw err;
  }
  if (!res?.meta?.changes) {
    throw new SyncError('conflict', 'La llave de la sala cambió mientras tanto. Intenta de nuevo.');
  }
  return Response.json({ ok: true, code, relocked: locked });
}

/**
 * Clear active_room pointers before DELETE rooms (users.active_room_id FK).
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} roomId
 */
export function buildPurgeRoomStatements(db, roomId) {
  return [
    db
      .prepare('UPDATE users SET active_room_id = NULL WHERE active_room_id = ?')
      .bind(roomId),
    db.prepare('DELETE FROM room_members WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM mutations WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_state WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_state_labs WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_state_lab_sets WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_state_patients WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM tombstones WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM rooms WHERE id = ?').bind(roomId),
  ];
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId */
async function handlePurgeRoom(db, roomId) {
  const room = await db.prepare('SELECT id FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) {
    throw new SyncError('not_found', 'Sala no encontrada.');
  }

  await db.batch(buildPurgeRoomStatements(db, roomId));

  return Response.json({ ok: true });
}

/** @param {{ WORKER_DATA_KEY?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId @param {number} limit */
export async function handleRoomMutations(env, db, roomId, limit, { revision = null, full = false } = {}) {
  const room = await db.prepare('SELECT id FROM rooms WHERE id = ?').bind(roomId).first();
  if (!room) {
    throw new SyncError('not_found', 'Sala no encontrada.');
  }

  // `revision` + `full`: one mutation, ops not cut at OPS_JSON_TRUNC (recover a past save).
  const { results } = await db
    .prepare(
      `SELECT revision, client_mutation_id, actor_id, ops_json, ciphertext, iv, created_at
       FROM mutations
       WHERE room_id = ?${revision == null ? '' : ' AND revision = ?'}
       ORDER BY revision DESC
       LIMIT ?`
    )
    .bind(...(revision == null ? [roomId, limit] : [roomId, revision, limit]))
    .all();

  const mutations = await Promise.all((results ?? []).map(async (row) => {
    const decoded = row.ciphertext
      ? await decodeRoomState(env, row.ciphertext, row.iv)
      : JSON.parse(String(row.ops_json || '[]'));
    const opsJson = JSON.stringify(decoded);
    const truncated = !full && opsJson.length > OPS_JSON_TRUNC;
    const summary = summarizeMutationOpsJson(opsJson);
    return {
      revision: row.revision,
      clientMutationId: row.client_mutation_id,
      actorId: row.actor_id,
      opsJson: truncated ? opsJson.slice(0, OPS_JSON_TRUNC) : opsJson,
      opsJsonTruncated: truncated,
      createdAt: row.created_at,
      opCount: summary?.opCount ?? null,
      totalBytes: summary?.totalBytes ?? null,
      maxOpBytes: summary?.maxOpBytes ?? null,
      maxOpPath: summary?.maxOpPath ?? null,
      paths: summary?.paths ?? null,
    };
  }));

  return Response.json({ mutations });
}

/** @param {import('@cloudflare/workers-types').D1Database} db */
async function handleVersionStats(db) {
  const { results } = await db
    .prepare(
      `SELECT COALESCE(app_version, '(desconocida)') AS version, COUNT(*) AS n
       FROM users
       WHERE disabled = 0
       GROUP BY version
       ORDER BY n DESC`
    )
    .all();

  const versions = (results ?? []).map((row) => ({
    version: row.version,
    users: Number(row.n) || 0,
  }));

  return Response.json({ versions });
}

const USERS_LIMIT_DEFAULT = 50;
const USERS_LIMIT_MAX = 1000;

/** `?limit=` of GET /admin/users: whole number 1..1000, anything else = 50. @param {unknown} raw */
export function clampUsersLimit(raw) {
  const n = Math.floor(Number(raw));
  return n >= 1 ? Math.min(n, USERS_LIMIT_MAX) : USERS_LIMIT_DEFAULT;
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} q @param {unknown} [limitRaw] */
async function handleSearchUsers(db, q, limitRaw) {
  const limit = clampUsersLimit(limitRaw);
  const term = String(q ?? '').trim();
  let results;

  if (term) {
    const pattern = `%${term.replace(/[%_]/g, '')}%`;
    const out = await db
      .prepare(
        `SELECT id, username, display_name, role, disabled, created_at, app_version, app_version_at
         FROM users
         WHERE username LIKE ? COLLATE NOCASE OR display_name LIKE ? COLLATE NOCASE
         ORDER BY username
         LIMIT ?`
      )
      .bind(pattern, pattern, limit)
      .all();
    results = out.results;
  } else {
    const out = await db
      .prepare(
        `SELECT id, username, display_name, role, disabled, created_at, app_version, app_version_at
         FROM users
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .bind(limit)
      .all();
    results = out.results;
  }

  const users = (results ?? []).map((row) => ({
    id: row.id,
    username: row.username,
    display_name: row.display_name ?? '',
    role: row.role ?? 'member',
    disabled: Number(row.disabled) !== 0,
    created_at: row.created_at,
    app_version: row.app_version ?? null,
    app_version_at: row.app_version_at ?? null,
  }));

  return Response.json({ users });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId */
async function handleRevokeSessions(db, userId) {
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!user) {
    throw new SyncError('not_found', 'Usuario no encontrado.');
  }

  const result = await db
    .prepare('DELETE FROM sessions WHERE user_id = ?')
    .bind(userId)
    .run();

  return Response.json({ ok: true, revoked: result.meta?.changes ?? 0 });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId @param {Request} request */
async function handlePromote(db, userId, request) {
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!user) {
    throw new SyncError('not_found', 'Usuario no encontrado.');
  }

  let role = 'admin';
  if (request.method === 'POST') {
    const body = await parseJsonBody(request);
    if (body?.role != null) {
      role = String(body.role).trim();
    }
  }

  if (!PROMOTABLE_ROLES.has(role)) {
    throw new SyncError('invalid_request', 'Rol inválido.');
  }

  const now = new Date().toISOString();
  await db
    .prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
    .bind(role, now, userId)
    .run();

  return Response.json({ ok: true, role });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId */
async function handleDisableUser(db, userId) {
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!user) {
    throw new SyncError('not_found', 'Usuario no encontrado.');
  }

  const now = new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE users SET disabled = 1, updated_at = ? WHERE id = ?').bind(now, userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
  ]);

  return Response.json({ ok: true });
}

/**
 * Cascade plan for DELETE user: rooms.owner_user_id FK blocks a bare delete.
 * Reassign owned rooms to another member, or purge sole-occupant rooms.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} userId
 */
export async function buildDeleteUserStatements(db, userId) {
  const now = new Date().toISOString();
  /** @type {import('@cloudflare/workers-types').D1PreparedStatement[]} */
  const stmts = [];

  const { results: ownedRooms } = await db
    .prepare('SELECT id FROM rooms WHERE owner_user_id = ?')
    .bind(userId)
    .all();

  for (const room of ownedRooms || []) {
    const roomId = String(room.id);
    const successor = await db
      .prepare(
        `SELECT user_id FROM room_members
         WHERE room_id = ? AND user_id != ?
         ORDER BY CASE role WHEN 'owner' THEN 0 ELSE 1 END, joined_at ASC
         LIMIT 1`
      )
      .bind(roomId, userId)
      .first();

    if (successor?.user_id) {
      stmts.push(
        db
          .prepare('UPDATE rooms SET owner_user_id = ?, updated_at = ? WHERE id = ?')
          .bind(String(successor.user_id), now, roomId)
      );
    } else {
      stmts.push(...buildPurgeRoomStatements(db, roomId));
    }
  }

  stmts.push(
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM room_members WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId)
  );

  return stmts;
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId */
async function handleDeleteUser(db, userId) {
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!user) {
    throw new SyncError('not_found', 'Usuario no encontrado.');
  }

  const stmts = await buildDeleteUserStatements(db, userId);
  await db.batch(stmts);

  return Response.json({ ok: true });
}



/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId @param {Request} request */
async function handleResetPassword(db, userId, request) {
  const user = await db.prepare('SELECT id FROM users WHERE id = ?').bind(userId).first();
  if (!user) {
    throw new SyncError('not_found', 'Usuario no encontrado.');
  }

  const body = await parseJsonBody(request);
  const temporaryPassword = body?.temporaryPassword;
  if (temporaryPassword == null || temporaryPassword === '') {
    throw new SyncError('invalid_request', 'Contraseña temporal requerida.');
  }

  validatePassword(temporaryPassword);

  const { salt, hash, iterations } = await hashPassword(temporaryPassword);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(
      'UPDATE users SET password_salt = ?, password_hash = ?, password_iterations = ?, updated_at = ? WHERE id = ?'
    ).bind(salt, hash, iterations, now, userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
  ]);

  const rotateRecovery = Boolean(body?.rotateRecovery);
  if (rotateRecovery) {
    const recoveryCode = await mintRecoveryForUser(db, userId);
    return Response.json({ ok: true, recoveryCode });
  }

  return Response.json({ ok: true });
}
/**
 * @param {Request} request
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database, SYNC_ADMIN_KEY?: string }} env
 * @param {string} subpath e.g. "/overview"
 */
export async function handleAdmin(request, env, subpath) {
  const db = env.DB;
  if (!db) {
    throw new SyncError('error', 'Base de datos no configurada.');
  }

  const method = request.method;
  const url = new URL(request.url);

  if (subpath === '/overview' && method === 'GET') {
    await requireAdminUser(db, request, env);
    return handleOverview(db);
  }

  if (subpath === '/service-config' && (method === 'GET' || method === 'PUT') && salaAllowlist.handleServiceConfigAdmin) {
    await requireAdminUser(db, request, env);
    if (method === 'PUT') await assertServiceConfigPin(db, request);
    return salaAllowlist.handleServiceConfigAdmin(request, env);
  }

  if (subpath === '/rooms' && method === 'GET') {
    await requireAdminUser(db, request, env);
    return handleListRooms(db);
  }

  if (subpath === '/network-census' && method === 'GET') {
    await requireAdminUser(db, request, env);
    return handleNetworkCensus(env, db);
  }

  const roomMutationsMatch = /^\/rooms\/([^/]+)\/mutations$/.exec(subpath);
  if (roomMutationsMatch && method === 'GET') {
    await requireAdminUser(db, request, env);
    const limitRaw = url.searchParams.get('limit');
    const limit = Math.min(
      200,
      Math.max(1, Number.parseInt(limitRaw ?? String(DEFAULT_MUTATIONS_LIMIT), 10) || DEFAULT_MUTATIONS_LIMIT)
    );
    const revRaw = url.searchParams.get('revision');
    const revision = revRaw == null || !/^\d+$/.test(revRaw) ? null : Number(revRaw);
    return handleRoomMutations(env, db, roomMutationsMatch[1], limit, {
      revision,
      full: revision != null && url.searchParams.get('full') === '1',
    });
  }

  const rotateMatch = /^\/rooms\/([^/]+)\/rotate-code$/.exec(subpath);
  if (rotateMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return handleRotateCode(db, request, rotateMatch[1]);
  }

  const refattenMatch = /^\/rooms\/([^/]+)\/refatten$/.exec(subpath);
  if (refattenMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return Response.json({ ok: true, ...(await refattenRoomCore(env, db, refattenMatch[1])) });
  }

  const purgeMatch = /^\/rooms\/([^/]+)\/purge$/.exec(subpath);
  if (purgeMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return handlePurgeRoom(db, purgeMatch[1]);
  }

  const roomDetailMatch = /^\/rooms\/([^/]+)$/.exec(subpath);
  if (roomDetailMatch && method === 'GET') {
    await requireAdminUser(db, request, env);
    return handleRoomDetail(db, roomDetailMatch[1]);
  }

  if (subpath === '/version-stats' && method === 'GET') {
    await requireAdminUser(db, request, env);
    return handleVersionStats(db);
  }

  if (subpath === '/users' && method === 'GET') {
    await requireAdminUser(db, request, env);
    return handleSearchUsers(db, url.searchParams.get('q'), url.searchParams.get('limit'));
  }

  if (subpath === '/archive-backup' && method === 'POST') {
    return recordArchiveBackup(db, await requireAdminUser(db, request, env), request);
  }

  if (subpath === '/sala-requests' && method === 'GET') {
    await requireAdminUser(db, request, env);
    return listSalaRequests(db, url.searchParams.get('status'));
  }

  const salaDecideMatch = /^\/sala-requests\/([^/]+)\/(approve|reject)$/.exec(subpath);
  if (salaDecideMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return decideSalaRequest(db, salaDecideMatch[1], salaDecideMatch[2], await parseJsonBody(request).catch(() => ({})));
  }

  const revokeMatch = /^\/users\/([^/]+)\/revoke-sessions$/.exec(subpath);
  if (revokeMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return handleRevokeSessions(db, revokeMatch[1]);
  }

  const promoteMatch = /^\/users\/([^/]+)\/promote$/.exec(subpath);
  if (promoteMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return handlePromote(db, promoteMatch[1], request);
  }

  const disableMatch = /^\/users\/([^/]+)\/disable$/.exec(subpath);
  if (disableMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return handleDisableUser(db, disableMatch[1]);
  }

  const resetMatch = /^\/users\/([^/]+)\/reset-password$/.exec(subpath);
  if (resetMatch && method === 'POST') {
    await requireAdminUser(db, request, env);
    return handleResetPassword(db, resetMatch[1], request);
  }

  const userDeleteMatch = /^\/users\/([^/]+)$/.exec(subpath);
  if (userDeleteMatch && method === 'DELETE') {
    await requireAdminUser(db, request, env);
    return handleDeleteUser(db, userDeleteMatch[1]);
  }

  throw new SyncError('not_found', 'Ruta admin no encontrada.');
}
