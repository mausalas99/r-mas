import { encodeRoomState } from './crypto-at-rest.js';
import { SyncError } from './errors.js';
import { QUOTAS } from './quotas.js';
import { isCloudSala, normalizeCloudSala } from './sala-allowlist.js';
import { defaultTurnKey } from './turn-key.js';
import { handleRoomLive } from './room-live.js';
import { handleRoomDek } from './room-dek.js';
import { handleSync, loadRoomState } from './sync.js';
import { userFromAuthHeader } from './session.js';
import { assertApproved } from './sala-requests.js';
import { ADMIN_ROLES } from './admin-roles.js';
import { assertNotRateLimited, clientIp, rateLimitKeys, recordAuthFailure } from './rate-limit.mjs';

/** Unambiguous uppercase alphanumeric (no 0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** @returns {Record<string, unknown>} */
export function emptyRoomState() {
  return {
    revision: 0,
    entries: [],
    entityVersions: {},
    todos: {},
    agenda: [],
    clinicalOps: null,
    labSidecars: {},
  };
}

/** A month room keeps a delete this long, so the tombstones do not pile up month after month. */
const CARRY_TOMBSTONE_DAYS = 62;

/**
 * State of a new month room of `sala`: empty, plus the recent tombstones of the sala's
 * previous month room. Without them `lww.js` has nothing to refuse a stale patient op
 * with, and a device that missed a delete seeds the deleted patient into the new month.
 * An unreadable old room must not block the month change: the room then starts empty.
 * @param {{ WORKER_DATA_KEY?: string }} env
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {string} sala
 * @param {string} turnKey
 * @param {Date} [now]
 */
export async function monthRoomStartState(env, db, sala, turnKey, now = new Date()) {
  const state = emptyRoomState();
  try {
    const prev = await db
      .prepare('SELECT id FROM rooms WHERE sala = ? AND turn_key < ? ORDER BY turn_key DESC LIMIT 1')
      .bind(sala, turnKey)
      .first();
    if (!prev) return state;
    const { state: old } = await loadRoomState(env, db, String(prev.id), { skipLabShards: true });
    const cutoff = new Date(now.getTime() - CARRY_TOMBSTONE_DAYS * 864e5).toISOString();
    const tombstones = {};
    const entityVersions = {};
    for (const [pid, meta] of Object.entries(old?.tombstones || {})) {
      const ver = old.entityVersions?.[`tombstones/${pid}`];
      if (String(meta?.deletedAt || ver?.updatedAt || '') < cutoff) continue;
      tombstones[pid] = meta;
      if (ver) entityVersions[`tombstones/${pid}`] = ver;
    }
    return { ...state, tombstones, entityVersions };
  } catch (err) {
    console.error('[month-room] tombstones not carried', sala, turnKey, String(err?.message || err));
    return state;
  }
}

/** @param {number} [len] */
export function randomRoomCode(len = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let code = '';
  for (let i = 0; i < len; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return code;
}

/** @param {Request} request */
async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
}

/** @param {unknown} salaRaw @returns {string} */
export function validateCloudSalaForRoom(salaRaw) {
  if (!salaRaw || !isCloudSala(salaRaw)) {
    throw new SyncError(
      'invalid_request',
      'Sala no disponible en la nube. Agrégala en Ajustes › Servicio.'
    );
  }
  return normalizeCloudSala(salaRaw);
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function requireUser(db, request) {
  const user = await userFromAuthHeader(db, request);
  if (!user) {
    throw new SyncError('auth_required', 'Sesión inválida o expirada.');
  }
  return user;
}

/** @param {{ WORKER_DATA_KEY?: string }} env */
function requireDataKey(env) {
  const hex = env.WORKER_DATA_KEY;
  if (!hex || hex.length !== 64) {
    throw new SyncError(
      'error',
      'WORKER_DATA_KEY no configurada. Agrega una clave de 64 hex en .dev.vars para desarrollo local.'
    );
  }
}

/** @param {{ id: string, code: string, name: string, sala: string, owner_user_id: string, revision: number, storage_bytes: number, created_at: string, updated_at: string, role?: string }} row */
function roomPayload(row) {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    sala: row.sala,
    ownerUserId: row.owner_user_id,
    revision: row.revision,
    storageBytes: row.storage_bytes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.role ? { role: row.role } : {}),
    ...(row.turn_key != null && row.turn_key !== '' ? { turnKey: row.turn_key } : {}),
  };
}

/** @param {import('@cloudflare/workers-types').D1Database} db */
export async function generateUniqueRoomCode(db) {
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

/** Manual rooms (no turn_key) count toward the quota for this long after creation. */
const MANUAL_ROOM_QUOTA_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;

/**
 * Rooms this user created that still count toward maxRoomsCreatedPerUser: only the
 * current month's turn rooms, plus manual rooms from the last 31 days. Counting every
 * room ever owned made the users who usually reach the app first on day 1 (and so own
 * each month's room) hit «Límite de salas creadas» after ~10 months.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId
 * @param {Date} [now]
 */
export async function countOwnedRooms(db, userId, now = new Date()) {
  const since = new Date(now.getTime() - MANUAL_ROOM_QUOTA_WINDOW_MS).toISOString();
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM rooms
       WHERE owner_user_id = ? AND (turn_key = ? OR (turn_key IS NULL AND created_at >= ?))`
    )
    .bind(userId, defaultTurnKey(now), since)
    .first();
  return Number(row?.n ?? 0);
}

/** D1/SQLite UNIQUE violation (message text is the only stable signal D1 gives). */
function isUniqueViolation(err) {
  return /UNIQUE constraint failed/i.test(String(err?.message || err));
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId @param {string} userId */
async function getMembership(db, roomId, userId) {
  return db
    .prepare(
      `SELECT rm.role, r.id, r.code, r.name, r.sala, r.turn_key, r.owner_user_id, r.revision,
              r.storage_bytes, r.created_at, r.updated_at
       FROM room_members rm
       JOIN rooms r ON r.id = rm.room_id
       WHERE rm.room_id = ? AND rm.user_id = ?`
    )
    .bind(roomId, userId)
    .first();
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId @param {string} roomId */
async function setUserActiveRoom(db, userId, roomId) {
  await db
    .prepare('UPDATE users SET active_room_id = ? WHERE id = ?')
    .bind(roomId, userId)
    .run();
}

/**
 * A user belongs to one room at a time: drop their plain-member rows everywhere else,
 * so old months and other salas do not keep listing them. Owner rows stay (a room
 * must keep someone for precreate-month-rooms to pick an owner from).
 */
async function pruneOtherMemberships(db, userId, keepRoomId) {
  await db
    .prepare(`DELETE FROM room_members WHERE user_id = ? AND room_id != ? AND role = 'member'`)
    .bind(userId, keepRoomId)
    .run();
}

/**
 * Resolve the cloud room this user should sync against (active pointer, else best membership).
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {{ id: string, active_room_id?: string|null }} user
 */
export async function resolveActiveRoomForUser(db, user) {
  const { results } = await db
    .prepare(
      `SELECT r.id, r.code, r.name, r.sala, r.turn_key, r.owner_user_id, r.revision,
              r.storage_bytes, r.created_at, r.updated_at, rm.role
       FROM room_members rm
       JOIN rooms r ON r.id = rm.room_id
       WHERE rm.user_id = ?
       ORDER BY r.revision DESC, r.storage_bytes DESC, r.updated_at DESC`
    )
    .bind(user.id)
    .all();

  const pick = pickActiveRoom(results ?? [], user.active_room_id);
  if (!pick) return null;

  if (pick.id && String(pick.id) !== String(user.active_room_id || '').trim()) {
    await setUserActiveRoom(db, user.id, String(pick.id));
  }

  return roomPayload(pick);
}

/**
 * Which membership is the user's active room. Never a turn room from an earlier month
 * than the newest one they belong to: on day 1 the new month's room starts empty
 * (revision 0) while last month's is full, and preferring revision sent R+ Móvil and
 * internos back to last month. Manual rooms (no turn_key) stay eligible.
 * @param {Array<{ id: string, turn_key?: string|null, revision?: number }>} memberships
 *   ordered by revision DESC (busiest first)
 * @param {string|null|undefined} activeRoomId
 */
export function pickActiveRoom(memberships, activeRoomId) {
  if (!memberships.length) return null;
  const newest = memberships.reduce((max, r) => (r.turn_key && r.turn_key > max ? r.turn_key : max), '');
  const eligible = memberships.filter((r) => !r.turn_key || r.turn_key === newest);
  const activeId = String(activeRoomId || '').trim();
  const activeRow = activeId ? eligible.find((r) => String(r.id) === activeId) : null;
  if (activeRow && (Number(activeRow.revision) > 0 || activeRow.turn_key === newest)) return activeRow;
  return eligible.find((r) => r.turn_key === newest) || eligible[0];
}

/** @param {{ WORKER_DATA_KEY?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function handleCreateRoom(env, db, request) {
  const user = await requireUser(db, request);
  assertApproved(user);
  requireDataKey(env);

  const owned = await countOwnedRooms(db, user.id);
  if (owned >= QUOTAS.maxRoomsCreatedPerUser) {
    throw new SyncError(
      'quota_exceeded',
      `Límite de salas creadas (${QUOTAS.maxRoomsCreatedPerUser}).`
    );
  }

  const body = await parseJsonBody(request);
  const setActive = body?.setActive !== false;
  const name = String(body?.name ?? '').trim();
  const sala = validateCloudSalaForRoom(body?.sala);
  const id = crypto.randomUUID();
  const code = await generateUniqueRoomCode(db);
  const now = new Date().toISOString();
  const state = emptyRoomState();
  const { ciphertext, iv, storageBytes } = await encodeRoomState(env, state);

  await db.batch([
    db
      .prepare(
        `INSERT INTO rooms (id, code, name, sala, owner_user_id, revision, storage_bytes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .bind(id, code, name, sala, user.id, storageBytes, now, now),
    db
      .prepare(
        `INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
      )
      .bind(id, user.id, now),
    db
      .prepare(
        `INSERT INTO room_state (room_id, ciphertext, iv, updated_at) VALUES (?, ?, ?, ?)`
      )
      .bind(id, ciphertext, iv, now),
  ]);

  if (setActive) await setUserActiveRoom(db, user.id, id);

  return Response.json({
    activeUnchanged: !setActive,
    room: roomPayload({
      id,
      code,
      name,
      sala,
      owner_user_id: user.id,
      revision: 0,
      storage_bytes: storageBytes,
      created_at: now,
      updated_at: now,
      role: 'owner',
    }),
  });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
export async function handleJoinRoom(db, request) {
  const user = await requireUser(db, request);
  assertApproved(user);
  const body = await parseJsonBody(request);
  const code = String(body?.code ?? '').trim().toLocaleUpperCase('es');

  if (!code) {
    throw new SyncError('invalid_request', 'Código de sala requerido.');
  }
  // A 6-letter code is guessable without a limit: count wrong codes per user and per IP.
  const rlKeys = rateLimitKeys('join', clientIp(request), user.id);
  await assertNotRateLimited(db, rlKeys);

  const room = await db
    .prepare(
      `SELECT id, code, name, sala, owner_user_id, revision, storage_bytes, created_at, updated_at
       FROM rooms WHERE code = ? COLLATE NOCASE`
    )
    .bind(code)
    .first();

  if (!room) {
    await recordAuthFailure(db, rlKeys);
    throw new SyncError('not_found', 'Sala no encontrada.');
  }

  const existing = await db
    .prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(room.id, user.id)
    .first();

  if (existing) {
    await setUserActiveRoom(db, user.id, room.id);
    await pruneOtherMemberships(db, user.id, room.id);
    return Response.json({
      room: roomPayload({ ...room, role: existing.role }),
      alreadyMember: true,
    });
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`
    )
    .bind(room.id, user.id, now)
    .run();

  await setUserActiveRoom(db, user.id, room.id);
  await pruneOtherMemberships(db, user.id, room.id);

  return Response.json({
    room: roomPayload({ ...room, role: 'member' }),
    alreadyMember: false,
  });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request @param {string} roomId */
async function handleLeaveRoom(db, request, roomId) {
  const user = await requireUser(db, request);

  const membership = await db
    .prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, user.id)
    .first();

  if (!membership) {
    throw new SyncError('not_member', 'No eres miembro de esta sala.');
  }

  await db
    .prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, user.id)
    .run();

  return Response.json({ ok: true });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function handleListRooms(db, request) {
  const user = await requireUser(db, request);

  const { results } = await db
    .prepare(
      `SELECT r.id, r.code, r.name, r.sala, r.turn_key, r.owner_user_id, r.revision,
              r.storage_bytes, r.created_at, r.updated_at, rm.role
       FROM room_members rm
       JOIN rooms r ON r.id = rm.room_id
       WHERE rm.user_id = ?
       ORDER BY r.updated_at DESC`
    )
    .bind(user.id)
    .all();

  const rooms = (results ?? []).map((row) => roomPayload(row));
  return Response.json({ rooms });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function handleActiveRoom(db, request) {
  const user = await requireUser(db, request);
  const room = await resolveActiveRoomForUser(db, user);
  if (!room) {
    throw new SyncError('not_found', 'No tienes una sala nube activa. Únete desde escritorio primero.');
  }
  return Response.json({ room });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request @param {string} roomId */
async function handleGetRoom(db, request, roomId) {
  const user = await requireUser(db, request);
  const row = await getMembership(db, roomId, user.id);

  if (!row) {
    throw new SyncError('not_member', 'No eres miembro de esta sala.');
  }

  return Response.json({
    room: roomPayload(row),
  });
}


/** @param {{ WORKER_DATA_KEY?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
/**
 * Wards `user` may enter through ensure-turn. ensure-turn finds a ward's room by name, so
 * without this any account could make itself a member of any ward. Allowed:
 *  - admins (any ward);
 *  - a ward from an approved request (the ward the admin assigned, else the one asked for);
 *  - a ward the user is already in a room of (any month): existing users keep moving to
 *    the next month's room, and a room code someone shared counts as an invitation.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {{ id: string, role?: string }} user
 * @param {string} sala normalized
 */
export async function userMayUseSala(db, user, sala) {
  if (ADMIN_ROLES.has(String(user?.role || ''))) return true;
  const approved = await db
    .prepare(
      `SELECT 1 FROM sala_requests
       WHERE user_id = ? AND status = 'approved' AND COALESCE(assigned_sala, requested_sala) = ?
       LIMIT 1`
    )
    .bind(user.id, sala)
    .first();
  if (approved) return true;
  const member = await db
    .prepare(
      `SELECT 1 FROM room_members m JOIN rooms r ON r.id = m.room_id
       WHERE m.user_id = ? AND r.sala = ? LIMIT 1`
    )
    .bind(user.id, sala)
    .first();
  return !!member;
}

async function handleEnsureTurn(env, db, request) {
  const user = await requireUser(db, request);
  assertApproved(user);
  requireDataKey(env);

  const body = await parseJsonBody(request);
  const sala = validateCloudSalaForRoom(body?.sala);
  // Default: calendar month (YYYY-MM). Explicit turnKey allowed for tests/admin.
  const turnKey = String(body?.turnKey ?? '').trim() || defaultTurnKey();
  const name = `${sala} ${turnKey}`;
  // Another sala's room (census / clinicalOps / interno QR of a sala this user is not
  // in): join only, and keep the user's active room where it is. Creating it here made
  // an outsider its owner, and the owner is who creates the room key.
  const createIfMissing = body?.createIfMissing !== false;
  const setActive = body?.setActive !== false;

  if (!(await userMayUseSala(db, user, sala))) {
    throw new SyncError(
      'sala_not_approved',
      `Tu cuenta no tiene acceso aprobado a ${sala}. Pide a un administrador que apruebe la sala o que te comparta su código.`
    );
  }

  const existingRoom = await findTurnRoom(db, sala, turnKey);
  if (existingRoom) return joinTurnRoom(db, user, existingRoom, { setActive });
  if (!createIfMissing) {
    throw new SyncError('not_found', 'Esa sala todavía no tiene sala Nube este mes.');
  }

  const owned = await countOwnedRooms(db, user.id);
  if (owned >= QUOTAS.maxRoomsCreatedPerUser) {
    throw new SyncError(
      'quota_exceeded',
      `Límite de salas creadas (${QUOTAS.maxRoomsCreatedPerUser}).`
    );
  }

  const id = crypto.randomUUID();
  const code = await generateUniqueRoomCode(db);
  const now = new Date().toISOString();
  const state = await monthRoomStartState(env, db, sala, turnKey);
  const { ciphertext, iv, storageBytes } = await encodeRoomState(env, state);

  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO rooms (id, code, name, sala, turn_key, owner_user_id, revision, storage_bytes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .bind(id, code, name, sala, turnKey, user.id, storageBytes, now, now),
      db
        .prepare(
          `INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`
        )
        .bind(id, user.id, now),
      db
        .prepare(
          `INSERT INTO room_state (room_id, ciphertext, iv, updated_at) VALUES (?, ?, ?, ?)`
        )
        .bind(id, ciphertext, iv, now),
    ]);
  } catch (err) {
    // Day-1 race: another device created this sala's room for the month between our
    // SELECT and INSERT (UNIQUE(sala, turn_key)). Join it instead of failing with 500.
    if (!isUniqueViolation(err)) throw err;
    const raced = await findTurnRoom(db, sala, turnKey);
    if (!raced) throw err;
    return joinTurnRoom(db, user, raced, { setActive });
  }

  await setUserActiveRoom(db, user.id, id);

  return Response.json({
    room: roomPayload({
      id,
      code,
      name,
      sala,
      turn_key: turnKey,
      owner_user_id: user.id,
      revision: 0,
      storage_bytes: storageBytes,
      created_at: now,
      updated_at: now,
      role: 'owner',
    }),
  });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} sala @param {string} turnKey */
function findTurnRoom(db, sala, turnKey) {
  return db
    .prepare(
      `SELECT id, code, name, sala, turn_key, owner_user_id, revision, storage_bytes, created_at, updated_at
       FROM rooms WHERE sala = ? AND turn_key = ?`
    )
    .bind(sala, turnKey)
    .first();
}

/** Make `user` a member of an existing turn room (idempotent) and point them at it. */
async function joinTurnRoom(db, user, existingRoom, { setActive = true } = {}) {
  const membership = await db
    .prepare('SELECT role FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(existingRoom.id, user.id)
    .first();

  if (membership) {
    if (setActive) {
      await setUserActiveRoom(db, user.id, existingRoom.id);
      await pruneOtherMemberships(db, user.id, existingRoom.id);
    }
    return Response.json({
      activeUnchanged: !setActive,
      room: roomPayload({ ...existingRoom, role: membership.role }),
    });
  }

  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`
    )
    .bind(existingRoom.id, user.id, now)
    .run();

  if (setActive) {
    await setUserActiveRoom(db, user.id, existingRoom.id);
    await pruneOtherMemberships(db, user.id, existingRoom.id);
  }

  return Response.json({
    activeUnchanged: !setActive,
    room: roomPayload({ ...existingRoom, role: 'member' }),
  });
}

/**
 * @param {Request} request
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database, WORKER_DATA_KEY?: string }} env
 * @param {string} subpath e.g. "/" or "/join" or "/:id/leave"
 */
export async function handleRooms(request, env, subpath, ctx) {
  const db = env.DB;
  if (!db) {
    throw new SyncError('error', 'Base de datos no configurada.');
  }

  const method = request.method;

  if (subpath === '/' || subpath === '') {
    if (method === 'POST') return handleCreateRoom(env, db, request);
    if (method === 'GET') return handleListRooms(db, request);
    throw new SyncError('not_found', 'Método no permitido.');
  }

  if (subpath === '/join') {
    if (method === 'POST') return handleJoinRoom(db, request);
    throw new SyncError('not_found', 'Método no permitido.');
  }

  if (subpath === '/ensure-turn') {
    if (method === 'POST') return handleEnsureTurn(env, db, request);
    throw new SyncError('not_found', 'Método no permitido.');
  }

  if (subpath === '/active') {
    if (method === 'GET') return handleActiveRoom(db, request);
    throw new SyncError('not_found', 'Método no permitido.');
  }

  const liveMatch = /^\/([^/]+)\/live$/.exec(subpath);
  if (liveMatch) {
    return handleRoomLive(request, env, liveMatch[1]);
  }

  const dekMatch = /^\/([^/]+)\/dek(\/.*)?$/.exec(subpath);
  if (dekMatch) {
    return handleRoomDek(request, env, dekMatch[1], dekMatch[2] || '');
  }

  const syncMatch = /^\/([^/]+)\/(mutations|pull)$/.exec(subpath);
  if (syncMatch) {
    return handleSync(request, env, syncMatch[1], syncMatch[2], ctx);
  }

  const leaveMatch = /^\/([^/]+)\/leave$/.exec(subpath);
  if (leaveMatch) {
    if (method === 'POST') return handleLeaveRoom(db, request, leaveMatch[1]);
    throw new SyncError('not_found', 'Método no permitido.');
  }

  const roomMatch = /^\/([^/]+)$/.exec(subpath);
  if (roomMatch) {
    if (method === 'GET') return handleGetRoom(db, request, roomMatch[1]);
    throw new SyncError('not_found', 'Método no permitido.');
  }

  throw new SyncError('not_found', 'Ruta de sala no encontrada.');
}
