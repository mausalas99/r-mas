import { readRpcSettings } from './clinical-settings.mjs';
import { storage, ensureStorageHydrated } from './storage.js';
import { warnIfLocalStorageNearFull } from './storage-quota.mjs';
import { isWebClinicalClient } from './db-storage-bridge.mjs';
import { isSessionScopedWebClient } from './session-clinical-wipe.mjs';
import { applyMedCatalogOverlay } from './med-receta-core.mjs';
import { applySomePharmCatalogOverlay } from './med-pharm-some-catalog.mjs';
import { repairLabHistoryMapInPlace } from './lab-history-repair.mjs';
import { migratePatientMonitoreo } from './features/estado-actual-data.mjs';
import { migratePatientsClinicalSala } from './clinico-access.mjs';
import { hasElevatedTeamPrivileges } from './clinical-privileges.mjs';
import { clinicalSessionContext } from './clinical-session-context.mjs';
import { maybeStripAutoLabInterpretationsOnce } from './features/eventualidades-strip-auto-labs.mjs';
import { canonicalStringify } from '../../lib/db/canonical-json.mjs';
import { cloudSyncNowIso } from './features/cloud-sync/cloud-sync-clock.mjs';
import { setCloudSyncRevision } from './features/cloud-sync/settings.mjs';
import {
  persistClinicalState,
  flushPersistClinicalState,
  scheduleIdleClinicalPersist,
} from './clinical-repo-persist.mjs';

/** Module-private clinical domains; use getX()/setX() live refs. */
let patients = [];
let notes = {};
let indicaciones = {};
let labHistory = {};
let medRecetaByPatient = {};
let medPharmProfileByPatient = {};
let listadoProblemas = {};
let vpoByPatient = {};
let medNotaSelectionByPatient = {};

let _beforeSave = null;
let _afterSave = null;
let _onSaveResult = null;
let _persistPatientsResolver = null;

/**
 * Durante el tour pitch la lista en memoria son solo demos; al persistir se usa el respaldo real.
 * @param {(() => unknown[] | undefined) | null} fn
 */
export function setPersistPatientsResolver(fn) {
  _persistPatientsResolver = typeof fn === 'function' ? fn : null;
}

function patientsForPersistence() {
  if (_persistPatientsResolver) {
    const overridden = _persistPatientsResolver();
    if (Array.isArray(overridden) && overridden.length) return overridden;
    const filtered = patients.filter(function (p) {
      return p && p.id !== 'demo-pitch' && p.id !== 'demo-pitch-2' && !p.isDemo;
    });
    if (filtered.length) return filtered;
    const stored = storage.getPatients();
    if (Array.isArray(stored) && stored.length) return stored;
    return [];
  }
  return patients;
}

let _setPatientsWarned = false;
export function setPatients(next) {
  if (!_setPatientsWarned) {
    _setPatientsWarned = true;
    console.warn('[reckoning] setPatients mutates the in-memory census; prefer clinical-repo commands');
  }
  patients = Array.isArray(next) ? next : [];
}

/**
 * Live census array (temporary compat): in-place mutations (p.field=, push) keep working.
 * Read-model getters in clinical-read-model.mjs stay defensive copies.
 * @returns {Array}
 */
export function getPatients() {
  return patients;
}

/** Patients eligible for cloud sync — excludes local-only demo patients (p.isDemo). */
export function getSyncablePatients() {
  return patients.filter(function (p) {
    return p && !p.isDemo;
  });
}

/** Live clinical map (temporary compat): in-place key mutations keep working. */
export function getNotes() {
  return notes;
}

export function getIndicaciones() {
  return indicaciones;
}

export function getLabHistory() {
  return labHistory;
}

export function getMedRecetaByPatient() {
  return medRecetaByPatient;
}

export function getMedPharmProfileByPatient() {
  return medPharmProfileByPatient;
}

export function getListadoProblemas() {
  return listadoProblemas;
}

export function getVpoByPatient() {
  return vpoByPatient;
}

export function getMedNotaSelectionByPatient() {
  return medNotaSelectionByPatient;
}

/** Safari/iPad: drop ward census from memory (PHI is session-only until LAN sync). */
export function clearWebSessionClinicalMemory() {
  if (!isWebClinicalClient()) return;
  setPatients([]);
  setNotes({});
  setIndicaciones({});
  setLabHistory({});
  setMedRecetaByPatient({});
  setMedPharmProfileByPatient({});
  setListadoProblemas({});
  setVpoByPatient({});
  setMedNotaSelectionByPatient({});
}

function asPlainMap(next) {
  return next && typeof next === 'object' && !Array.isArray(next) ? next : {};
}

export function setNotes(next) {
  notes = asPlainMap(next);
}

export function setIndicaciones(next) {
  indicaciones = asPlainMap(next);
}

export function setLabHistory(next) {
  labHistory = asPlainMap(next);
}

export function setMedRecetaByPatient(next) {
  medRecetaByPatient = asPlainMap(next);
}

export function setMedPharmProfileByPatient(next) {
  medPharmProfileByPatient = asPlainMap(next);
}

export function setVpoByPatient(next) {
  vpoByPatient = asPlainMap(next);
}

export function setListadoProblemas(next) {
  listadoProblemas = asPlainMap(next);
}

/**
 * Edit clock for Manejo (medReceta), perfil farmacológico, VPO and listado de problemas.
 * These docs have many write sites; all of them reach persistClinicalState or the Nube
 * push, so the stamp lives here: `editedAt` moves only when the content changed since the
 * last stamp or the last sync apply. `updatedAt` is never touched (8.6.2 clients push with
 * it). See docs/core/27-nube-edit-clock-18-1.md.
 */
export const EDIT_CLOCK_FIELDS = ['medReceta', 'medPharmProfile', 'vpo', 'listadoProblemas'];
const EDIT_CLOCK_STORES = {
  medReceta: () => medRecetaByPatient,
  medPharmProfile: () => medPharmProfileByPatient,
  vpo: () => vpoByPatient,
  listadoProblemas: () => listadoProblemas,
};
/** field + '/' + patientId -> content fingerprint last stamped or applied from sync. */
const editClockBaseline = new Map();

/** Content only: the clock and the device-local perfil paste draft are left out. */
export function artifactContentFingerprint(doc) {
  if (!doc || typeof doc !== 'object') return canonicalStringify(doc || null);
  const rest = { ...doc };
  delete rest.editedAt;
  delete rest.draftPaste;
  return canonicalStringify(rest);
}

/** Record a doc as "seen, not a local edit" (boot load, or a copy applied from the room). */
export function noteArtifactBaseline(field, patientId, doc) {
  editClockBaseline.set(field + '/' + patientId, artifactContentFingerprint(doc));
}

function resetEditClockBaseline() {
  editClockBaseline.clear();
  for (const field of EDIT_CLOCK_FIELDS) {
    const store = EDIT_CLOCK_STORES[field]();
    for (const pid of Object.keys(store || {})) noteArtifactBaseline(field, pid, store[pid]);
  }
}

/** Strictly after the previous stamp, on the skew-corrected Nube clock. */
function nextEditedAt(prev) {
  const now = Date.parse(cloudSyncNowIso());
  const p = Date.parse(String(prev || ''));
  return new Date(Number.isFinite(p) && p >= now ? p + 1 : now).toISOString();
}

/**
 * Stamp `editedAt` on every doc (or one patient's docs) whose content changed since the
 * baseline. Called before each persist snapshot and before each Nube push builds ops.
 * @param {string} [patientId]
 */
export function stampArtifactEditClocks(patientId) {
  for (const field of EDIT_CLOCK_FIELDS) {
    const store = EDIT_CLOCK_STORES[field]();
    if (!store) continue;
    const ids = patientId ? [patientId] : Object.keys(store);
    for (const pid of ids) {
      const doc = store[pid];
      if (!doc || typeof doc !== 'object') continue;
      const fp = artifactContentFingerprint(doc);
      const key = field + '/' + pid;
      if (editClockBaseline.get(key) === fp) continue;
      doc.editedAt = nextEditedAt(doc.editedAt);
      editClockBaseline.set(key, fp);
    }
  }
}

/**
 * Run a change the app makes on its own (a default doc on open, a date refresh, an import)
 * without moving `editedAt`. If the doc held no unstamped person edit before, the result
 * becomes the new baseline; otherwise the pending edit still stamps at the next persist.
 * @template T
 * @param {string} field one of EDIT_CLOCK_FIELDS
 * @param {string} patientId
 * @param {() => T} change
 * @returns {T}
 */
export function keepEditClock(field, patientId, change) {
  const store = EDIT_CLOCK_STORES[field]();
  const key = field + '/' + patientId;
  const before = store ? store[patientId] : null;
  const clean = before && typeof before === 'object'
    ? editClockBaseline.get(key) === artifactContentFingerprint(before)
    : !editClockBaseline.has(key);
  const out = change();
  const after = store ? store[patientId] : null;
  if (clean && after && typeof after === 'object') noteArtifactBaseline(field, patientId, after);
  return out;
}

/**
 * Call after restored clinical data is written: before the reload, or on the first start
 * after the swap. Used by the JSON «Restaurar…», «Restaurar esa copia…» and the encrypted
 * DB copy restore. It only sets the pull cursor to 0, so the next sync pulls the whole room
 * again and every newer room copy comes back. Restored docs keep their stored `editedAt`;
 * a doc with none is pushed at the floor clock (mutate-bridge-ops), so it loses to any room
 * copy. The pending outbox is kept: its rows carry their own edit clocks. Works offline and
 * with no room (cursor unused).
 */
export function prepareSyncAfterRestore() {
  setCloudSyncRevision(0);
}

/** Daily copy restore: memory is older than the disk until the reload, so no save may run. */
let clinicalPersistHeld = false;
/** On: every clinical save is skipped (the reload's beforeunload flush included). Off if the restore fails. */
export function holdClinicalPersist(on) {
  clinicalPersistHeld = !!on;
}
export function isClinicalPersistHeld() {
  return clinicalPersistHeld;
}

/** Test-only: forget every baseline (as on a fresh boot with empty stores). */
export function resetEditClockBaselineForTests() {
  resetEditClockBaseline();
}

export function setMedNotaSelectionByPatient(next) {
  medNotaSelectionByPatient = asPlainMap(next);
}

function clonePlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return {};
  }
}

/** Sustituye pacientes y datos clínicos en memoria (importación de respaldo, deshacer). */
/**
 * @param {Record<string, unknown>} data
 * @param {{ fromBackup?: boolean }} [opts] fromBackup: a restore, not a local edit (no `editedAt`
 *   stamp). Undo passes nothing: going back is a new local edit and must reach the room.
 */
export function replaceAppStateFromBackupData(data, opts) {
  if (!data || typeof data !== 'object') return;
  var nextPatients = Array.isArray(data.patients) ? data.patients : [];
  setPatients(
    nextPatients.filter(function (p) {
      return p && !p.isDemo;
    })
  );
  setNotes(clonePlainRecord(data.notes));
  setIndicaciones(clonePlainRecord(data.indicaciones));
  setLabHistory(clonePlainRecord(data.labHistory));
  setMedRecetaByPatient(clonePlainRecord(data.medRecetaByPatient));
  setMedPharmProfileByPatient(clonePlainRecord(data.medPharmProfileByPatient));
  setListadoProblemas(clonePlainRecord(data.listadoProblemas));
  setVpoByPatient(clonePlainRecord(data.vpoByPatient));
  setMedNotaSelectionByPatient({});
  if (opts && opts.fromBackup) resetEditClockBaseline();
}

export function setSaveStateHooks({ before, after, onSaveResult } = {}) {
  if (before !== undefined) _beforeSave = before;
  if (after !== undefined) _afterSave = after;
  if (onSaveResult !== undefined) _onSaveResult = onSaveResult;
}

/** @internal — used by clinical-repo-persist */
export function invokeBeforeSaveHook() {
  if (_beforeSave) _beforeSave();
}

/** @internal — used by clinical-repo-persist */
export function invokeAfterSaveHook() {
  if (_afterSave) _afterSave();
}

/** @internal — used by clinical-repo-persist */
export function notifySaveResultHook(result) {
  if (_onSaveResult && result) _onSaveResult(result);
}

/**
 * Snapshot of clinical domains for clinical.persistSnapshot / read-model apply.
 * Uses patientsForPersistence() so pitch-tour demos do not overwrite real census.
 * @returns {Record<string, unknown>}
 */
export function getClinicalPersistSnapshot() {
  stampArtifactEditClocks();
  return {
    patients: patientsForPersistence(),
    notes,
    indicaciones,
    labHistory,
    medRecetaByPatient,
    medPharmProfileByPatient,
    listadoProblemas,
    vpoByPatient,
  };
}

export function repairLabHistoryInMemory() {
  return repairLabHistoryMapInPlace(labHistory);
}

/**
 * Hydrate SQLCipher blobs (when unlocked) then load module exports from storage getters.
 * @returns {Promise<void>}
 */
export async function bootHydrateFromDb() {
  if (typeof document !== 'undefined') {
    // Listeners (e.g. R+ core's Ajustes › Servicio ward list) push a promise to finish before first render.
    const unlocked = { pending: [] };
    document.dispatchEvent(new CustomEvent('rpc-clinical-db-unlocked', { detail: unlocked }));
    await Promise.allSettled(unlocked.pending);
  }
  await ensureStorageHydrated();
  warnIfLocalStorageNearFull();
  initAppState();
  try {
    var repoHydrate = await import('./clinical-repo-hydrate.mjs');
    if (repoHydrate && typeof repoHydrate.hydrateClinicalRepoIntoReadModel === 'function') {
      await repoHydrate.hydrateClinicalRepoIntoReadModel();
    }
  } catch (err) {
    console.warn('[R+] Clinical read-model hydrate:', err && err.message);
  }
}

export function initAppState() {
  if (isSessionScopedWebClient()) {
    clearWebSessionClinicalMemory();
  } else {
    setPatients(storage.getPatients());
    setNotes(storage.getNotes());
    setIndicaciones(storage.getIndicaciones());
    setLabHistory(storage.getLabHistory());
    setMedRecetaByPatient(storage.getMedRecetaByPatient());
    setMedPharmProfileByPatient(storage.getMedPharmProfileByPatient());
    setListadoProblemas(storage.getListadoProblemas());
    setVpoByPatient(storage.getVpoByPatient());
  }
  resetEditClockBaseline();
  var medCatalog = storage.getMedCatalog();
  applyMedCatalogOverlay(medCatalog);
  applySomePharmCatalogOverlay(medCatalog);
  setMedNotaSelectionByPatient({});
  var monitoreoMigrated = false;
  for (var pi = 0; pi < patients.length; pi += 1) {
    if (migratePatientMonitoreo(patients[pi])) monitoreoMigrated = true;
  }
  var salaMigrated = 0;
  try {
    var rpcSettings = readRpcSettings();
    var clinicalSala = String(rpcSettings.clinicalSala || '').trim();
    // Elevated accounts (R4/Admin/program admin) can hold a full-ward pull
    // with patients missing their own `sala` — stamping them with the
    // viewer's own sala would mis-tag patients from other salas as this one.
    if (clinicalSala && !hasElevatedTeamPrivileges(clinicalSessionContext.user)) {
      salaMigrated = migratePatientsClinicalSala(patients, { sala: clinicalSala });
    }
  } catch (_e) { void _e; }
  if (repairLabHistoryInMemory() || monitoreoMigrated || salaMigrated > 0) {
    void persistClinicalState({ immediate: true, source: 'boot-migrate' });
  }
  var stripLabs = maybeStripAutoLabInterpretationsOnce(patients);
  if (stripLabs.ran && stripLabs.patientsChanged > 0) {
    void persistClinicalState({ immediate: true, source: 'boot-strip-labs' });
    try {
      import('./features/cloud-sync/mutate-bridge.mjs').then(function (m) {
        if (m && typeof m.scheduleCloudSyncPush === 'function') m.scheduleCloudSyncPush();
      });
    } catch (_e) {
      void _e;
    }
  }
}

export { persistClinicalState, flushPersistClinicalState, scheduleIdleClinicalPersist };

/**
 * @deprecated Use persistClinicalState. Forwards for tests / residual callers.
 * @param {{ immediate?: boolean, source?: string }} [opts]
 */
export function saveState(opts) {
  console.warn('[reckoning] saveState is deprecated; use persistClinicalState');
  return persistClinicalState(opts);
}

/** Persiste de inmediato cualquier guardado pendiente (p. ej. antes de cerrar la app). */
export function flushSaveState() {
  return flushPersistClinicalState();
}
