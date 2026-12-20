/**
 * Pure cloud pull state folding (no renderer/LAN imports — safe for unit tests).
 */
import { mergeNeumoStudies } from './neumo-studies-sync.mjs';
import { mergeMedAdmin } from './cloud-sync-clock.mjs';

const ENTRY_SKIP_KEYS = new Set([
  'id',
  'note',
  'indicaciones',
  'historiaClinica',
  'eventualidades',
  'monitoreo',
  'medReceta',
  'vpo',
  'listadoProblemas',
  'medPharmProfile',
  'fields',
]);

/**
 * True for a still-wrapped `{ enc: 1, iv, ct }` envelope this device could not
 * open (no room DEK yet, or a stale/wrong one). That must never be merged into
 * local state as if it were the real value — it would read back as "cleared"
 * (see MISTAKES.md 2026-09-17). This module imports only pure leaves, so the
 * check is duplicated from crypto.mjs's isEncryptedEnvelope rather than imported.
 * @param {unknown} value
 */
function isCiphertext(value) {
  return !!value && typeof value === 'object' && /** @type {any} */ (value).enc === 1;
}

/**
 * Debug trace for monitoreo ops (iOS → desktop sync). Off unless
 * `localStorage['rplus:debugMonitoreo'] === '1'`. Logs ids only, never values.
 * @param {string} stage @param {{ path?: string, actorId?: string, value?: unknown }} op
 */
export function logMonitoreoOp(stage, op) {
  try {
    if (globalThis.localStorage?.getItem('rplus:debugMonitoreo') !== '1') return;
    const v = /** @type {any} */ (op?.value);
    const hist = Array.isArray(v?.historial) ? v.historial : [];
    console.debug('[monitoreo]', stage, {
      path: op?.path,
      actorId: op?.actorId,
      state: isCiphertext(v) ? 'still {enc:1}' : 'decrypted',
      historial: isCiphertext(v) ? null : hist.length,
      iosRows: hist.map((r) => String(r?.id || '')).filter((id) => id.startsWith('ios-')),
    });
  } catch {
    /* debug only */
  }
}

/** @param {Record<string, unknown>} sidecarMap */
export function assembleLabHistoryFromSidecars(sidecarMap) {
  if (!sidecarMap || typeof sidecarMap !== 'object') return [];
  return Object.values(sidecarMap).filter((row) => row && typeof row === 'object' && !isCiphertext(row));
}

/**
 * Wire-only key riding inside `fields` alongside registro (Part A's one-way
 * fingerprint for re-admit matching) — never a real patient property, never
 * merged into local state.
 */
const FIELDS_WIRE_ONLY_KEYS = new Set(['registroFp']);
/** Older desktops also send the Meds marks inside `fields`, in their local shape: only entries/{id}/medAdmin counts. */
const FIELDS_IGNORED_KEYS = new Set([...FIELDS_WIRE_ONLY_KEYS, 'medAdmin', 'medAdminSync']);

/** @param {Record<string, unknown>} entry */
function buildPatientFromCloudEntry(entry) {
  const patientId = String(entry.id).trim();
  const fields = entry.fields;
  const patient = { id: patientId };
  if (fields && typeof fields === 'object') {
    // Same ciphertext guard as note/medReceta below — registro/diagnosticosList/
    // diagnosticosText inside `fields` can still be a locked {enc:1,...} envelope
    // when this device has no room DEK yet (no password entered this session).
    // Leaving the key unset here is what shows the same blank/locked placeholder
    // notes already show in that case, instead of leaking the raw ciphertext object.
    for (const [key, value] of Object.entries(fields)) {
      if (FIELDS_IGNORED_KEYS.has(key) || isCiphertext(value)) continue;
      patient[key] = value;
    }
  }
  // neumoStudies (R+ Neumo) and medAdmin ride through here as plain; sync-apply merges them.
  for (const [key, value] of Object.entries(entry)) {
    if (ENTRY_SKIP_KEYS.has(key) || FIELDS_WIRE_ONLY_KEYS.has(key) || isCiphertext(value)) continue;
    patient[key] = value;
  }
  if (entry.eventualidades && !isCiphertext(entry.eventualidades)) patient.eventualidades = entry.eventualidades;
  if (isCiphertext(entry.monitoreo)) {
    logMonitoreoOp('apply-DROPPED', { path: `entries/${patientId}/monitoreo`, value: entry.monitoreo });
  } else if (entry.monitoreo) patient.monitoreo = entry.monitoreo;
  return patient;
}

/** What the merge must know about the room copy itself, next to the opened values. */
function carryRoomMeta(out, entry) {
  // Raw census blob: sealed-fields.mjs keeps what this device cannot open and spots lost values.
  if (entry.fields) out.roomFields = entry.fields;
  // The room's op clock per doc: pull-apply compares it with the local edit clock (`editedAt`).
  if (entry.roomClocks) out.roomClocks = entry.roomClocks;
}

/**
 * @param {Record<string, unknown>} entry
 * @param {Record<string, unknown>} labSidecarsForPatient
 */
export function cloudEntryToLanEntry(entry, labSidecarsForPatient) {
  if (!entry?.id) return null;
  const out = {
    patient: buildPatientFromCloudEntry(entry),
    labHistory: assembleLabHistoryFromSidecars(labSidecarsForPatient),
  };
  // Only carry note/indicaciones/medReceta when the cloud entry (or op fold)
  // actually has the key — a partial ops batch that only touched e.g. `fields`
  // for this patient must not read back as "note/meds cleared" for everyone
  // else in that same pull.
  if (Object.prototype.hasOwnProperty.call(entry, 'note') && !isCiphertext(entry.note)) {
    const note = entry.note;
    out.note = note && typeof note === 'object' ? note : {};
  }
  if (Object.prototype.hasOwnProperty.call(entry, 'indicaciones') && !isCiphertext(entry.indicaciones)) {
    const indicaciones = entry.indicaciones;
    out.indicaciones = indicaciones && typeof indicaciones === 'object' ? indicaciones : {};
  }
  for (const key of ['medReceta', 'vpo', 'listadoProblemas', 'medPharmProfile']) {
    if (Object.prototype.hasOwnProperty.call(entry, key) && !isCiphertext(entry[key])) out[key] = entry[key];
  }
  carryRoomMeta(out, entry);
  return out;
}

/** Fields whose room op clock pull-apply needs (no clock inside the doc on 8.6.2). */
const ROOM_CLOCK_FIELDS = ['medReceta', 'vpo', 'listadoProblemas', 'medPharmProfile'];

/** @param {Record<string, unknown>} state */
export function cloudStateToLanEntries(state) {
  const labSidecars = state?.labSidecars && typeof state.labSidecars === 'object' ? state.labSidecars : {};
  const rows = Array.isArray(state?.entries) ? state.entries : [];
  const out = [];
  for (let i = 0; i < rows.length; i += 1) {
    const pid = String(rows[i]?.id || '').trim();
    const versions = state?.entityVersions || {};
    const roomClocks = {};
    for (const field of ROOM_CLOCK_FIELDS) {
      const at = versions[`entries/${pid}/${field}`]?.updatedAt;
      if (at) roomClocks[field] = String(at);
    }
    const row = Object.keys(roomClocks).length ? { ...rows[i], roomClocks } : rows[i];
    const lanEntry = cloudEntryToLanEntry(row, labSidecars[pid] || {});
    if (lanEntry) out.push(lanEntry);
  }
  return out;
}

/**
 * @typedef {{
 *   entries: Map<string, Record<string, unknown>>,
 *   labSidecars: Record<string, Record<string, unknown>>,
 *   todos: Record<string, unknown>,
 *   agenda: Record<string, unknown>,
 *   clinicalOps: unknown,
 *   tombstones: Record<string, unknown>,
 * }} OpFold
 */

/** @returns {OpFold} */
export function createOpFold() {
  return {
    entries: new Map(),
    labSidecars: {},
    todos: {},
    agenda: {},
    clinicalOps: undefined,
    tombstones: {},
  };
}

/** @param {OpFold} fold @param {string} pid @param {unknown} value */
function foldEntryRoot(fold, pid, value) {
  const prev = fold.entries.get(pid) || { id: pid };
  fold.entries.set(pid, { ...prev, ...(value && typeof value === 'object' ? value : {}), id: pid });
}

/** @param {OpFold} fold @param {string} pid @param {string} field @param {unknown} value */
function foldEntryField(fold, pid, field, value) {
  const prev = fold.entries.get(pid) || { id: pid };
  // Two monitoreo blobs in one pull (the phone's, then ours over it): the Worker
  // kept only the last. Carry the earlier rows so pull-apply can union them back.
  if (field === 'monitoreo' && Array.isArray(prev.monitoreo?.historial)) {
    prev.monitoreoSupersededRows = [...(prev.monitoreoSupersededRows || []), ...prev.monitoreo.historial];
  }
  // Same for Meds marks. Kept apart, so pull-apply sees what the room's last blob lacks.
  if (field === 'medAdmin' && !isCiphertext(prev.medAdmin)) {
    prev.medAdminSuperseded = mergeMedAdmin(prev.medAdminSuperseded, prev.medAdmin);
  }
  // Two neumoStudies ops in one pull: union by id, never keep only the last.
  prev[field] =
    field === 'neumoStudies' && !isCiphertext(prev[field]) && !isCiphertext(value)
      ? mergeNeumoStudies(prev[field], value)
      : value;
  fold.entries.set(pid, prev);
}

/** @param {OpFold} fold @param {string} patientId @param {string} setId @param {unknown} value */
function foldLabSidecar(fold, patientId, setId, value) {
  if (!fold.labSidecars[patientId]) fold.labSidecars[patientId] = {};
  fold.labSidecars[patientId][setId] = value;
}

/** @param {OpFold} fold @param {unknown} value */
function foldAgendaList(fold, value) {
  const list = Array.isArray(value) ? value : [];
  for (let i = 0; i < list.length; i += 1) {
    if (list[i]?.id) fold.agenda[String(list[i].id)] = list[i];
  }
}

/** @param {OpFold} fold @param {string} patientId @param {unknown} value @param {unknown} op */
function foldTombstone(fold, patientId, value, op) {
  const base = value && typeof value === 'object' ? { ...value } : {};
  const actorId = String(/** @type {{ actorId?: string }} */ (op)?.actorId || '').trim();
  if (actorId) base.actorId = actorId;
  fold.tombstones[patientId] = base;
}

/**
 * The Worker only logs a post-delete identity op when it was a real re-admit
 * (`readmit`), so any one seen here (root or /fields) re-admits. Without
 * it, one ops batch holding a delete and its undo drops the patient again.
 * @param {OpFold} fold @param {string} patientId @param {unknown} op
 */
function clearFoldTombstoneOnReAdmit(fold, patientId, op) {
  const tomb = /** @type {{ deletedAt?: string } | undefined} */ (fold.tombstones[patientId]);
  if (!tomb) return;
  const opAt = String(/** @type {{ updatedAt?: string }} */ (op)?.updatedAt || '');
  if (tomb.deletedAt && opAt.localeCompare(String(tomb.deletedAt)) < 0) return;
  delete fold.tombstones[patientId];
}

/** Newer cycle letter wins — same rule as the Worker's mergeClinicalOpsLww. */
function cycleIsNewer(stored, incoming) {
  if (!incoming?.sub_area_fraction) return false;
  if (!stored?.sub_area_fraction) return true;
  return String(incoming.cycle_set_at || '') > String(stored.cycle_set_at || '');
}

/** Newest edit stamp, never created_at (it differs per device) — same rule as teamRowVersion in lib/db/clinical-ops-merge-primitives.cjs. */
function teamVersion(row) {
  return [row?.archived_at, row?.updated_at].map((v) => String(v || '').trim()).sort().pop() || '';
}
const teamIsNewer = (stored, row) => teamVersion(row) >= teamVersion(stored);

/** @param {unknown[]} a @param {unknown[]} b @param {string[]} keys @param {boolean|((stored: any, incoming: any) => boolean)} incomingWins @param {string[]} [emptyOk] key fields that may be '' */
/** @param {string} field */
const stampIsNewer = (field) => (stored, row) => String(row?.[field] || '') >= String(stored?.[field] || '');

function mergeRows(a, b, keys, incomingWins, emptyOk = []) {
  const map = new Map();
  const add = (row, overwrite) => {
    const key = keys.map((k) => String(row?.[k] || '').trim());
    if (key.some((part, i) => !part && !emptyOk.includes(keys[i]))) return;
    const id = key.join('\0');
    const wins = typeof overwrite === 'function' ? map.has(id) && overwrite(map.get(id), row) : overwrite;
    if (wins || !map.has(id)) map.set(id, row);
  };
  for (const row of Array.isArray(a) ? a : []) add(row, true);
  for (const row of Array.isArray(b) ? b : []) add(row, incomingWins);
  return [...map.values()];
}

/**
 * clinicalOps is a whole-doc field, but an ops-mode pull carries every push
 * raw: a fresh device's empty snapshot would hide the room's teams if the
 * last op simply won. Same union as the server's room state — keep in sync
 * with cloud/sync-worker/src/clinical-ops-lww.js mergeClinicalOpsLww.
 * @param {unknown} prev @param {unknown} incoming
 */
function mergeClinicalOpsFold(prev, incoming) {
  if (!incoming || typeof incoming !== 'object') return prev ?? incoming;
  if (!prev || typeof prev !== 'object' || isCiphertext(prev) || isCiphertext(incoming)) return incoming;
  const a = /** @type {Record<string, unknown[]>} */ (prev);
  const b = /** @type {Record<string, unknown[]>} */ (incoming);
  return {
    ...a,
    ...b,
    teams: mergeRows(a.teams, b.teams, ['team_id'], teamIsNewer),
    clinical_users: mergeRows(a.clinical_users, b.clinical_users, ['user_id'], true),
    patient_team_assignment: mergeRows(a.patient_team_assignment, b.patient_team_assignment, ['patient_id', 'team_id', 'effective_at'], false, ['team_id']),
    team_membership: mergeRows(a.team_membership, b.team_membership, ['team_id', 'user_id'], cycleIsNewer),
    // Newest stamp per (team, user), as the Worker and the desktop merge: first-wins kept
    // one old leave above every later rejoin (2026-12-10).
    team_membership_removals: mergeRows(a.team_membership_removals, b.team_membership_removals, ['team_id', 'user_id'], stampIsNewer('removed_at')),
    team_membership_rejoins: mergeRows(a.team_membership_rejoins, b.team_membership_rejoins, ['team_id', 'user_id'], stampIsNewer('joined_at')),
  };
}

/** @param {OpFold} fold @param {{ path: string, value: unknown, actorId?: string }} op */
export function foldCloudOp(fold, op) {
  const path = String(op?.path || '');
  const value = op?.value;

  const entryRoot = /^entries\/([^/]+)$/.exec(path);
  if (entryRoot) {
    foldEntryRoot(fold, entryRoot[1], value);
    clearFoldTombstoneOnReAdmit(fold, entryRoot[1], op);
    return;
  }

  const entryField =
    /^entries\/([^/]+)\/(note|indicaciones|historiaClinica|eventualidades|monitoreo|medReceta|vpo|listadoProblemas|medPharmProfile|medAdmin|neumoStudies|fields)$/.exec(
      path
    );
  if (entryField) {
    if (entryField[2] === 'monitoreo') logMonitoreoOp('fold', op);
    foldEntryField(fold, entryField[1], entryField[2], value);
    if (ROOM_CLOCK_FIELDS.includes(entryField[2]) && op?.updatedAt) {
      const e = fold.entries.get(entryField[1]);
      e.roomClocks = { ...e.roomClocks, [entryField[2]]: String(op.updatedAt) };
    }
    if (entryField[2] === 'fields') clearFoldTombstoneOnReAdmit(fold, entryField[1], op);
    return;
  }

  const labSidecar = /^labSidecars\/([^/]+)\/([^/]+)$/.exec(path);
  if (labSidecar) {
    foldLabSidecar(fold, labSidecar[1], labSidecar[2], value);
    return;
  }

  const todoMatch = /^todos\/([^/]+)$/.exec(path);
  if (todoMatch) {
    fold.todos[todoMatch[1]] = value;
    return;
  }

  const agendaItem = /^agenda\/([^/]+)$/.exec(path);
  if (agendaItem) {
    fold.agenda[agendaItem[1]] = value;
    return;
  }

  if (path === 'agenda') {
    foldAgendaList(fold, value);
    return;
  }

  if (path === 'clinicalOps') {
    fold.clinicalOps = mergeClinicalOpsFold(fold.clinicalOps, value);
    return;
  }

  const tombstone = /^tombstones\/([^/]+)$/.exec(path);
  if (tombstone) {
    foldTombstone(fold, tombstone[1], value, op);
  }
}

/** @param {OpFold} fold */
export function opFoldToLanEntries(fold) {
  const out = [];
  for (const entry of fold.entries.values()) {
    const pid = String(entry.id || '').trim();
    const lanEntry = cloudEntryToLanEntry(entry, fold.labSidecars[pid] || {});
    if (lanEntry) out.push(lanEntry);
  }
  return out;
}

/** @param {unknown[]} ops */
export function opsToLanEntries(ops) {
  const fold = createOpFold();
  for (let i = 0; i < ops.length; i += 1) {
    foldCloudOp(fold, ops[i]);
  }
  return opFoldToLanEntries(fold);
}
