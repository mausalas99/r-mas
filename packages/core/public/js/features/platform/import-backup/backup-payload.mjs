/** In-memory backup snapshot and full payload persistence. */
import { readRpcSettings, writeRpcSettings } from '../../../clinical-settings.mjs';
import { storage } from '../../../storage.js';
import { getPatients, getNotes, getIndicaciones, getLabHistory, getMedRecetaByPatient, getMedPharmProfileByPatient, getListadoProblemas, getVpoByPatient, replaceAppStateFromBackupData, persistClinicalState } from '../../../app-state.mjs';
import { GUIDED_TOUR_LS_KEY } from '../../settings-help/tour-state.mjs';
import { getPlatformRuntime } from '../runtime.mjs';

const rt = getPlatformRuntime();

/**
 * Who this computer is (user, @usuario, name, rank, sala, device id) is not backup data: a backup
 * restored on a colleague's computer made it run, and join teams, as the person who exported it.
 * The Equipos admin key is a secret, not backup data: it never leaves the computer in a backup,
 * and a restore keeps this computer's own.
 * @param {Record<string, unknown>|null|undefined} settings
 * @param {boolean} identity true = only those keys, false = all the others
 */
function splitIdentitySettings(settings, identity) {
  return Object.fromEntries(
    Object.entries(settings || {}).filter(([key]) => (key === 'clientId' || key === 'equiposAdminKey' || /^clinical[A-Z]/.test(key)) === identity)
  );
}

/** Snapshot for backup export — uses in-memory app state (what is on screen), not stale localStorage. */
function buildBackupDataFromMemory() {
  var filteredPatients = getPatients().filter(function (p) {
    return p && !p.isDemo;
  });
  var notesPersist = {};
  Object.keys(getNotes() || {}).forEach(function (k) {
    if (getNotes()[k] && !String(k).startsWith('demo-')) notesPersist[k] = getNotes()[k];
  });
  var indPersist = {};
  Object.keys(getIndicaciones() || {}).forEach(function (k) {
    if (getIndicaciones()[k] && !String(k).startsWith('demo-')) indPersist[k] = getIndicaciones()[k];
  });
  var lhPersist = {};
  Object.keys(getLabHistory() || {}).forEach(function (k) {
    if (!String(k).startsWith('demo-')) lhPersist[k] = getLabHistory()[k];
  });
  var medPersist = {};
  Object.keys(getMedRecetaByPatient() || {}).forEach(function (k) {
    if (!String(k).startsWith('demo-')) medPersist[k] = getMedRecetaByPatient()[k];
  });
  var medPharmPersist = {};
  Object.keys(getMedPharmProfileByPatient() || {}).forEach(function (k) {
    if (!String(k).startsWith('demo-')) medPharmPersist[k] = getMedPharmProfileByPatient()[k];
  });
  var listPersist = {};
  Object.keys(getListadoProblemas() || {}).forEach(function (k) {
    if (getListadoProblemas()[k] && !String(k).startsWith('demo-')) listPersist[k] = getListadoProblemas()[k];
  });
  var vpoPersist = {};
  Object.keys(getVpoByPatient() || {}).forEach(function (k) {
    if (getVpoByPatient()[k] && !String(k).startsWith('demo-')) vpoPersist[k] = getVpoByPatient()[k];
  });
  var settings = rt.getSettings();
  if (!settings || typeof settings !== 'object' || !Object.keys(settings).length) {
    settings = storage.getSettings();
  }
  return {
    patients: filteredPatients,
    notes: notesPersist,
    indicaciones: indPersist,
    labHistory: lhPersist,
    medRecetaByPatient: medPersist,
    medPharmProfileByPatient: medPharmPersist,
    listadoProblemas: listPersist,
    vpoByPatient: vpoPersist,
    scheduledProcedures: storage.getScheduledProcedures(),
    settings: splitIdentitySettings(settings, false),
    medCatalog: storage.getMedCatalog(),
  };
}

function buildFullBackupPayload() {
  return {
    format: 'r-plus-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    appVersion: window.__RPC_APP_VERSION__ || null,
    theme: localStorage.getItem('theme') || 'light',
    guidedTourDoneForVersion: localStorage.getItem(GUIDED_TOUR_LS_KEY),
    data: buildBackupDataFromMemory(),
  };
}

async function persistFullBackupPayload(payload) {
  if (!payload || !payload.data) throw new Error('invalid-backup');
  replaceAppStateFromBackupData(payload.data, { fromBackup: true });
  try {
    localStorage.setItem(
      'rpc-scheduled-procedures',
      JSON.stringify(
        Array.isArray(payload.data.scheduledProcedures) ? payload.data.scheduledProcedures : []
      )
    );
  } catch (e) { console.warn('[backup-payload] failed to write rpc-scheduled-procedures', e); }
  // Old files still carry the identity, so the restore keeps this computer's own too.
  writeRpcSettings({
    ...splitIdentitySettings(payload.data.settings, false),
    ...splitIdentitySettings(readRpcSettings(), true),
  });
  if (payload.data.medCatalog && typeof payload.data.medCatalog === 'object') {
    storage.saveMedCatalog(payload.data.medCatalog);
  }
  if (payload.theme === 'dark' || payload.theme === 'light') {
    localStorage.setItem('theme', payload.theme);
  }
  if (payload.guidedTourDoneForVersion) {
    localStorage.setItem(GUIDED_TOUR_LS_KEY, payload.guidedTourDoneForVersion);
  } else {
    localStorage.removeItem(GUIDED_TOUR_LS_KEY);
  }
  var result = await persistClinicalState({ immediate: true });
  if (!result || !result.ok) {
    throw new Error((result && result.code) || 'SAVE_FAILED');
  }
  return result;
}

export { buildBackupDataFromMemory, buildFullBackupPayload, persistFullBackupPayload };
