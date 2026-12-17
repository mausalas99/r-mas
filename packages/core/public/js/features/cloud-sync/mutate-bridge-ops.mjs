/**
 * Cloud sync LWW op builders — maps patient/bundle shapes to worker ops.
 */
import { CLOCKLESS_FLOOR_CLOCK, medAdminOpClock, medAdminToWire } from './cloud-sync-clock.mjs';
import {
  stampArtifactEditClocks,
  EDIT_CLOCK_FIELDS,
  getMedRecetaByPatient,
  getMedPharmProfileByPatient,
  getVpoByPatient,
  getListadoProblemas,
} from '../../app-state.mjs';
import { slimLabSetForCloud, CLOUD_DOC_MAX_BYTES, utf8JsonBytes } from './cloud-op-slim.mjs';
import { labSetTimestamp, monitoreoUpdatedAt } from '../../patient-merge.mjs';
import {
  shouldSkipCloudMedRecetaPush,
  isCloudEntryClearPending,
  markCloudDocOversize,
  FP_FIELDS,
} from './cloud-med-receta-index.mjs';
import { resolveSealedOp } from './sealed-fields.mjs';
import { hasNeumoStudies, neumoStudiesUpdatedAt } from './neumo-studies-sync.mjs';

/** @typedef {{ path: string, value: unknown, updatedAt: string, actorId: string }} CloudSyncOp */

/** Packed into dedicated LWW paths — must not ride along on `fields` with a fresh batch clock. */
export const FIELD_SKIP = new Set(['historiaClinica', 'id', 'monitoreo', 'eventualidades', 'medReceta', 'neumoStudies', 'medAdmin', 'medAdminSync']);

export { CLOCKLESS_FLOOR_CLOCK };

/** @param {unknown} note @param {string} fallback */
function noteOpUpdatedAt(note, fallback) {
  if (!note || typeof note !== 'object') return fallback;
  /** @type {{ updatedAt?: unknown, savedAt?: unknown }} */
  const row = note;
  const at = String(row.updatedAt || row.savedAt || '').trim();
  return at || fallback;
}

/** @param {unknown} patient */
function fieldsOpUpdatedAt(patient) {
  return String(patient?.lanUpdatedAt || '').trim();
}

/** @param {unknown} monitoreo */
function monitoreoOpUpdatedAt(monitoreo) {
  return String(monitoreoUpdatedAt(monitoreo) || '').trim();
}

/** @param {unknown} ev @param {string} fallback */
function eventualidadesOpUpdatedAt(ev, fallback) {
  if (!ev || typeof ev !== 'object') return fallback;
  /** @type {{ updatedAt?: unknown }} */
  const row = ev;
  const at = String(row.updatedAt || '').trim();
  return at || fallback;
}

/** @param {unknown} set @param {number} index */
export function labSetId(set, index) {
  const row = set && typeof set === 'object' ? set : {};
  return String(row.id || row.fecha || `idx-${index}`).trim();
}

/** @param {Record<string, unknown>} patient */
export function pickCensusFields(patient) {
  const out = {};
  for (const [key, value] of Object.entries(patient || {})) {
    if (FIELD_SKIP.has(key) || value === undefined) continue;
    out[key] = value;
  }
  return out;
}

/**
 * @param {{ path: string, value: unknown, updatedAt: string, actorId: string }} fields
 * @returns {CloudSyncOp}
 */
export function cloudOp(fields) {
  return {
    path: fields.path,
    value: fields.value,
    updatedAt: fields.updatedAt,
    actorId: fields.actorId,
  };
}

/** @param {CloudSyncOp[]} ops @param {string} patientId @param {object} patient @param {string} actorId */
export function pushCensusFieldsOp(ops, patientId, patient, actorId) {
  const fieldsAt = fieldsOpUpdatedAt(patient);
  const fields = pickCensusFields(patient);
  // Only emit when the census clock is set — never stamp fields with the batch "now"
  // (that let unrelated lab/note pushes overwrite cuarto/cama on the server).
  if (!fieldsAt || !Object.keys(fields).length) return;
  ops.push(
    resolveSealedOp(
      cloudOp({
        path: `entries/${patientId}/fields`,
        value: fields,
        actorId,
        updatedAt: fieldsAt,
      })
    )
  );
}

/** Monitoreo + eventualidades + Meds marks only (no HC) — fits debounced Nube bundle without note/lab quota blow-up. */
export function pushCloudLiveClinicalOps(ops, patientId, patient, actorId) {
  // No content clock → use the patient clock, else the fixed floor — never the batch "now":
  // a fresh "now" on every bundle defeats the echo guard, so each save re-sent every
  // patient's block (429 flood), and an empty template stamped "now" beat a teammate's
  // real edit on the server.
  const stableAt = fieldsOpUpdatedAt(patient) || CLOCKLESS_FLOOR_CLOCK;
  if (patient.monitoreo) {
    // Still pushed (never dropped) when a vitals row has no resolvable content clock.
    const monAt = monitoreoOpUpdatedAt(patient.monitoreo) || stableAt;
    ops.push(
      cloudOp({
        path: `entries/${patientId}/monitoreo`,
        value: patient.monitoreo,
        actorId,
        updatedAt: monAt,
      })
    );
  }
  if (patient.eventualidades) {
    ops.push(
      cloudOp({
        path: `entries/${patientId}/eventualidades`,
        value: patient.eventualidades,
        actorId,
        updatedAt: eventualidadesOpUpdatedAt(patient.eventualidades, stableAt),
      })
    );
  }
  // R+ Neumo studies (core never has them). Full union; clock = newest study, never "now".
  if (hasNeumoStudies(patient.neumoStudies)) {
    ops.push(
      cloudOp({
        path: `entries/${patientId}/neumoStudies`,
        value: patient.neumoStudies,
        actorId,
        updatedAt: neumoStudiesUpdatedAt(patient.neumoStudies),
      })
    );
  }
  // Meds grid marks, full merged blob. No sidecar = nothing marked since the sync shipped.
  const medAdmin = patient.medAdminSync ? medAdminToWire(patient) : null;
  if (medAdmin) {
    ops.push(
      cloudOp({
        path: `entries/${patientId}/medAdmin`,
        value: medAdmin,
        actorId,
        updatedAt: medAdminOpClock(patient.medAdminSync),
      })
    );
  }
}

/** @param {string} patientId @param {unknown[]} labs @param {{ actorId: string, updatedAt: string }} meta */
export function buildLabSidecarOpsForPatient(patientId, labs, meta) {
  const ops = [];
  pushLabSidecarOps(ops, patientId, labs, meta.actorId, meta.updatedAt);
  return ops;
}

/** @param {CloudSyncOp[]} ops @param {string} patientId @param {unknown[]} labs @param {string} actorId @param {string} batchAt */
function pushLabSidecarOps(ops, patientId, labs, actorId, batchAt) {
  for (let i = 0; i < labs.length; i += 1) {
    const setId = labSetId(labs[i], i);
    if (!setId) continue;
    const labAt = String(labSetTimestamp(labs[i]) || '').trim() || batchAt;
    // Text stays (PDF already discarded after parse). Slim strips any stray binary keys.
    ops.push(
      cloudOp({
        path: `labSidecars/${patientId}/${setId}`,
        value: slimLabSetForCloud(labs[i]),
        actorId,
        updatedAt: labAt,
      })
    );
  }
}

/**
 * Slim census seed — fields (+ clinicalOps separately). Skips labs/notes to fit quotas.
 * @param {object} entry
 * @param {{ actorId: string, updatedAt: string }} meta
 * @returns {CloudSyncOp[]}
 */
export function mapPatientEntryToCensusSeedOps(entry, meta) {
  if (!entry?.patient?.id) return [];
  const patientId = String(entry.patient.id).trim();
  if (!patientId || patientId.indexOf('demo-') === 0) return [];
  const ops = [];
  pushCensusFieldsOp(ops, patientId, entry.patient, meta.actorId);
  return ops;
}

/**
 * ponytail: oldest Anteriores copies leave the Nube payload first; this device keeps all 30.
 * The pull side unions them, so a trimmed copy never erases a teammate device's list.
 * @param {Record<string, any>} doc
 */
function trimAnterioresForCloud(doc) {
  if (!Array.isArray(doc.anteriores) || utf8JsonBytes(doc) <= CLOUD_DOC_MAX_BYTES) return doc;
  const list = doc.anteriores.slice();
  while (list.length && utf8JsonBytes({ ...doc, anteriores: list }) > CLOUD_DOC_MAX_BYTES) list.pop();
  return { ...doc, anteriores: list };
}

/**
 * medReceta, VPO, listado de problemas, perfil farmacológico: the op clock is the doc's
 * `editedAt` (a person's edit on this device). A doc with none (never edited since the
 * update, or restored from an older version) goes out at the floor clock: it fills an
 * empty room slot but loses to any room copy. The push never writes `editedAt`.
 * They go out only when their content changed since the last send/pull (see
 * cloud-med-receta-index). note / indicaciones carry their own `updatedAt`, stamped on save.
 * @param {CloudSyncOp[]} ops @param {string} patientId @param {object} entry @param {string} actorId @param {string} batchAt
 */
function pushClocklessEntryOps(ops, patientId, entry, actorId, batchAt) {
  // Stamp `editedAt` on a doc edited since the last persist, before it is read here.
  stampArtifactEditClocks(patientId);
  for (const field of FP_FIELDS) {
    let value = editClockedValue(entry?.[field], field, patientId);
    if (!value) {
      // Deleted here on purpose → send the clear, clocked now like any edit.
      if (isCloudEntryClearPending(patientId, field)) {
        ops.push(cloudOp({ path: `entries/${patientId}/${field}`, value: null, actorId, updatedAt: batchAt }));
      }
      continue;
    }
    // The perfil paste draft is this device's unsent textarea, not shared data.
    if (field === 'medPharmProfile' && value.draftPaste !== undefined) {
      value = { ...value };
      delete value.draftPaste;
    }
    if (field === 'note' || field === 'indicaciones') {
      // Real edit clock only: an unstamped doc (never edited since 8.4.4) stays local, so a
      // "now" stamp can never beat a teammate's edit. Over the doc cap (room storage): keep it here,
      // never truncate; the status line says why.
      value = trimAnterioresForCloud(value);
      const tooBig = utf8JsonBytes(value) > CLOUD_DOC_MAX_BYTES;
      markCloudDocOversize(`entries/${patientId}/${field}`, tooBig);
      if (!value.updatedAt || tooBig) continue;
    }
    if (shouldSkipCloudMedRecetaPush(patientId, value, undefined, field)) continue;
    ops.push(
      cloudOp({
        path: `entries/${patientId}/${field}`,
        value,
        actorId,
        updatedAt: EDIT_CLOCK_FIELDS.includes(field) ? value.editedAt || CLOCKLESS_FLOOR_CLOCK : noteOpUpdatedAt(value, batchAt),
      })
    );
  }
}

/**
 * The bundle entry may hold a copy made before the stamp: carry the live doc's `editedAt`.
 * @param {unknown} value @param {string} field @param {string} patientId
 */
function editClockedValue(value, field, patientId) {
  if (!value || typeof value !== 'object' || !EDIT_CLOCK_FIELDS.includes(field)) return value;
  const live = EDIT_CLOCK_LIVE[field]?.()?.[patientId];
  const at = live && typeof live === 'object' ? live.editedAt : undefined;
  return at && at !== value.editedAt ? { ...value, editedAt: at } : value;
}

const EDIT_CLOCK_LIVE = {
  medReceta: getMedRecetaByPatient,
  medPharmProfile: getMedPharmProfileByPatient,
  vpo: getVpoByPatient,
  listadoProblemas: getListadoProblemas,
};

/**
 * Debounced Nube bundle: census fields + estado actual / eventualidades / medReceta,
 * VPO, listado, perfil farmacológico, nota, indicaciones (not labs/HC).
 * @param {object} entry
 * @param {{ actorId: string, updatedAt: string }} meta
 * @returns {CloudSyncOp[]}
 */
export function mapPatientEntryToCloudBundleOps(entry, meta) {
  if (!entry?.patient?.id) return [];
  const patientId = String(entry.patient.id).trim();
  if (!patientId || patientId.indexOf('demo-') === 0) return [];
  const ops = [];
  pushCensusFieldsOp(ops, patientId, entry.patient, meta.actorId);
  pushCloudLiveClinicalOps(ops, patientId, entry.patient, meta.actorId);
  pushClocklessEntryOps(ops, patientId, entry, meta.actorId, meta.updatedAt);
  return ops;
}

/** @param {object} bundle */
function registroByPatientIdFromBundle(bundle) {
  const out = {};
  const entries = Array.isArray(bundle?.entries) ? bundle.entries : [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const pid = String(entry?.patient?.id || '').trim();
    const reg = String(entry?.patient?.registro || '').trim();
    if (pid && reg) out[pid] = reg;
  }
  return out;
}

/** @param {object} bundle @param {{ actorId: string, updatedAt: string }} meta */
function mapBundleTodosToOps(bundle, meta) {
  const ops = [];
  const regByPid = registroByPatientIdFromBundle(bundle);
  const todos = bundle.todos && typeof bundle.todos === 'object' ? bundle.todos : {};
  for (const pid of Object.keys(todos)) {
    const list = Array.isArray(todos[pid]) ? todos[pid] : [];
    for (let j = 0; j < list.length; j += 1) {
      const todo = list[j];
      if (!todo?.id) continue;
      const patientId = String(pid || todo.patientId || '').trim();
      const registro = String(todo.registro || regByPid[patientId] || '').trim();
      const row = { ...todo, patientId };
      if (registro) row.registro = registro;
      const todoAt = String(row.updatedAt || meta.updatedAt).trim() || meta.updatedAt;
      ops.push(
        cloudOp({
          path: `todos/${todo.id}`,
          value: row,
          actorId: meta.actorId,
          updatedAt: todoAt,
        })
      );
    }
  }
  return ops;
}

/** @param {object} bundle @param {{ actorId: string, updatedAt: string }} meta */
function mapBundleAgendaToOps(bundle, meta) {
  const ops = [];
  const agenda = Array.isArray(bundle.agenda) ? bundle.agenda : [];
  for (let k = 0; k < agenda.length; k += 1) {
    const item = agenda[k];
    if (!item?.id) continue;
    ops.push(cloudOp({ path: `agenda/${item.id}`, value: item, ...meta }));
  }
  return ops;
}

/**
 * @param {object} bundle — livesync:bundle envelope
 * @param {{ actorId: string, updatedAt: string }} meta
 * @returns {CloudSyncOp[]}
 */
export function mapBundleEnvelopeToOps(bundle, meta) {
  if (!bundle) return [];
  const ops = [];
  const entries = Array.isArray(bundle.entries) ? bundle.entries : [];
  for (let i = 0; i < entries.length; i += 1) {
    ops.push(...mapPatientEntryToCloudBundleOps(entries[i], meta));
  }
  ops.push(...mapBundleTodosToOps(bundle, meta));
  ops.push(...mapBundleAgendaToOps(bundle, meta));
  // clinicalOps lives in sala-scoped rooms via syncClinicalOpsForSala — never stamp it
  // with census bundle "now" (LWW whole-doc replace could wipe team assignments).
  return ops;
}

/** @param {CloudSyncOp[]} ops */
export function countPatientEntryOps(ops) {
  let count = 0;
  for (let i = 0; i < ops.length; i += 1) {
    if (String(ops[i]?.path || '').startsWith('entries/')) count += 1;
  }
  return count;
}

/**
 * Sidecar op — upserts sala_interno_access in Worker D1 (not LWW room state).
 * @param {{ sala?: string, access_token?: string, is_active?: number, rotated_at?: string|null, rotated_by?: string|null }} row
 */
export function buildInternoAccessUpsertOp(row) {
  const sala = String(row?.sala || '').trim();
  return {
    type: 'internoAccessUpsert',
    sala,
    accessToken: String(row?.access_token || ''),
    isActive: Number(row?.is_active) === 1,
    rotatedAt: row?.rotated_at ? String(row.rotated_at) : null,
    rotatedBy: row?.rotated_by ? String(row.rotated_by) : null,
  };
}

/**
 * Stable mutation id per sala + rotation clock (retry-safe).
 * @param {{ sala?: string, access_token?: string, is_active?: number, rotated_at?: string|null, rotated_by?: string|null }} row
 */
export function internoAccessMutationId(row) {
  const sala = String(row?.sala || '').trim();
  const rotatedAt = String(row?.rotated_at || '').trim();
  const active = Number(row?.is_active) === 1 ? '1' : '0';
  return `internoAccess/${sala}/${rotatedAt || 'na'}/${active}`;
}

/** @param {CloudSyncOp[]} ops */
export function hasNonEntryCloudOps(ops) {
  for (let i = 0; i < ops.length; i += 1) {
    const path = String(ops[i]?.path || '');
    if (!path.startsWith('entries/')) return true;
  }
  return false;
}
