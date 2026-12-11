import { ADMIN_ROLES } from './admin-roles.js';
import { decodeRoomState, encodeRoomState, toUint8Array } from './crypto-at-rest.js';
import { d1UniqueConstraintTarget, isD1UniqueConstraintError } from './d1-errors.js';
import { SyncError } from './errors.js';
import {
  applyInternoAccessUpsert,
  isInternoAccessUpsertOp,
  partitionSyncOps,
} from './interno-access-sidecar.js';
import { applyOps, isEncryptedEnvelope } from './lww.js';
import {
  mutationPruneCeiling,
  PULL_OPS_MAX_BYTES,
  PULL_REVISION_GAP,
  shouldReturnSnapshotPull,
} from './pull-strategy.js';
import { QUOTAS } from './quotas.js';
import {
  checkMutationPushRateLimit,
  tryLegacyBulkLabBackfillAck,
  tryNoopMutationAck,
  validateMutationRequest,
} from './mutation-guard.mjs';
import { joinCoreState, joinCoreStatePartial, planShardWrites } from './room-state-shard.js';
import { notifyRoomRevision } from './room-sync-notify.js';
import { sha256Hex } from './session.js';
import { defaultTurnKey } from './turn-key.js';
import {
  filterRoomStateLabSidecarsForMobile,
  isLabSetWithinMobileHistoryWindow,
} from './mobile-lab-window.js';
import {
  ownUserSettingsFromOps,
  ownUserSettingsFromState,
  stateWithoutUserSettings,
  stripUserSettingsOps,
} from './user-settings.js';

/** Concurrent pushes race on (room_id, revision); retry with fresh revision. */
const MUTATION_COMMIT_ATTEMPTS = 5;

/**
 * A room member may push/pull their own room. An admin may push/pull ANY
 * room without a `room_members` row — same "admin sees every room" rule
 * already applied to reads in admin.js's handleRoomDetail/handleRoomMutations,
 * extended to writes so the Red tab's archive/delete actions (and any other
 * cross-sala admin action) work without first joining each sala.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request
 */
export async function requireMember(db, request, roomId) {
  const stmt = await memberStatement(db, request, roomId);
  const row = stmt ? await stmt.first() : null;
  return memberFromRow(row);
}

/** Session, user, room and membership in one statement; null without a Bearer token. */
async function memberStatement(db, request, roomId) {
  // Same session rule as userFromAuthHeader.
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('Authorization') || '');
  return m
    ? db
        .prepare(
          `SELECT u.id, u.username, u.display_name, u.role, u.disabled, u.active_room_id,
                  r.id AS room_id, r.revision AS room_revision, r.storage_bytes AS room_storage_bytes,
                  r.sala AS room_sala, r.turn_key AS room_turn_key,
                  EXISTS (SELECT 1 FROM room_members rm WHERE rm.room_id = r.id AND rm.user_id = u.id) AS is_member
           FROM sessions s
           JOIN users u ON u.id = s.user_id
           LEFT JOIN rooms r ON r.id = ?
           WHERE s.token_hash = ? AND s.expires_at > ?`
        )
        .bind(roomId, await sha256Hex(m[1].trim()), new Date().toISOString())
    : null;
}

/** Same member/admin rule as before. */
function memberFromRow(row) {
  if (!row) {
    throw new SyncError('auth_required', 'Sesión inválida o expirada.');
  }
  const { room_id, room_revision, room_storage_bytes, room_sala, room_turn_key, is_member, ...user } = row;
  if (room_id && (is_member || ADMIN_ROLES.has(user.role))) {
    return {
      user,
      room: {
        id: room_id,
        revision: room_revision,
        storage_bytes: room_storage_bytes,
        sala: room_sala ?? null,
        turn_key: room_turn_key ?? null,
      },
    };
  }
  throw new SyncError('not_member', 'No eres miembro de esta sala.');
}

/**
 * Day 1: a device that stayed on last month's turn room keeps pushing and pulling
 * there, and its work never reaches the new room. Writes are still accepted (queued
 * ops must not be lost), but the reply names this month's room of the same sala so
 * the client moves (ensure-turn). Only rooms from an earlier month pay for the
 * lookup; it uses UNIQUE(sala, turn_key).
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {{ sala?: string|null, turn_key?: string|null }} room
 * @returns {Promise<{ roomId: string, code: string, turnKey: string } | null>}
 */
export async function newerTurnRoom(db, room, now = new Date()) {
  const key = String(room?.turn_key || '');
  if (!room?.sala || !/^\d{4}-\d{2}$/.test(key) || key >= defaultTurnKey(now)) return null;
  const row = await db
    .prepare('SELECT id, code, turn_key FROM rooms WHERE sala = ? AND turn_key > ? ORDER BY turn_key DESC LIMIT 1')
    .bind(room.sala, key)
    .first();
  return row ? { roomId: String(row.id), code: String(row.code || ''), turnKey: String(row.turn_key) } : null;
}

/** Adds `movedTo` to a JSON body when the room is from an earlier month. */
async function withMovedHint(db, room, body) {
  const movedTo = await newerTurnRoom(db, room).catch(() => null);
  return Response.json(movedTo ? { ...body, movedTo } : body);
}

/** @param {Request} request */
async function parseJsonBody(request) {
  try {
    return await request.json();
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
}

/** @param {unknown} ops */
export function validateOpsSize(ops) {
  if (!Array.isArray(ops) || ops.length === 0) {
    throw new SyncError('invalid_request', 'Se requiere al menos una operación.');
  }
  for (const op of ops) {
    const path = String(op?.path || '');
    const isSidecar = isInternoAccessUpsertOp(op);
    const payload = isSidecar ? JSON.stringify(op) : JSON.stringify(op?.value ?? null);
    // A sealed value ({enc:1, iv, ct}) is base64 AES-GCM: ~4/3 of the plaintext
    // the client sized against these same caps (cloud-op-slim.mjs). Measure the
    // plaintext, or a 200KB note passes the client and is refused here forever.
    const ct = !isSidecar && op?.value?.enc === 1 ? op.value.ct : null;
    const bytes =
      typeof ct === 'string'
        ? Math.floor((ct.length * 3) / 4) - 16
        : new TextEncoder().encode(payload).length;
    const isLab = path.startsWith('labSidecars/');
    const max = isLab ? QUOTAS.labMutationMaxBytes : QUOTAS.noteMaxBytes;
    if (bytes > max) {
      throw new SyncError(
        'payload_too_large',
        `Operación demasiado grande para ${isSidecar ? 'internoAccessUpsert' : path} (máx. ${max} bytes).`
      );
    }
  }
}

/**
 * Core blob carries `patientsSharded`: rebuild the flat state from the
 * per-patient rows (schema 013). Without the marker these rows are ignored.
 */
async function joinPatientShards(env, db, roomId, core, results) {
  const shards = new Map();
  // What is stored right now, so a commit can write only shards whose JSON changed.
  const baseline = { coreJson: JSON.stringify(core), shardJson: new Map(), shardBytes: new Map() };
  for (const r of results ?? []) {
    const shard = await decodeRoomState(env, r.ciphertext, r.iv);
    shards.set(r.patient_id, shard);
    baseline.shardJson.set(r.patient_id, JSON.stringify(shard));
    baseline.shardBytes.set(r.patient_id, toUint8Array(r.ciphertext).length);
  }
  return { state: joinCoreState(core, shards), baseline };
}

/** D1 caps bound params at 100 per statement; patient-id IN lists stay under it. */
const LAB_FILTER_MAX_IDS = 90;

/**
 * Assemble the full RoomSyncState from the core row + per-patient legacy lab
 * shards + per-set lab shards. Callers never see the split — same flat shape
 * as before sharding.
 * @param {{ WORKER_DATA_KEY?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId
 * @param {{ skipLabShards?: boolean, labBytesOnly?: boolean, labPatientIds?: string[], labsSince?: number, labsHave?: Set<string> }} [opts]
 *   `labsSince` + `labsHave`: catch-up snapshot read (see below).
 *   `labPatientIds`: read lab shards for these patients only (reported as
 *   `labsSkipped`, so callers take the lab total from rooms.storage_bytes).
 *   `skipLabShards`: skip the two shard
 *   tables entirely (no D1 read, no per-row AES-GCM decrypt) — for callers that
 *   only need `entries`/`entityVersions`/`clinicalOps` and never read
 *   `state.labSidecars`. `state.labSidecars` is left as whatever legacy data
 *   (if any) was embedded in the core blob, not the full sharded set.
 */
export async function loadRoomState(env, db, roomId, opts = {}) {
  if (opts.patientsDelta && opts.labsHave instanceof Set && Number(opts.labsSince) > 0) {
    return loadRoomStateCatchUp(env, db, roomId, opts);
  }
  const skipLabShards = !!opts.skipLabShards;
  // Core row and patient rows in ONE statement = one snapshot. Two separate
  // reads let a commit land between them (old core listing a patient whose row
  // is already the new tombstone): "Falta el paciente ..." 500s under a bulk
  // delete, seen on staging 2026-09-28.
  const { results: stateRows } = await db
    .prepare(
      `SELECT 'core' AS kind, '' AS patient_id, ciphertext, iv FROM room_state WHERE room_id = ?
       UNION ALL
       SELECT 'patient', patient_id, ciphertext, iv FROM room_state_patients WHERE room_id = ?`
    )
    .bind(roomId, roomId)
    .all();
  const row = (stateRows ?? []).find((r) => r.kind === 'core');
  const patientRows = (stateRows ?? []).filter((r) => r.kind === 'patient');
  if (!row) {
    throw new SyncError('not_found', 'Estado de sala no encontrado.');
  }
  let state = await decodeRoomState(env, row.ciphertext, row.iv);
  // Bytes held outside the lab shards at load time (core + patient rows).
  let coreBytesAtLoad = toUint8Array(row.ciphertext).length;
  /** @type {{ coreJson: string, shardJson: Map<string, string>, shardBytes: Map<string, number> } | null} */
  let shardBaseline = null;
  if (state?.patientsSharded) {
    const joined = await joinPatientShards(env, db, roomId, state, patientRows);
    state = joined.state;
    shardBaseline = joined.baseline;
    for (const bytes of joined.baseline.shardBytes.values()) coreBytesAtLoad += bytes;
  }
  // Legacy pre-shard rows still carry labSidecars embedded in the core blob.
  const legacyLabSidecars =
    state?.labSidecars && typeof state.labSidecars === 'object' ? state.labSidecars : {};
  state.labSidecars = { ...legacyLabSidecars };

  /** @type {Map<string, number>} stored byte length per legacy whole-patient row */
  const legacyShardBytes = new Map();
  /** @type {Map<string, Map<string, number>>} stored byte length per (patientId -> setId -> bytes) */
  const labSetBytes = new Map();

  if (skipLabShards) {
    return { state, legacyShardBytes, labSetBytes, coreBytesAtLoad, labsSkipped: true, shardBaseline };
  }

  // Push path: only the patients its ops touch. Reading every lab set of a big
  // room (~950 rows, 1.5 s) on every lab push overloaded D1 on 2026-10-05.
  let labIds = Array.isArray(opts.labPatientIds) ? opts.labPatientIds : null;
  let patientFilter = labIds ? ` AND patient_id IN (${labIds.map(() => '?').join(',')})` : '';
  let setFilter = patientFilter;
  let labBinds = labIds ? [roomId, ...labIds] : [roomId];
  let setBinds = labBinds;

  // Catch-up snapshot for a client at `labsSince` that already holds the
  // patients in `labsHave`: their sets written after `labsSince` (0 = written
  // before schema 014 went live, always sent), plus every set of the patients
  // it lacks. The client merges lab sets and never drops one it holds.
  const missing =
    opts.labsHave instanceof Set && Number(opts.labsSince) > 0
      ? (state.entries || []).map((e) => String(e?.id || '')).filter((id) => id && !opts.labsHave.has(id))
      : null;
  if (!labIds && missing && missing.length <= LAB_FILTER_MAX_IDS) {
    labIds = missing;
    const inList = `patient_id IN (${missing.map(() => '?').join(',')})`;
    patientFilter = ` AND ${inList}`;
    setFilter = ` AND (revision > ? OR revision = 0${missing.length ? ` OR ${inList}` : ''})`;
    labBinds = [roomId, ...missing];
    setBinds = [roomId, Number(opts.labsSince), ...missing];
  }

  // Whole-patient legacy shard rows (schema 008). Frozen: read here as a base
  // layer, never rewritten — a patient migrates one set at a time into
  // room_state_lab_sets below, only when that set is next touched.
  // `labBytesOnly` (push): only sizes come back. A push replaces whole sets and
  // needs the old size for the storage total, never the old content. Reading
  // every ciphertext of a lab-heavy patient hit D1's 50 MB response cap on
  // 2026-11-04 (BLOBs travel as JSON digit lists, ~4x their size).
  const bytesOnly = !!opts.labBytesOnly;
  const { results: legacyRows } =
    labIds && !labIds.length
      ? { results: [] }
      : bytesOnly
        ? await db
            .prepare(`SELECT patient_id, length(ciphertext) AS n FROM room_state_labs WHERE room_id = ?${patientFilter}`)
            .bind(...labBinds)
            .all()
        : {
            results: await selectLabRowsPaged(db, {
              table: 'room_state_labs',
              keyCols: ['patient_id'],
              cols: 'patient_id, ciphertext, iv',
              where: `room_id = ?${patientFilter}`,
              binds: labBinds,
            }),
          };
  for (const shardRow of legacyRows ?? []) {
    if (bytesOnly) {
      legacyShardBytes.set(shardRow.patient_id, Number(shardRow.n));
      continue;
    }
    state.labSidecars[shardRow.patient_id] = await decodeRoomState(
      env,
      shardRow.ciphertext,
      shardRow.iv
    );
    legacyShardBytes.set(shardRow.patient_id, toUint8Array(shardRow.ciphertext).length);
  }

  // Per-set shard rows (schema 010). One row per lab set — always bounded by
  // labMutationMaxBytes, never approaches the D1 row cap regardless of how
  // long a patient's history grows. Overrides legacy values for the same set.
  const { results: setRows } = bytesOnly
    ? await db
        .prepare(`SELECT patient_id, set_id, length(ciphertext) AS n FROM room_state_lab_sets WHERE room_id = ?${setFilter}`)
        .bind(...setBinds)
        .all()
    : {
        results: await selectLabRowsPaged(db, {
          table: 'room_state_lab_sets',
          keyCols: ['patient_id', 'set_id'],
          cols: 'patient_id, set_id, ciphertext, iv',
          where: `room_id = ?${setFilter}`,
          binds: setBinds,
        }),
      };
  for (const setRow of setRows ?? []) {
    const pid = setRow.patient_id;
    const sid = setRow.set_id;
    if (bytesOnly) {
      if (!labSetBytes.has(pid)) labSetBytes.set(pid, new Map());
      labSetBytes.get(pid).set(sid, Number(setRow.n));
      continue;
    }
    if (!state.labSidecars[pid] || typeof state.labSidecars[pid] !== 'object') {
      state.labSidecars[pid] = {};
    }
    state.labSidecars[pid][sid] = await decodeRoomState(env, setRow.ciphertext, setRow.iv);
    if (!labSetBytes.has(pid)) labSetBytes.set(pid, new Map());
    labSetBytes.get(pid).set(sid, toUint8Array(setRow.ciphertext).length);
  }

  return { state, legacyShardBytes, labSetBytes, coreBytesAtLoad, labsSkipped: !!labIds, shardBaseline };
}

/** @param {string[]} ids @param {number} size */
function chunkIds(ids, size) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/**
 * Catch-up snapshot for a client more than PULL_REVISION_GAP behind that
 * already holds the patients in `labsHave` (read-only: never feeds a commit).
 * Sends the core row, patient rows written after `labsSince` (0 = written
 * before schema 016 went live, always sent) plus every patient it lacks, and
 * the lab sets by the same rule. The full read (every patient + every lab set,
 * decrypted) on each device that came back after a quiet night is what piled
 * up on D1 when a whole team opened the app at once.
 * The client applies snapshots additively and never drops a patient that is
 * absent from `entries`, so the omitted ones stay as they are.
 * @param {{ WORKER_DATA_KEY?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId
 * @param {{ labsSince?: number, labsHave?: Set<string> }} opts
 */
async function loadRoomStateCatchUp(env, db, roomId, opts) {
  const since = Number(opts.labsSince);
  const have = /** @type {Set<string>} */ (opts.labsHave);
  const { results: stateRows } = await db
    .prepare(
      `SELECT 'core' AS kind, '' AS patient_id, ciphertext, iv FROM room_state WHERE room_id = ?
       UNION ALL
       SELECT 'patient', patient_id, ciphertext, iv FROM room_state_patients
         WHERE room_id = ? AND (revision > ? OR revision = 0)`
    )
    .bind(roomId, roomId, since)
    .all();
  const row = (stateRows ?? []).find((r) => r.kind === 'core');
  if (!row) throw new SyncError('not_found', 'Estado de sala no encontrado.');
  const core = await decodeRoomState(env, row.ciphertext, row.iv);
  if (!core?.patientsSharded) {
    // Legacy fat core: entries live in the core row already; only labs can be trimmed.
    return loadRoomState(env, db, roomId, { ...opts, patientsDelta: false });
  }

  /** @type {Map<string, object>} */
  const shards = new Map();
  for (const r of stateRows ?? []) {
    if (r.kind === 'patient') shards.set(r.patient_id, await decodeRoomState(env, r.ciphertext, r.iv));
  }
  const entryOrder = Array.isArray(core.entryOrder) ? core.entryOrder.map(String) : [];
  const missing = entryOrder.filter((pid) => pid && !have.has(pid));
  const toFetch = missing.filter((pid) => !shards.has(pid));
  if (toFetch.length) {
    const stmts = chunkIds(toFetch, LAB_FILTER_MAX_IDS).map((ids) =>
      db
        .prepare(
          `SELECT patient_id, ciphertext, iv FROM room_state_patients
           WHERE room_id = ? AND patient_id IN (${ids.map(() => '?').join(',')})`
        )
        .bind(roomId, ...ids)
    );
    for (const res of await db.batch(stmts)) {
      for (const r of res?.results ?? []) shards.set(r.patient_id, await decodeRoomState(env, r.ciphertext, r.iv));
    }
  }

  const state = joinCoreStatePartial(core, shards);
  const legacyLabSidecars =
    core.labSidecars && typeof core.labSidecars === 'object' ? core.labSidecars : {};
  state.labSidecars = { ...legacyLabSidecars };

  // Labs: sets written after `since` (or 0) for everyone, all sets + legacy
  // rows for the patients it lacks. Chunked so a long `missing` list never
  // falls back to reading every set of the room.
  const labStmts = [
    db
      .prepare(
        `SELECT patient_id, set_id, ciphertext, iv FROM room_state_lab_sets
         WHERE room_id = ? AND (revision > ? OR revision = 0)`
      )
      .bind(roomId, since),
  ];
  for (const ids of chunkIds(missing, LAB_FILTER_MAX_IDS)) {
    const inList = ids.map(() => '?').join(',');
    labStmts.push(
      db
        .prepare(
          `SELECT patient_id, ciphertext, iv FROM room_state_labs WHERE room_id = ? AND patient_id IN (${inList})`
        )
        .bind(roomId, ...ids),
      db
        .prepare(
          `SELECT patient_id, set_id, ciphertext, iv FROM room_state_lab_sets
           WHERE room_id = ? AND revision <= ? AND revision != 0 AND patient_id IN (${inList})`
        )
        .bind(roomId, since, ...ids)
    );
  }
  const labResults = await db.batch(labStmts);
  // Legacy whole-patient rows first (base layer), then per-set rows override.
  for (const res of labResults) {
    for (const r of res?.results ?? []) {
      if (r.set_id !== undefined) continue;
      state.labSidecars[r.patient_id] = await decodeRoomState(env, r.ciphertext, r.iv);
    }
  }
  for (const res of labResults) {
    for (const r of res?.results ?? []) {
      if (r.set_id === undefined) continue;
      const pid = r.patient_id;
      if (!state.labSidecars[pid] || typeof state.labSidecars[pid] !== 'object') state.labSidecars[pid] = {};
      state.labSidecars[pid][r.set_id] = await decodeRoomState(env, r.ciphertext, r.iv);
    }
  }
  return {
    state,
    legacyShardBytes: new Map(),
    labSetBytes: new Map(),
    coreBytesAtLoad: 0,
    labsSkipped: true,
    shardBaseline: null,
  };
}

/**
 * Raw ciphertext bytes per read. D1 sends BLOBs as JSON digit lists (~4x) and
 * caps one query result at 50 MB, so one SELECT of every lab set of a big room
 * failed outright ("exceeded the maximum response size limit of 50 MB",
 * 2026-12-01) and the device behind it retried forever.
 */
const LAB_READ_PAGE_BYTES = 8 * 1024 * 1024;

/**
 * SELECT `cols` from a lab table in pages of at most LAB_READ_PAGE_BYTES raw
 * bytes: sizes first (cheap), then key ranges (row-value BETWEEN on the
 * primary key) that each stay under the cap.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {{ table: string, keyCols: string[], cols: string, where: string, binds: unknown[] }} q
 *   `where` starts with `room_id = ?` and may add the caller's filters.
 */
async function selectLabRowsPaged(db, { table, keyCols, cols, where, binds }) {
  const keyList = keyCols.join(', ');
  const { results: sizes } = await db
    .prepare(`SELECT ${keyList}, length(ciphertext) AS n FROM ${table} WHERE ${where} ORDER BY ${keyList}`)
    .bind(...binds)
    .all();
  const rows = sizes ?? [];
  if (!rows.length) return [];
  /** @type {Array<{ first: object, last: object }>} */
  const pages = [];
  let page = null;
  let pageBytes = 0;
  for (const r of rows) {
    const n = Number(r.n) || 0;
    if (page && pageBytes + n > LAB_READ_PAGE_BYTES) {
      pages.push(page);
      page = null;
    }
    if (!page) {
      page = { first: r, last: r };
      pageBytes = 0;
    }
    page.last = r;
    pageBytes += n;
  }
  if (page) pages.push(page);

  const tuple = `(${keyList})`;
  const marks = `(${keyCols.map(() => '?').join(', ')})`;
  const out = [];
  for (const { first, last } of pages) {
    const { results } = await db
      .prepare(
        `SELECT ${cols} FROM ${table} WHERE ${where}
           AND ${tuple} >= ${marks} AND ${tuple} <= ${marks}
         ORDER BY ${keyList}`
      )
      .bind(...binds, ...keyCols.map((k) => first[k]), ...keyCols.map((k) => last[k]))
      .all();
    for (const r of results ?? []) out.push(r);
  }
  return out;
}

/** @param {unknown[]} ops @returns {Array<{ patientId: string, setId: string }>} lab-sidecar ops */
function labSetOpsTouched(ops) {
  const touched = [];
  for (const op of ops || []) {
    const path = String(/** @type {{ path?: unknown }} */ (op)?.path || '');
    const m = /^labSidecars\/([^/]+)\/([^/]+)$/.exec(path);
    if (m) touched.push({ patientId: m[1], setId: m[2] });
  }
  return touched;
}

/** @param {unknown[]} ops @returns {Set<string>} patient ids fully removed (e.g. tombstone) */
function tombstonedPatientIds(ops) {
  const ids = new Set();
  for (const op of ops || []) {
    const path = String(/** @type {{ path?: unknown }} */ (op)?.path || '');
    const m = /^tombstones\/([^/]+)$/.exec(path);
    if (m) ids.add(m[1]);
  }
  return ids;
}

/**
 * Atomically bump revision + append mutation + persist room snapshot (JSON on Free).
 * Every write is gated on `rooms.revision = expected` so a lost race leaves no partial commit
 * (INSERT/UPDATE with 0 changes — not a UNIQUE blast that only sometimes rolls back).
 * @returns {Promise<{ ok: true, revision: number } | { ok: false, reason: 'stale' | 'duplicate_client' }>}
 */
export async function commitMutationBatch(env, db, opts) {
  const {
    roomId,
    expectedRevision,
    nextRevision,
    userId,
    clientMutationId,
    applied,
    nextState,
    legacyShardBytes,
    labSetBytes,
    priorLabBytes,
    shardBaseline,
  } = opts;

  const { labSidecars: nextLabSidecars, ...coreState } = nextState;
  // Per-patient rows (schema 013) only when the flag is on. Off = the fat core
  // as before, without the `patientsSharded` marker, so the reader ignores any
  // shard rows left over from an earlier run (this is also the rollback path).
  const plan = env?.PATIENT_SHARD_WRITE === '1' ? planShardWrites(coreState, shardBaseline) : null;
  const { ciphertext, iv, storageBytes: coreBytes } = await encodeRoomState(
    env,
    plan ? plan.core : coreState
  );
  /** @type {Array<{ patientId: string, ciphertext: Uint8Array, iv: Uint8Array, storageBytes: number }>} */
  const patientWrites = [];
  let patientBytesTotal = 0;
  if (plan) {
    for (const [patientId, shard] of plan.shards) {
      if (plan.changed.has(patientId)) {
        const encoded = await encodeRoomState(env, shard);
        patientWrites.push({ patientId, ...encoded });
        patientBytesTotal += encoded.storageBytes;
      } else {
        patientBytesTotal += shardBaseline?.shardBytes?.get(patientId) || 0;
      }
    }
  }

  // Callers that pass real load-time byte maps (the production handleMutations
  // path, via loadRoomState) get accurate accounting. Callers that don't
  // (tests, interno flows that never touch labs) default to empty — safe,
  // since those callers also never touch labSidecars ops.
  const legacyBytes = legacyShardBytes instanceof Map ? legacyShardBytes : new Map();
  const setBytes = labSetBytes instanceof Map ? labSetBytes : new Map();

  // The exact ops the client sent ARE the exact write set — no need to guess
  // which patients changed by diffing whole blobs. Each op already names one
  // (patientId, setId) pair, so writes are always this small and bounded,
  // never a whole patient's history in one row.
  const tombPatientIds = tombstonedPatientIds(applied);
  const touchedSets = labSetOpsTouched(applied).filter((t) => !tombPatientIds.has(t.patientId));

  /** @type {Array<{ patientId: string, setId: string, ciphertext: Uint8Array, iv: Uint8Array, storageBytes: number }>} */
  const setWrites = [];
  let labBytesDelta = 0;
  for (const { patientId, setId } of touchedSets) {
    const value = nextLabSidecars?.[patientId]?.[setId];
    if (value === undefined) continue;
    const encoded = await encodeRoomState(env, value);
    if (encoded.storageBytes > QUOTAS.labShardMaxBytes) {
      throw new SyncError(
        'payload_too_large',
        `El resultado de labs superó el límite de tamaño (${QUOTAS.labShardMaxBytes} bytes).`
      );
    }
    setWrites.push({ patientId, setId, ...encoded });
    labBytesDelta += encoded.storageBytes - (setBytes.get(patientId)?.get(setId) || 0);
  }

  // Full-patient wipes (tombstone): drop the legacy row's cached bytes plus
  // every known set row's bytes for that patient from the running total.
  for (const patientId of tombPatientIds) {
    labBytesDelta -= legacyBytes.get(patientId) || 0;
    const perSet = setBytes.get(patientId);
    if (perSet) for (const bytes of perSet.values()) labBytesDelta -= bytes;
  }

  const now = new Date().toISOString();
  const { ciphertext: opsCiphertext, iv: opsIv, storageBytes: opsBytes } = await encodeRoomState(
    env,
    applied
  );

  // Guard the actual db.batch() payload — D1 sends BLOB params over Workers
  // RPC as a JSON digit-list, not raw bytes, so 32MiB of serialized RPC
  // corresponds to a much smaller raw-byte budget. Checking coreBytes +
  // written shards + ops here (not storageHardBytes, which covers the
  // whole room) is what actually protects this call.
  let batchRawBytes = coreBytes + opsBytes;
  for (const w of setWrites) batchRawBytes += w.storageBytes;
  for (const w of patientWrites) batchRawBytes += w.storageBytes;
  if (batchRawBytes > QUOTAS.batchRawBytes) {
    throw new SyncError(
      'payload_too_large',
      `El cambio es demasiado grande para enviarse en un solo paso (${QUOTAS.batchRawBytes} bytes).`
    );
  }

  let labTotalBytesAtLoad = 0;
  for (const bytes of legacyBytes.values()) labTotalBytesAtLoad += bytes;
  for (const perSet of setBytes.values()) {
    for (const bytes of perSet.values()) labTotalBytesAtLoad += bytes;
  }
  // Pushes without lab ops skip the lab shards, so the maps are empty and the
  // total would drop to core-only. The caller passes the lab bytes it derived
  // from rooms.storage_bytes instead.
  if (Number.isFinite(priorLabBytes)) labTotalBytesAtLoad = priorLabBytes;
  const storageBytes = coreBytes + patientBytesTotal + labTotalBytesAtLoad + labBytesDelta;
  if (storageBytes > QUOTAS.storageHardBytes) {
    throw new SyncError(
      'payload_too_large',
      `La sala superó el límite de almacenamiento (${QUOTAS.storageHardBytes} bytes).`
    );
  }

  try {
    const statements = [
      db
        .prepare(
          `INSERT INTO mutations (room_id, revision, client_mutation_id, actor_id, ops_json, ciphertext, iv, created_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?
           FROM rooms WHERE id = ? AND revision = ?`
        )
        .bind(
          roomId,
          nextRevision,
          clientMutationId,
          userId,
          '',
          opsCiphertext,
          opsIv,
          now,
          roomId,
          expectedRevision
        ),
      db
        .prepare(
          `UPDATE rooms SET revision = ?, storage_bytes = ?, updated_at = ?
           WHERE id = ? AND revision = ?`
        )
        .bind(nextRevision, storageBytes, now, roomId, expectedRevision),
    ];
    if (!plan || plan.coreChanged) {
      statements.push(
        db
          .prepare(
            `UPDATE room_state SET ciphertext = ?, iv = ?, updated_at = ?
             WHERE room_id = ?
               AND EXISTS (
                 SELECT 1 FROM mutations
                 WHERE room_id = ? AND client_mutation_id = ? AND revision = ?
               )`
          )
          .bind(
            ciphertext,
            iv,
            now,
            roomId,
            roomId,
            clientMutationId,
            nextRevision
          )
      );
    }
    if (plan?.firstSplit) {
      statements.push(
        db
          .prepare(
            `DELETE FROM room_state_patients WHERE room_id = ?
             AND EXISTS (
               SELECT 1 FROM mutations
               WHERE room_id = ? AND client_mutation_id = ? AND revision = ?
             )`
          )
          .bind(roomId, roomId, clientMutationId, nextRevision)
      );
    }
    for (const w of patientWrites) {
      statements.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO room_state_patients (room_id, patient_id, ciphertext, iv, updated_at, revision)
             SELECT ?, ?, ?, ?, ?, ?
             FROM mutations WHERE room_id = ? AND client_mutation_id = ? AND revision = ?`
          )
          .bind(roomId, w.patientId, w.ciphertext, w.iv, now, nextRevision, roomId, clientMutationId, nextRevision)
      );
    }
    for (const patientId of plan?.removed ?? []) {
      statements.push(
        db
          .prepare(
            `DELETE FROM room_state_patients WHERE room_id = ? AND patient_id = ?
             AND EXISTS (
               SELECT 1 FROM mutations
               WHERE room_id = ? AND client_mutation_id = ? AND revision = ?
             )`
          )
          .bind(roomId, patientId, roomId, clientMutationId, nextRevision)
      );
    }
    for (const w of setWrites) {
      statements.push(
        db
          .prepare(
            `INSERT OR REPLACE INTO room_state_lab_sets (room_id, patient_id, set_id, ciphertext, iv, updated_at, revision)
             SELECT ?, ?, ?, ?, ?, ?, ?
             FROM mutations WHERE room_id = ? AND client_mutation_id = ? AND revision = ?`
          )
          .bind(
            roomId,
            w.patientId,
            w.setId,
            w.ciphertext,
            w.iv,
            now,
            nextRevision,
            roomId,
            clientMutationId,
            nextRevision
          )
      );
    }
    for (const patientId of tombPatientIds) {
      statements.push(
        db
          .prepare(
            `DELETE FROM room_state_labs WHERE room_id = ? AND patient_id = ?
             AND EXISTS (
               SELECT 1 FROM mutations
               WHERE room_id = ? AND client_mutation_id = ? AND revision = ?
             )`
          )
          .bind(roomId, patientId, roomId, clientMutationId, nextRevision)
      );
      statements.push(
        db
          .prepare(
            `DELETE FROM room_state_lab_sets WHERE room_id = ? AND patient_id = ?
             AND EXISTS (
               SELECT 1 FROM mutations
               WHERE room_id = ? AND client_mutation_id = ? AND revision = ?
             )`
          )
          .bind(roomId, patientId, roomId, clientMutationId, nextRevision)
      );
    }
    // Drop ops history outside the incremental window — unbounded mutations OOMs D1 pull.
    // In the batch (no extra round trip), gated like the lab deletes: only when
    // this commit's own mutation row went in.
    const pruneAt = mutationPruneCeiling(nextRevision);
    if (pruneAt > 0) {
      statements.push(
        db
          .prepare(
            `DELETE FROM mutations WHERE room_id = ? AND revision <= ?
             AND EXISTS (
               SELECT 1 FROM mutations
               WHERE room_id = ? AND client_mutation_id = ? AND revision = ?
             )`
          )
          .bind(roomId, pruneAt, roomId, clientMutationId, nextRevision)
      );
    }
    const results = await db.batch(statements);
    const inserted = Number(results?.[0]?.meta?.changes ?? 0);
    const bumped = Number(results?.[1]?.meta?.changes ?? 0);
    if (inserted !== 1 || bumped !== 1) return { ok: false, reason: 'stale' };
    return { ok: true, revision: nextRevision };
  } catch (err) {
    if (!isD1UniqueConstraintError(err)) throw err;
    const target = d1UniqueConstraintTarget(err);
    if (target === 'client_mutation_id') return { ok: false, reason: 'duplicate_client' };
    return { ok: false, reason: 'stale' };
  }
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId @param {string} clientMutationId */
async function loadPriorMutation(db, roomId, clientMutationId) {
  return db
    .prepare(
      `SELECT revision, ops_json, ciphertext, iv FROM mutations
       WHERE room_id = ? AND client_mutation_id = ?`
    )
    .bind(roomId, clientMutationId)
    .first();
}

/**
 * mutations rows written before schema 009 kept ops as plaintext ops_json.
 * Rows written after have empty ops_json and real ops in ciphertext/iv.
 * @param {{ WORKER_DATA_KEY?: string }} env @param {{ ops_json?: unknown, ciphertext?: unknown, iv?: unknown }} row
 */
async function decodeMutationOps(env, row) {
  if (row?.ciphertext) return decodeRoomState(env, row.ciphertext, row.iv);
  return JSON.parse(String(row?.ops_json || '[]'));
}

/** @param {{ WORKER_DATA_KEY?: string }} env @param {unknown} prior @param {number} roomRevision @param {number} baseRevision */
async function priorMutationResponse(env, prior, roomRevision, baseRevision) {
  const priorOps = await decodeMutationOps(env, prior);
  return Response.json({
    revision: Number(prior.revision),
    applied: priorOps,
    rejected: [],
    needPull: baseRevision < roomRevision,
  });
}

/**
 * @param {Request} request
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database, WORKER_DATA_KEY?: string }} env
 * @param {string} roomId
 * @param {'mutations' | 'pull'} sub
 */
export function handleSync(request, env, roomId, sub, ctx) {
  return handleSyncRoute(request, env, roomId, sub, ctx);
}

async function handleSyncRoute(request, env, roomId, sub, ctx) {
  const db = env.DB;
  if (!db) {
    throw new SyncError('error', 'Base de datos no configurada.');
  }

  if (sub === 'mutations') {
    if (request.method !== 'POST') {
      throw new SyncError('not_found', 'Método no permitido.');
    }
    return handleMutations(request, env, db, roomId, ctx);
  }

  if (sub === 'pull') {
    if (request.method !== 'GET') {
      throw new SyncError('not_found', 'Método no permitido.');
    }
    return handlePull(request, env, db, roomId);
  }

  throw new SyncError('not_found', 'Ruta de sync no encontrada.');
}

/** First R+ iOS build that keeps a refused team-doc push queued (iOS session, 2026-12-11). */
export const MIN_IOS_BUILD_SEALED_TEAM_DOC = 4;

/**
 * A device without the room key sends the team doc plain. Over a sealed doc the
 * merge keeps enc/iv/ct, so keyed devices never see the plain rows (IM room,
 * 2026-12-11). Refuse the whole push: the client keeps its ops queued and loads
 * the key. A plain null is refused too: no keyed client sends one. Older iPhone
 * builds drop a refused row from their queue, so they get 426 (kept, retried).
 * @param {Request} request @param {{ clinicalOps?: unknown }} state @param {unknown[]} ops
 */
function assertTeamDocKeyGate(request, state, ops) {
  if (!isEncryptedEnvelope(state.clinicalOps)) return;
  if (!ops.some((op) => op?.path === 'clinicalOps' && !isEncryptedEnvelope(op.value))) return;
  if (request.headers.get('X-Client-Kind') === 'ios') {
    const build = String(request.headers.get('X-iOS-Build') ?? '').trim();
    if (!/^\d{1,9}$/.test(build) || Number(build) < MIN_IOS_BUILD_SEALED_TEAM_DOC) {
      throw new SyncError('update_required', 'Actualiza R+ para editar equipos. Tus pacientes y signos se siguen enviando.');
    }
  }
  throw new SyncError(
    'room_key_required',
    'La sala ahora está protegida. Reinicia R+ para enviar tus cambios. Si sigue, vuelve a entrar a la sala con el código nuevo.'
  );
}

/** @param {Request} request @param {{ WORKER_DATA_KEY?: string, CLINICAL_OPS_STALE_GUARD?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId */
async function handleMutations(request, env, db, roomId, ctx = undefined) {
  checkMutationPushRateLimit(roomId);
  const { user, room } = await requireMember(db, request, roomId);
  const bodyText = await request.text();
  const bodyBytes = new TextEncoder().encode(bodyText).length;
  /** @type {Record<string, unknown>} */
  let body;
  try {
    body = JSON.parse(bodyText);
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
  const clientMutationId = String(body?.clientMutationId || '').trim();
  const baseRevision = Number(body?.baseRevision ?? 0);
  const ops = body?.ops;

  if (!clientMutationId) {
    throw new SyncError('invalid_request', 'clientMutationId requerido.');
  }

  const legacyAck = tryLegacyBulkLabBackfillAck(
    clientMutationId,
    ops,
    Number(room.revision),
    baseRevision
  );
  if (legacyAck) return legacyAck;

  validateMutationRequest(body, bodyBytes);
  validateOpsSize(ops);

  let lastApplied = [];
  let lastRejected = [];
  let lastNeedPull = baseRevision < Number(room.revision);

  // Pure over the client-sent ops, same on every retry attempt — hoisted out
  // of the loop. Most pushes (signos/eventualidades/notes) touch no lab data
  // at all, so skip the room's full lab-ciphertext fetch for them: reading
  // every patient's lab history on every push does not scale past a handful
  // of patients, and once the room's total ciphertext gets big enough D1's
  // own RPC (BLOBs go over the wire as JSON digit-lists) fails outright with
  // a "Failed to parse body as JSON" error whose message IS that huge dump.
  const { lwwOps, sidecarOps } = partitionSyncOps(ops);
  const hasLabSidecarOps = lwwOps.some((op) => String(op?.path || '').startsWith('labSidecars/'));
  // Lab bytes per patient the commit diffs: touched sets + tombstoned patients.
  const labPatientIds = [
    ...new Set([
      ...labSetOpsTouched(lwwOps).map((s) => s.patientId),
      ...tombstonedPatientIds(lwwOps),
    ]),
  ];
  // A bigger bulk push falls back to the full read (D1 bound-param cap).
  const labLoadOpts = {
    skipLabShards: !hasLabSidecarOps,
    labBytesOnly: true,
    labPatientIds: labPatientIds.length <= LAB_FILTER_MAX_IDS ? labPatientIds : undefined,
  };

  // Replay of a committed clientMutationId (lost ack): no upfront read. The
  // UNIQUE (room_id, client_mutation_id) index fails the commit batch as
  // 'duplicate_client', answered below from the prior row. Two paths never
  // reach a commit, so they still look first: sidecar ops (written before
  // the commit) and a push whose ops are all no-ops now.
  const replayResponse = async (roomRevision) => {
    const prior = await loadPriorMutation(db, roomId, clientMutationId);
    return prior ? priorMutationResponse(env, prior, roomRevision, baseRevision) : null;
  };
  if (sidecarOps.length) {
    const replay = await replayResponse(Number(room.revision));
    if (replay) return replay;
  }

  for (let attempt = 0; attempt < MUTATION_COMMIT_ATTEMPTS; attempt++) {
    // First attempt reuses the row requireMember just read. If it is stale the
    // gated commit fails and the next attempt re-reads.
    const roomRow =
      attempt === 0
        ? room
        : await db
            .prepare('SELECT revision, storage_bytes FROM rooms WHERE id = ?')
            .bind(roomId)
            .first();
    if (!roomRow) {
      throw new SyncError('not_found', 'Sala no encontrada.');
    }
    const expectedRevision = Number(roomRow.revision);
    lastNeedPull = baseRevision < expectedRevision;
    const { state, legacyShardBytes, labSetBytes, coreBytesAtLoad, labsSkipped, shardBaseline } =
      await loadRoomState(env, db, roomId, labLoadOpts);
    assertTeamDocKeyGate(request, state, lwwOps);
    // Lab shards were not read (or only some patients): their size is whatever
    // the last total held beyond the old core blob.
    const priorLabBytes = labsSkipped
      ? Math.max(0, Number(roomRow.storage_bytes || 0) - coreBytesAtLoad)
      : undefined;
    const nextRevision = expectedRevision + 1;
    // An encrypted clinicalOps replaces the room copy whole: a copy merged from a
    // pull older than the last clinicalOps write would erase newer team rows
    // (docs/core/29-clinical-ops-stale-guard.md). Checked on this attempt's state,
    // so a racing push committed between attempts is seen.
    const guardRejected = [];
    const staleClinicalOps =
      env.CLINICAL_OPS_STALE_GUARD === '1' && baseRevision < Number(state.clinicalOpsRevision || 0);
    const opsToApply = staleClinicalOps
      ? lwwOps.filter((op) => {
          if (op?.path !== 'clinicalOps' || !isEncryptedEnvelope(op.value)) return true;
          guardRejected.push({ op, reason: 'stale_clinicalOps' });
          return false;
        })
      : lwwOps;
    const appliedResult = applyOps(state, opsToApply, user.id);
    // Written with the guard off too, so turning it on later is safe.
    if (appliedResult.applied.some((op) => op.path === 'clinicalOps' && isEncryptedEnvelope(op.value))) {
      appliedResult.state.clinicalOpsRevision = nextRevision;
    }
    /** @type {unknown[]} */
    const sidecarApplied = [];
    for (let i = 0; i < sidecarOps.length; i += 1) {
      sidecarApplied.push(await applyInternoAccessUpsert(db, roomId, sidecarOps[i]));
    }
    lastApplied = [...appliedResult.applied, ...sidecarApplied];
    lastRejected = [...guardRejected, ...appliedResult.rejected];
    const noopAck = tryNoopMutationAck(
      lastApplied,
      lastRejected,
      expectedRevision,
      baseRevision
    );
    if (noopAck) return (await replayResponse(expectedRevision)) || noopAck;
    const committed = await commitMutationBatch(env, db, {
      roomId,
      expectedRevision,
      nextRevision,
      userId: user.id,
      clientMutationId,
      applied: lastApplied,
      nextState: appliedResult.state,
      legacyShardBytes,
      labSetBytes,
      priorLabBytes,
      shardBaseline,
    });
    if (committed.ok) {
      // appliedResult.applied only — not sidecarApplied (internoAccessUpsert rows
      // aren't {path,value} LWW ops the client's ops-apply path understands).
      // Off the response path when the runtime gives a ctx: the commit is
      // already durable and the ack does not depend on the broadcast.
      // settings/{id} stays out of the broadcast: peers pull, and pull filters it per caller.
      await notifyRoomRevision(env, roomId, committed.revision, stripUserSettingsOps(appliedResult.applied), ctx);
      return withMovedHint(db, room, {
        revision: committed.revision,
        applied: lastApplied,
        rejected: lastRejected,
        needPull: lastNeedPull,
      });
    }
    if (committed.reason === 'duplicate_client') {
      const raced = await loadPriorMutation(db, roomId, clientMutationId);
      if (raced) {
        // Committed before our room read = a replay: answer at that revision,
        // as the old upfront check did. Otherwise a concurrent twin won.
        const at = Number(raced.revision) <= expectedRevision ? expectedRevision : nextRevision;
        return priorMutationResponse(env, raced, at, baseRevision);
      }
    }
  }

  throw new SyncError(
    'revision_stale',
    'Otro dispositivo actualizó la sala al mismo tiempo. Reintenta tras sincronizar.'
  );
}

/**
 * Rollback tool for the per-patient split (schema 013): write the room back as
 * one fat core blob without the `patientsSharded` marker and drop its patient
 * rows. Set PATIENT_SHARD_WRITE=0 first, or the next push splits it again.
 * Gated on the revision it read, so a push that lands in between makes this
 * retry instead of overwriting it. Rooms that were never split are left alone.
 * @returns {Promise<{ changed: boolean }>}
 */
export async function refattenRoomCore(env, db, roomId) {
  for (let attempt = 0; attempt < MUTATION_COMMIT_ATTEMPTS; attempt += 1) {
    const roomRow = await db
      .prepare('SELECT revision, storage_bytes FROM rooms WHERE id = ?')
      .bind(roomId)
      .first();
    if (!roomRow) throw new SyncError('not_found', 'Sala no encontrada.');
    const revision = Number(roomRow.revision);
    const { state, coreBytesAtLoad, shardBaseline } = await loadRoomState(env, db, roomId, {
      skipLabShards: true,
    });
    if (!shardBaseline) return { changed: false };
    const { labSidecars: _labs, ...coreState } = state;
    const { ciphertext, iv, storageBytes } = await encodeRoomState(env, coreState);
    if (storageBytes > QUOTAS.batchRawBytes) {
      throw new SyncError(
        'payload_too_large',
        `La sala es demasiado grande para volver a un solo bloque (${QUOTAS.batchRawBytes} bytes).`
      );
    }
    const labBytes = Math.max(0, Number(roomRow.storage_bytes || 0) - coreBytesAtLoad);
    const now = new Date().toISOString();
    const gate = 'EXISTS (SELECT 1 FROM rooms WHERE id = ? AND revision = ?)';
    const results = await db.batch([
      db
        .prepare(
          `UPDATE room_state SET ciphertext = ?, iv = ?, updated_at = ? WHERE room_id = ? AND ${gate}`
        )
        .bind(ciphertext, iv, now, roomId, roomId, revision),
      db
        .prepare(`DELETE FROM room_state_patients WHERE room_id = ? AND ${gate}`)
        .bind(roomId, roomId, revision),
      db
        .prepare('UPDATE rooms SET storage_bytes = ? WHERE id = ? AND revision = ?')
        .bind(storageBytes + labBytes, roomId, revision),
    ]);
    if (Number(results?.[0]?.meta?.changes ?? 0) === 1) return { changed: true };
  }
  throw new SyncError(
    'revision_stale',
    'Otro dispositivo actualizó la sala al mismo tiempo. Reintenta.'
  );
}

/** @param {URL} url */
function isMobileLabPullRequest(url) {
  return url.searchParams.get('mobile') === '1';
}

/** @param {unknown[]} ops @param {Date} now */
function filterPullOpsForMobileLabWindow(ops, now) {
  if (!Array.isArray(ops)) return ops;
  return ops.filter((op) => {
    const path = String(op?.path || '');
    if (!path.startsWith('labSidecars/')) return true;
    return isLabSetWithinMobileHistoryWindow(op?.value, now);
  });
}

/**
 * Snapshot for a pull past the revision gap. A full snapshot (no per-client
 * `labsHave` trim) is the same for every member, so it comes from the room's
 * Durable Object, which shares one D1 read among all pulls that need it.
 * Falls back to a direct read when the hub is missing or fails.
 * @returns {Promise<{ state: object, atRevision?: number }>}
 */
async function loadGapSnapshot(env, db, roomId, revision, since, snapshotOpts) {
  const hub = env?.ROOM_SYNC_HUB;
  if (hub && !(snapshotOpts?.labsHave instanceof Set)) {
    try {
      const stub = hub.get(hub.idFromName(roomId));
      const shared = await stub.fullSnapshot(roomId, revision);
      // Never send a client back in time.
      if (shared?.state && Number(shared.revision) > since) {
        return { state: shared.state, atRevision: Number(shared.revision) };
      }
    } catch (err) {
      console.warn('[rplus-sync] shared snapshot failed, reading directly:', err?.message || err);
    }
  }
  return loadRoomState(env, db, roomId, snapshotOpts);
}

/** @param {Request} request @param {{ WORKER_DATA_KEY?: string }} env @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId */
async function handlePull(request, env, db, roomId) {
  const url = new URL(request.url);
  if (url.searchParams.get('scope') === 'clinicalOps') {
    return handleClinicalOpsPull(request, env, db, roomId);
  }
  const since = Number(url.searchParams.get('since') ?? 0);
  const mobileLabWindow = isMobileLabPullRequest(url);
  // Newer clients list the patient ids they hold; a catch-up snapshot then
  // sends only lab sets written after `since` plus all labs of the patients
  // they lack. Old clients (no param) keep the full snapshot.
  const labsHaveParam = url.searchParams.get('labsHave');
  const snapshotOpts =
    labsHaveParam !== null && since > 0
      ? {
          labsSince: since,
          labsHave: new Set(labsHaveParam.split(',').filter(Boolean)),
          // Opt-in: only clients that apply a snapshot additively get one
          // without the patients they already hold unchanged.
          patientsDelta: url.searchParams.get('patientsDelta') === '1',
        }
      : {};
  const authStmt = await memberStatement(db, request, roomId);
  if (!authStmt) memberFromRow(null);
  // The mutations select rides in the auth batch: one trip, one snapshot.
  // Nothing from it is used unless auth passes. It stops at the revision the
  // batch sees and returns nothing past the snapshot gap, so a big gap never
  // loads a big history into the D1 isolate. Same for bytes: D1 sends BLOBs as
  // digit lists (~4x), so ~94 rows of 16 MB hit the 50 MB response cap on
  // 2026-11-04. Over PULL_OPS_MAX_BYTES it returns no rows and the snapshot
  // path below answers.
  const [authRes, mutationsRes] = await db.batch([
    authStmt,
    db
      .prepare(
        `SELECT revision, ops_json, ciphertext, iv FROM mutations
         WHERE room_id = ? AND revision > ?
           AND revision <= (SELECT revision FROM rooms WHERE id = ?)
           AND (SELECT revision FROM rooms WHERE id = ?) - ? <= ?
           AND (SELECT COALESCE(SUM(COALESCE(LENGTH(ciphertext), LENGTH(ops_json))), 0) FROM mutations
                WHERE room_id = ? AND revision > ?) <= ?
         ORDER BY revision ASC`
      )
      .bind(roomId, since, roomId, roomId, since, PULL_REVISION_GAP, roomId, since, PULL_OPS_MAX_BYTES),
  ]);
  const { user, room } = memberFromRow(authRes?.results?.[0] ?? null);

  const revision = Number(room.revision);
  if (since >= revision) {
    return withMovedHint(db, room, { revision, ops: [], userSettings: {} });
  }

  // Snapshot body. Other members' `settings/{id}` never leave the Worker: the
  // caller gets only its own value, as `userSettings: { [callerId]: value }`.
  // `atRevision`: a shared snapshot may be a few revisions behind the room;
  // the client then pulls the ops after it.
  const snapshotResponse = ({ state, atRevision = revision }) => {
    const payload = mobileLabWindow ? filterRoomStateLabSidecarsForMobile(state) : state;
    return Response.json({
      revision: atRevision,
      needSnapshot: true,
      state: stateWithoutUserSettings(payload),
      userSettings: ownUserSettingsFromState(state, user.id),
    });
  };

  const gap = revision - since;
  // CRITICAL: check gap BEFORE selecting mutations. Loading 1000+ ops_json rows
  // (tens of MB) into the D1 isolate exceeds memory and resets the DB.
  if (shouldReturnSnapshotPull(gap)) {
    return snapshotResponse(await loadGapSnapshot(env, db, roomId, revision, since, snapshotOpts));
  }

  const rows = mutationsRes?.results ?? [];
  let cumulativeBytes = 0;
  /** @type {unknown[]} */
  const ops = [];
  for (const row of rows) {
    cumulativeBytes += row.ciphertext
      ? toUint8Array(row.ciphertext).length
      : new TextEncoder().encode(String(row.ops_json || '[]')).length;
    if (shouldReturnSnapshotPull(gap, cumulativeBytes)) {
      return snapshotResponse(await loadGapSnapshot(env, db, roomId, revision, since, snapshotOpts));
    }
    const parsed = await decodeMutationOps(env, row);
    if (Array.isArray(parsed)) ops.push(...parsed);
  }

  if (!ops.length && since < revision) {
    return snapshotResponse(await loadRoomState(env, db, roomId, snapshotOpts));
  }

  const shareOps = stripUserSettingsOps(ops);
  const outOps = mobileLabWindow ? filterPullOpsForMobileLabWindow(shareOps) : shareOps;
  return withMovedHint(db, room, { revision, ops: outOps, userSettings: ownUserSettingsFromOps(ops, user.id) });
}

/**
 * Team directory only (`?scope=clinicalOps`): Mi rotación's join-by-code and
 * team refresh used a full `since=0` snapshot just to read `clinicalOps`, which
 * read and decrypted every patient row and every lab set of the room. A burst
 * of joins overloaded D1 ("Too many resources consumed within a 10 second
 * window", 2026-12-01). clinicalOps lives in the core row for both sharded and
 * legacy rooms, so auth + that one row in a single batch is enough.
 * @param {Request} request @param {{ WORKER_DATA_KEY?: string }} env
 * @param {import('@cloudflare/workers-types').D1Database} db @param {string} roomId
 */
async function handleClinicalOpsPull(request, env, db, roomId) {
  const authStmt = await memberStatement(db, request, roomId);
  if (!authStmt) memberFromRow(null);
  const [authRes, coreRes] = await db.batch([
    authStmt,
    db.prepare('SELECT ciphertext, iv FROM room_state WHERE room_id = ?').bind(roomId),
  ]);
  const { room } = memberFromRow(authRes?.results?.[0] ?? null);
  const row = coreRes?.results?.[0];
  if (!row) throw new SyncError('not_found', 'Estado de sala no encontrado.');
  const core = await decodeRoomState(env, row.ciphertext, row.iv);
  return Response.json({
    revision: Number(room.revision),
    scope: 'clinicalOps',
    state: { clinicalOps: core?.clinicalOps ?? null },
  });
}
