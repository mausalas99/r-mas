/**
 * Push/pull clinicalOps to the Nube room for a team's sala (not the user's active census room).
 */
import { createCloudSyncApi } from './api-client.mjs';
import { pushCloudOpsDirect } from './cloud-push-direct.mjs';
import { getCachedRoomDek } from './room-dek.mjs';
import { isEncryptedEnvelope } from './crypto.mjs';
import { cloudSyncNowIso } from './cloud-sync-clock.mjs';
import { hydrateClinicalTeamsAfterCloudPull } from './clinical-ops-hydrate.mjs';
import { createOpFold, foldCloudOp } from './pull-apply-state.mjs';
import { isCloudSala, normalizeCloudSala } from './sala-allowlist.mjs';
import {
  getCloudSyncToken,
  getCloudSyncUrl,
  getCloudSyncRoomSnapshot,
} from './settings.mjs';
import { isCloudSyncActive } from './nube-sync-policy.mjs';
import { resolveCloudActorId } from './mutate-bridge.mjs';
import { clinicalSessionContext } from '../../clinical-session-context.mjs';
import { normalizeUsername } from '../../clinical-username.mjs';

const SALA_ROOMS_KEY = 'rpc-cloud-sala-rooms';

/** @returns {Record<string, { roomId: string, revision: number, sala?: string }>} */
function readSalaRooms() {
  try {
    const raw = localStorage.getItem(SALA_ROOMS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** @param {Record<string, { roomId: string, revision: number, sala?: string }>} rooms */
function writeSalaRooms(rooms) {
  try {
    localStorage.setItem(SALA_ROOMS_KEY, JSON.stringify(rooms));
  } catch (e) {
    console.warn('[cloud-clinical-ops-sala] failed to write ' + SALA_ROOMS_KEY, e);
  }
}

function salaCacheKey(sala) {
  return normalizeCloudSala(sala);
}

/** Rooms are one per (sala, YYYY-MM) — cloud/sync-worker/src/rooms.js handleEnsureTurn. */
function currentTurnKey() {
  return String(getCloudSyncRoomSnapshot()?.turnKey || '').trim();
}

/** @param {string} sala */
export function getSalaRoomCache(sala) {
  const key = salaCacheKey(sala);
  const entry = readSalaRooms()[key];
  if (!entry?.roomId) return { roomId: '', revision: 0 };
  const turn = currentTurnKey();
  // Last month's room id is dead: every push lands where no peer or iPad reads.
  if (turn && String(entry.turnKey || '') !== turn) return { roomId: '', revision: 0 };
  return {
    roomId: String(entry.roomId),
    revision: Number(entry.revision) || 0,
  };
}

/** Salas with a cached room for the current turn — rooms that already exist, none created. */
export function cachedTurnRoomSalas() {
  return Object.keys(readSalaRooms()).filter((sala) => getSalaRoomCache(sala).roomId);
}

/** @param {string} sala @param {{ id: string, revision?: number, turnKey?: string }} room */
export function rememberSalaRoom(sala, room) {
  const key = salaCacheKey(sala);
  if (!key || !room?.id) return;
  const rooms = readSalaRooms();
  const prev = rooms[key];
  const sameRoom = prev?.roomId === String(room.id);
  rooms[key] = {
    roomId: String(room.id),
    revision: Number(room.revision) || (sameRoom ? Number(prev?.revision) || 0 : 0),
    sala: key,
    turnKey: String(room.turnKey || '').trim() || currentTurnKey(),
  };
  writeSalaRooms(rooms);
}

/** @param {string} sala */
function forgetSalaRoom(sala) {
  const rooms = readSalaRooms();
  delete rooms[salaCacheKey(sala)];
  writeSalaRooms(rooms);
}

/** @param {string} sala @param {number} revision */
export function advanceSalaRoomRevision(sala, revision) {
  const key = salaCacheKey(sala);
  const next = Number(revision) || 0;
  if (!key || next <= 0) return;
  const rooms = readSalaRooms();
  const entry = rooms[key];
  if (!entry?.roomId) return;
  if (next > Number(entry.revision || 0)) {
    rooms[key] = { ...entry, revision: next };
    writeSalaRooms(rooms);
  }
}

function createApi() {
  return createCloudSyncApi({
    getBaseUrl: getCloudSyncUrl,
    getToken: getCloudSyncToken,
  });
}

function dbApi() {
  if (typeof window === 'undefined') return null;
  return window.rplusDb || window.electronAPI || null;
}

/** @param {string} sala */
export async function ensureTurnRoomForSala(sala) {
  const normalized = normalizeCloudSala(sala);
  if (!isCloudSala(normalized) || !getCloudSyncToken()) return null;

  // The census room already IS this sala's (sala, turn) room — no round trip, and
  // no chance of ensure-turn moving the active-room pointer off it.
  const snap = getCloudSyncRoomSnapshot();
  const home = normalizeCloudSala(snap?.sala || '');
  if (snap?.id && home === normalized) {
    rememberSalaRoom(normalized, snap);
    return { id: String(snap.id), revision: getSalaRoomCache(normalized).revision, sala: normalized };
  }

  const cached = getSalaRoomCache(normalized);
  if (cached.roomId) {
    return { id: cached.roomId, revision: cached.revision, sala: normalized };
  }

  const api = createApi();
  // Join only, active room untouched: this device must not become the owner (and
  // key holder) of another sala's month room, e.g. on day 1 before that sala's
  // own team opened R+. No room yet → null; callers retry on the next sync.
  let data;
  try {
    data = await api.ensureTurn({ sala: normalized, createIfMissing: false, setActive: false });
  } catch (err) {
    // No room yet, or this account is not approved for that ward: nothing to push to.
    const code = String(err?.data?.error || '');
    if (code === 'not_found' || code === 'sala_not_approved') return null;
    throw err;
  }
  const room = data?.room;
  if (!room?.id) return null;
  rememberSalaRoom(normalized, room);
  // A Worker without `setActive` moved the user's active room to this sala; put
  // the pointer back on the census room, or the iPad resolves to the wrong sala.
  if (!data?.activeUnchanged && snap?.id && isCloudSala(home)) {
    await api.ensureTurn({ sala: home }).catch(() => null);
  }
  return room;
}

/** @param {string} sala */
async function collectClinicalOpsForSala(sala) {
  const api = dbApi();
  if (!api || typeof api.dbClinicalOpsExport !== 'function') return null;
  const res = await api.dbClinicalOpsExport({ sala: normalizeCloudSala(sala) });
  if (!res || res.ok === false) return null;
  return res.snapshot && typeof res.snapshot === 'object' ? res.snapshot : null;
}

let lastClinicalOpsStamp = '';
/**
 * A new stamp for every clinicalOps push, always later than the last one. The echo
 * guard (cloud-sync-echo-guard.mjs) skips an op whose path + updatedAt it already sent,
 * so two pushes in the same millisecond (or after the server clock offset moved back)
 * would drop the second one while still answering ok:true.
 */
function nextClinicalOpsStamp() {
  let at = cloudSyncNowIso();
  if (at <= lastClinicalOpsStamp) at = new Date(Date.parse(lastClinicalOpsStamp) + 1).toISOString();
  lastClinicalOpsStamp = at;
  return at;
}

/**
 * The Worker refused this device's team list (stale copy, or plain over sealed):
 * pull the room copy since 0, merge it, push the union once. A failed pull or a
 * second refusal stops: no push loop.
 * @param {string} normalized @param {{ retried?: boolean }} opts @param {string} reason
 */
async function repullThenPushOnce(normalized, opts, reason) {
  if (opts.retried) return { ok: false, reason };
  const pulled = await pullClinicalOpsForSala(normalized, { since: 0, repush: false }).catch(() => null);
  // The push replaces the room's list whole: only push a list that merged the room's.
  if (pulled?.ok !== true || pulled.merged !== true) return { ok: false, reason };
  return pushLocalClinicalOpsToSala(normalized, { retried: true });
}

/**
 * Raw push, no merge. Not exported: an encrypted clinicalOps push replaces the
 * room copy whole, so a push from a Mac that has not pulled first drops peers'
 * leave tombstones and brings the member back for everyone. Callers use
 * syncClinicalOpsForSala (pull + merge, then push).
 * @param {string} sala @param {{ retried?: boolean }} [opts]
 */
export async function pushLocalClinicalOpsToSala(sala, opts = {}) {
  if (!isCloudSyncActive() || !getCloudSyncToken()) {
    return { ok: false, reason: 'bridge_inactive' };
  }
  const normalized = normalizeCloudSala(sala);
  if (!isCloudSala(normalized)) return { ok: false, reason: 'invalid_sala' };

  const room = await ensureTurnRoomForSala(normalized);
  if (!room?.id) return { ok: false, reason: 'no_room' };

  const clinicalOps = await collectClinicalOpsForSala(normalized);
  if (clinicalOps == null) return { ok: false, reason: 'no_snapshot' };

  const actorId = resolveCloudActorId();
  const updatedAt = nextClinicalOpsStamp();
  const api = createApi();

  let pushed;
  try {
    pushed = await pushCloudOpsDirect(
    api,
    String(room.id),
    [
      {
        path: 'clinicalOps',
        value: clinicalOps,
        updatedAt,
        actorId,
      },
    ],
    () => getSalaRoomCache(normalized).revision,
    // Sala cursor only: the main sync cursor moves on its own pull, which also
    // brings the entry ops committed before ours (moving it here skipped them).
    (revision) => advanceSalaRoomRevision(normalized, revision)
  );
  } catch (err) {
    // Sealed room, and this device sent its list plain: api.push loaded the key.
    // Same as a stale copy: pull the sealed list, merge it, push the union once.
    const keyNowHeld = err?.data?.error === 'room_key_required' && getCachedRoomDek(String(room.id));
    if (!keyNowHeld) throw err;
    return repullThenPushOnce(normalized, opts, 'room_key_required');
  }

  // The Worker refused a copy built on an old pull (docs/core/29): pull the room
  // copy, merge it in, push the union once more. A failed pull or a second refusal stops.
  if (pushed.staleClinicalOps > 0) return repullThenPushOnce(normalized, opts, 'stale_clinicalOps');

  return { ok: true, sala: normalized, roomId: String(room.id), ...pushed };
}

/**
 * Rows a peer's whole-doc push can drop from the room (encrypted clinicalOps is a
 * blind replace on the Worker). Membership rows are left out: their user_ids are
 * remapped per device, so a key compare would re-push forever.
 */
const CLINICAL_OPS_ROW_KEYS = [
  ['teams', ['team_id']],
  ['patient_team_assignment', ['patient_id', 'team_id', 'effective_at']],
];

/** Leave and rejoin records, with their time stamp. A dropped leave brings the member back for peers. */
const CLINICAL_OPS_MEMBERSHIP_STAMPS = [
  ['team_membership_removals', 'removed_at'],
  ['team_membership_rejoins', 'joined_at'],
];

// ponytail: one re-push per sala per minute caps a push storm if two exports never agree.
const CLINICAL_OPS_REPUSH_COOLDOWN_MS = 60_000;
const lastClinicalOpsRepushAt = new Map();
const deferredClinicalOpsRepush = new Map();
/** Salas whose repush waits for a good pull: their last room copy came after a missed revision. */
const heldClinicalOpsRepush = new Set();

/** @param {unknown} snapshot @param {string} table @returns {any[]} */
function tableRows(snapshot, table) {
  return Array.isArray(snapshot?.[table]) ? snapshot[table] : [];
}

/** @param {any} row @param {string} field */
function trimmedField(row, field) {
  return String(row?.[field] || '').trim();
}

/** @param {unknown} snapshot @param {string} table @param {string[]} fields */
function clinicalOpsRowKeys(snapshot, table, fields) {
  return new Set(tableRows(snapshot, table).map((row) => fields.map((f) => trimmedField(row, f)).join('\0')));
}

/**
 * Leave/rejoin records: `team \0 @username` → newest stamp. Keyed by @username, not
 * user_id: one person has a different user_id on each device.
 * @param {unknown} snapshot @param {string} table @param {string} stampField
 */
function membershipStampsByHandle(snapshot, table, stampField) {
  const users = tableRows(snapshot, 'clinical_users');
  const handles = new Map(users.map((u) => [trimmedField(u, 'user_id'), normalizeUsername(u?.username)]));
  const stamps = new Map();
  for (const row of tableRows(snapshot, table)) {
    const teamId = trimmedField(row, 'team_id');
    const userId = trimmedField(row, 'user_id');
    const stamp = String(row?.[stampField] || '');
    if (!teamId || !userId || !stamp) continue;
    const key = `${teamId}\0${handles.get(userId) || userId}`;
    if (stamp > (stamps.get(key) || '')) stamps.set(key, stamp);
  }
  return stamps;
}

/** True when the local export holds a leave/rejoin the room copy lacks, or a newer one. */
function membershipStampsRoomLacks(local, room) {
  return CLINICAL_OPS_MEMBERSHIP_STAMPS.some(([table, stampField]) => {
    const roomStamps = membershipStampsByHandle(room, table, stampField);
    for (const [key, stamp] of membershipStampsByHandle(local, table, stampField)) {
      if (stamp > (roomStamps.get(key) || '')) return true;
    }
    return false;
  });
}

/**
 * True when a local team was edited after the room's copy of it (e.g. moved to «Esta
 * rotación» while the push failed). updated_at only: created_at differs per device.
 */
function teamEditsRoomLacks(local, room) {
  const roomStamps = new Map(
    tableRows(room, 'teams').map((row) => [trimmedField(row, 'team_id'), trimmedField(row, 'updated_at')])
  );
  return tableRows(local, 'teams').some((row) => {
    const roomStamp = roomStamps.get(trimmedField(row, 'team_id'));
    return roomStamp !== undefined && trimmedField(row, 'updated_at') > roomStamp;
  });
}

/** True when the local export holds a team, team edit, patient assignment, leave or rejoin the room copy lacks. */
export function clinicalOpsHasRowsRoomLacks(local, room) {
  if (membershipStampsRoomLacks(local, room) || teamEditsRoomLacks(local, room)) return true;
  return CLINICAL_OPS_ROW_KEYS.some(([table, fields]) => {
    const roomKeys = clinicalOpsRowKeys(room, table, fields);
    for (const key of clinicalOpsRowKeys(local, table, fields)) {
      // team_id '' (no team) is a real row; any other empty part is junk.
      const parts = key.split('\0');
      if (parts.some((part, i) => !part && !(table === 'patient_team_assignment' && i === 1))) continue;
      if (!roomKeys.has(key)) return true;
    }
    return false;
  });
}

/**
 * After a pull merge: a peer's push may have replaced the room's clinicalOps with
 * a copy that lacks our teams/assignments. The local merge kept them — push them back,
 * same as eventualidades/monitoreo re-push their union.
 * A copy that came after a missed revision (`gap`: a WebSocket broadcast past
 * local + 1) may lack a peer's change, and the push replaces the room copy whole:
 * hold it until a good pull (flushHeldClinicalOpsRepush). Same rule as the guard
 * in syncClinicalOpsForSala: never push over a room copy we may not have.
 * @param {string} sala @param {unknown} roomClinicalOps decrypted room copy just merged
 * @param {{ gap?: boolean }} [opts]
 */
export async function repushClinicalOpsIfRoomLacksLocal(sala, roomClinicalOps, opts = {}) {
  if (!roomClinicalOps || typeof roomClinicalOps !== 'object' || roomClinicalOps.enc === 1) return false;
  const normalized = normalizeCloudSala(sala);
  if (!isCloudSala(normalized)) return false;
  if (opts.gap) {
    heldClinicalOpsRepush.add(normalized);
    return false;
  }
  // A current copy settles any hold: the checks below push what the room lacks.
  heldClinicalOpsRepush.delete(normalized);
  const now = Date.now();
  const wait = CLINICAL_OPS_REPUSH_COOLDOWN_MS - (now - (lastClinicalOpsRepushAt.get(normalized) || 0));
  if (wait > 0) {
    // Check again when the cooldown ends: no later pull carries this peer copy
    // again, so a need seen inside the cooldown was lost for good.
    if (!deferredClinicalOpsRepush.has(normalized)) {
      const timer = setTimeout(() => {
        deferredClinicalOpsRepush.delete(normalized);
        // A gap copy came after this one: this copy is older still, wait for the good pull.
        if (heldClinicalOpsRepush.has(normalized)) return;
        void repushClinicalOpsIfRoomLacksLocal(normalized, roomClinicalOps);
      }, wait);
      /** @type {{ unref?: () => void }} */ (timer).unref?.();
      deferredClinicalOpsRepush.set(normalized, timer);
    }
    return false;
  }
  const local = await collectClinicalOpsForSala(normalized);
  if (!local || !clinicalOpsHasRowsRoomLacks(local, roomClinicalOps)) return false;
  lastClinicalOpsRepushAt.set(normalized, now);
  const res = await pushLocalClinicalOpsToSala(normalized).catch((err) => {
    retryClinicalOpsLater(normalized, err);
    return null;
  });
  return !!res?.ok;
}

const CLINICAL_OPS_RETRY_FIRST_MS = 15_000;
const CLINICAL_OPS_RETRY_MAX_MS = 5 * 60_000;
/** Ward → failed tries in a row, and whether the next one is already set. */
const clinicalOpsRetries = new Map();

/**
 * A team edit whose send failed was never sent again. Pull + push the ward again after
 * 15 s, then 30 s… up to 5 min, until the Worker answers. A refusal (4xx) is an answer:
 * the same request would be refused again.
 * @param {string} sala @param {any} err
 */
function retryClinicalOpsLater(sala, err) {
  const status = Number(err?.status) || 0;
  if (status >= 400 && status < 500) return;
  const { tries = 0, waiting = false } = clinicalOpsRetries.get(sala) || {};
  if (waiting) return;
  clinicalOpsRetries.set(sala, { tries: tries + 1, waiting: true });
  const timer = setTimeout(() => {
    clinicalOpsRetries.set(sala, { tries: tries + 1, waiting: false });
    void syncClinicalOpsForSala(sala).catch(() => null);
  }, Math.min(CLINICAL_OPS_RETRY_FIRST_MS * 2 ** tries, CLINICAL_OPS_RETRY_MAX_MS));
  /** @type {{ unref?: () => void }} */ (timer).unref?.();
}

/**
 * After a good pull: each held sala pulls its full room copy once; that pull's
 * repush then sends what the room lacks (one push, cooldown as usual).
 */
export async function flushHeldClinicalOpsRepush() {
  const salas = [...heldClinicalOpsRepush];
  heldClinicalOpsRepush.clear();
  for (const sala of salas) {
    const res = await pullClinicalOpsForSala(sala, { since: 0 }).catch(() => null);
    if (res?.ok !== true) heldClinicalOpsRepush.add(sala);
  }
}

/** @param {unknown[]} ops */
function foldClinicalOpsFromOps(ops) {
  const fold = createOpFold();
  for (let i = 0; i < ops.length; i += 1) foldCloudOp(fold, ops[i]);
  return fold.clinicalOps ?? null;
}

/** @param {unknown} clinicalOps @returns {Promise<boolean>} true when the copy merged */
async function applyClinicalOpsSnapshot(clinicalOps) {
  const { isClinicalOpsSyncAvailable, applyClinicalOpsSnapshot } = await import(
    '../../clinical-ops-sync.mjs'
  );
  if (isClinicalOpsSyncAvailable()) {
    return (await applyClinicalOpsSnapshot(clinicalOps))?.ok === true;
  }
  // iPad/PWA: no SQLCipher — hydrate session scope from the snapshot directly.
  const { applyClinicalScopeFromOpsSnapshot } = await import(
    '../../clinical-access-runtime.mjs'
  );
  return !!applyClinicalScopeFromOpsSnapshot(clinicalOps);
}

/** @param {string} sala */
function validateSalaPull(sala) {
  if (!getCloudSyncToken()) return { ok: false, reason: 'no_token' };
  const normalized = normalizeCloudSala(sala);
  if (!isCloudSala(normalized)) return { ok: false, reason: 'invalid_sala' };
  return { ok: true, normalized };
}

/** @param {unknown} pull */
function resolveClinicalOpsFromPull(pull) {
  const ops = Array.isArray(pull?.ops) ? pull.ops : [];
  const clinicalOps = pull?.state?.clinicalOps ?? (ops.length ? foldClinicalOpsFromOps(ops) : null);
  return { ops, clinicalOps };
}

/**
 * A cached room that was deleted or left on another device answers
 * not_member / not_found forever: forget it and ask for this month's room once.
 * @param {string} sala @param {string} roomId @param {number} since
 */
async function pullSalaRoomOrRejoin(sala, roomId, since) {
  const opts = { scope: 'clinicalOps' };
  try {
    return await createApi().pull(roomId, since, opts);
  } catch (err) {
    const code = String(err?.data?.error || '');
    if (code !== 'not_member' && code !== 'not_found') throw err;
    forgetSalaRoom(sala);
    const room = await ensureTurnRoomForSala(sala);
    if (!room?.id || String(room.id) === roomId) throw err;
    return createApi().pull(String(room.id), 0, opts);
  }
}

/** @param {string} sala @param {{ since?: number, repush?: boolean }} [opts] repush false: the caller pushes itself */
export async function pullClinicalOpsForSala(sala, opts = {}) {
  const validated = validateSalaPull(sala);
  if (!validated.ok) return validated;

  const normalized = validated.normalized;
  const room = await ensureTurnRoomForSala(normalized);
  if (!room?.id) return { ok: false, reason: 'no_room' };

  const cached = getSalaRoomCache(normalized);
  const since = opts.since != null ? Number(opts.since) || 0 : cached.revision;
  // Only clinicalOps is applied here, so ask for just that. A Worker without
  // `scope` support ignores it and answers with the usual ops/snapshot.
  const pull = await pullSalaRoomOrRejoin(normalized, String(room.id), since);
  if (pull?.revision != null) {
    // Sala cursor only: this pull applies clinicalOps alone, so the main cursor
    // must stay behind for the entry ops in the same range.
    advanceSalaRoomRevision(normalized, Number(pull.revision) || 0);
  }

  const { ops, clinicalOps } = resolveClinicalOpsFromPull(pull);
  // merged: the room's team list is now in the local DB. Not so when the merge
  // failed or the copy is still sealed (no key, or a key that cannot open it).
  let merged = false;
  if (clinicalOps != null) {
    merged = (await applyClinicalOpsSnapshot(clinicalOps)) && !isEncryptedEnvelope(clinicalOps);
    if (opts.repush !== false) await repushClinicalOpsIfRoomLacksLocal(normalized, clinicalOps);
  }

  await hydrateClinicalTeamsAfterCloudPull();
  return { ok: true, sala: normalized, ops: ops.length, merged };
}

/**
 * Pull remote clinicalOps (full snapshot) then push local SQLCipher export.
 * Join/create/profile must do this — a stale LWW snapshot wipes peer assignments.
 * @param {string} sala
 */
export async function syncClinicalOpsForSala(sala) {
  if (!isCloudSyncActive() || !getCloudSyncToken()) return { ok: false, reason: 'bridge_inactive' };
  const normalized = normalizeCloudSala(sala);
  if (!isCloudSala(normalized)) return { ok: false, reason: 'invalid_sala' };
  const pulled = await pullClinicalOpsForSala(normalized, { since: 0 }).catch((err) => {
    retryClinicalOpsLater(normalized, err);
    return null;
  });
  // The push replaces the whole team list: never push over a failed pull.
  if (pulled?.ok !== true) return { ok: false, reason: pulled?.reason || 'pull_failed' };
  try {
    const res = await pushLocalClinicalOpsToSala(normalized);
    if (res?.ok) clinicalOpsRetries.delete(normalized);
    return res;
  } catch (err) {
    retryClinicalOpsLater(normalized, err);
    throw err;
  }
}

/** @param {string[]} salas */
export async function pushClinicalOpsForSalas(salas) {
  const targets = [
    ...new Set(
      (salas || [])
        .map((s) => normalizeCloudSala(s))
        .filter((s) => isCloudSala(s))
    ),
  ];
  if (!targets.length) return { ok: false, reason: 'no_salas' };
  let last = { ok: false, reason: 'no_push' };
  let firstErr = null;
  for (const sala of targets) {
    // One sala's refusal (e.g. another sala's sealed room this device holds no key
    // for) must not stop the salas after it. The first error is thrown at the end.
    try {
      last = await syncClinicalOpsForSala(sala);
    } catch (err) {
      firstErr ||= err;
      last = { ok: false, reason: 'push_failed' };
    }
    // Each sala fires two document-wide CustomEvents to dozens of listeners.
    // Yield a frame between salas so a multi-sala sync can't chain them into
    // one unbroken block on the main thread.
    await new Promise(requestAnimationFrame);
  }
  if (firstErr) throw firstErr;
  return last;
}

/** Collect salas from local teams export (effective team sala). */
export async function listLocalTeamSalas() {
  const api = dbApi();
  if (!api || typeof api.dbClinicalOpsExport !== 'function') return [];
  const res = await api.dbClinicalOpsExport();
  if (!res?.snapshot?.teams) return [];
  const salas = new Set();
  for (const team of res.snapshot.teams) {
    const direct = normalizeCloudSala(team?.sala);
    if (isCloudSala(direct)) {
      salas.add(direct);
      continue;
    }
    const createdBy = String(team?.created_by || '').trim();
    const creator = (res.snapshot.clinical_users || []).find(
      (u) => String(u.user_id) === createdBy
    );
    const inferred = normalizeCloudSala(creator?.sala);
    if (isCloudSala(inferred)) salas.add(inferred);
  }
  return [...salas];
}

/** @param {{ homeSala?: string }} [opts] */
function resolveConnectHomeSala(opts) {
  return normalizeCloudSala(
    opts.homeSala ||
      clinicalSessionContext.user?.sala ||
      getCloudSyncRoomSnapshot()?.sala ||
      ''
  );
}

/** @param {Set<string>} pullTargets */
async function pullClinicalOpsForSalas(pullTargets) {
  let pulled = 0;
  for (const sala of pullTargets) {
    const res = await pullClinicalOpsForSala(sala).catch(() => null);
    if (res?.ok) pulled += 1;
  }
  return pulled;
}

/**
 * On Nube connect: pull team directories for home + known salas, then push local teams
 * so peers see them without waiting for a manual edit in Mi rotación.
 *
 * @param {{ homeSala?: string }} [opts]
 */
export async function syncCloudClinicalOpsOnConnect(opts = {}) {
  if (!getCloudSyncToken() || !isCloudSyncActive()) {
    return { ok: false, reason: 'inactive' };
  }

  const homeSala = resolveConnectHomeSala(opts);
  const pullTargets = new Set();
  if (isCloudSala(homeSala)) pullTargets.add(homeSala);
  for (const sala of await listLocalTeamSalas()) pullTargets.add(sala);

  const pulled = await pullClinicalOpsForSalas(pullTargets);

  // After pull, local DB may include remote teams — push all salas that now have teams.
  const pushTargets = await listLocalTeamSalas();
  if (!pushTargets.length) {
    return { ok: true, pulled, pushed: 0 };
  }
  const push = await pushClinicalOpsForSalas(pushTargets);
  return {
    ok: !!push?.ok,
    pulled,
    pushed: pushTargets.length,
    salas: pushTargets,
  };
}
