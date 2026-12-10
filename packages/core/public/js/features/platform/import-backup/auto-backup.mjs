/** Scheduled auto-backup settings, scheduler, and settings UI. */
import { persistClinicalState } from '../../../app-state.mjs';
import { AUTO_BACKUP_INDEX_KEY, AUTO_BACKUP_MAX, AUTO_BACKUP_SETTINGS_KEY } from '../shared.mjs';
import { addAuditEntry } from '../audit.mjs';
import { getPlatformRuntime } from '../runtime.mjs';
import { syncPreimportBackupUi } from './preimport.mjs';

const rt = getPlatformRuntime();
var autoBackupSchedulerId = null;

function defaultAutoBackupSettings() {
  return { frequency: 'off', retention: 7, lastRunAt: 0 };
}

function getAutoBackupSettings() {
  try {
    var saved = JSON.parse(localStorage.getItem(AUTO_BACKUP_SETTINGS_KEY) || '{}');
    var frequency = saved.frequency === 'daily' || saved.frequency === 'weekly' ? saved.frequency : 'off';
    var retention = parseInt(saved.retention, 10);
    if (retention !== 3 && retention !== 7 && retention !== 14) retention = 7;
    var lastRunAt = parseInt(saved.lastRunAt, 10);
    return { frequency: frequency, retention: retention, lastRunAt: Number.isFinite(lastRunAt) ? lastRunAt : 0 };
  } catch {
    return defaultAutoBackupSettings();
  }
}

function saveAutoBackupSettings(cfg) {
  localStorage.setItem(AUTO_BACKUP_SETTINGS_KEY, JSON.stringify(cfg));
}

// Index of the old daily JSON files. Nothing here writes it since 2026-12-08; kept only
// because packages/hf has its own platform/index.mjs that still imports these two.
function getAutoBackupIndex() {
  try {
    var list = JSON.parse(localStorage.getItem(AUTO_BACKUP_INDEX_KEY) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveAutoBackupIndex(list) {
  localStorage.setItem(AUTO_BACKUP_INDEX_KEY, JSON.stringify(list.slice(0, AUTO_BACKUP_MAX)));
}

function syncAutoBackupUi() {
  var cfg = getAutoBackupSettings();
  var freqEl = document.getElementById('auto-backup-frequency');
  var retEl = document.getElementById('auto-backup-retention');
  if (freqEl) freqEl.value = cfg.frequency;
  if (retEl) retEl.value = String(cfg.retention);
}

function updateAutoBackupSettingsFromUi() {
  var cfg = getAutoBackupSettings();
  var freqEl = document.getElementById('auto-backup-frequency');
  var retEl = document.getElementById('auto-backup-retention');
  cfg.frequency = freqEl ? freqEl.value : cfg.frequency;
  cfg.retention = retEl ? parseInt(retEl.value, 10) : cfg.retention;
  if (cfg.retention !== 3 && cfg.retention !== 7 && cfg.retention !== 14) cfg.retention = 7;
  saveAutoBackupSettings(cfg);
  addAuditEntry('auto-backup-config', 'ok', cfg.retention, cfg.frequency);
  maybeRunScheduledAutoBackup();
}

function shouldRunScheduledBackup(cfg) {
  if (!cfg || cfg.frequency === 'off') return false;
  var now = Date.now();
  var delta = cfg.frequency === 'weekly' ? 7 * 24 * 3600000 : 24 * 3600000;
  return !cfg.lastRunAt || (now - cfg.lastRunAt) >= delta;
}

function maybeRunScheduledAutoBackup() {
  var cfg = getAutoBackupSettings();
  if (!shouldRunScheduledBackup(cfg)) return;
  runAutoBackupNow(true);
}

function restartAutoBackupScheduler() {
  if (autoBackupSchedulerId) clearInterval(autoBackupSchedulerId);
  autoBackupSchedulerId = setInterval(function() {
    maybeRunScheduledAutoBackup();
  }, 30 * 60 * 1000);
}

/**
 * Copy of the clinical DB inside R+ (main process, same encryption, rotated by «Retención»).
 * @returns {Promise<boolean | null>} null when this R+ has no database (no copy to make)
 */
async function saveDailyDbCopy(keep) {
  var api = window.electronAPI;
  if (!api || typeof api.dbDailyBackupCreate !== 'function') return null;
  var res = null;
  try {
    res = await api.dbDailyBackupCreate({ keep: keep });
  } catch {
    res = null;
  }
  if (res && res.ok !== false) return true;
  addAuditEntry('backup-auto-db', 'error', 0, (res && res.code) || 'no-response');
  return false;
}

/** The copy inside R+ is the only auto-respaldo: no plain JSON goes to Descargas (2026-12-08). */
async function runAutoBackupNow(isScheduled) {
  await persistClinicalState({ immediate: true });
  var cfg = getAutoBackupSettings();
  var copied = await saveDailyDbCopy(cfg.retention);
  if (!copied) {
    rt.showToast(copied === null ? 'Aquí no hay base de datos que copiar.' : 'No se pudo guardar la copia dentro de R+.', 'error');
    return;
  }
  cfg.lastRunAt = Date.now();
  saveAutoBackupSettings(cfg);
  addAuditEntry('backup-auto', 'ok', 0, isScheduled ? 'scheduled' : 'manual');
  rt.showToast('Auto-respaldo generado', 'success');
  void syncPreimportBackupUi();
}

export {
  defaultAutoBackupSettings,
  getAutoBackupSettings,
  saveAutoBackupSettings,
  getAutoBackupIndex,
  saveAutoBackupIndex,
  syncAutoBackupUi,
  updateAutoBackupSettingsFromUi,
  shouldRunScheduledBackup,
  maybeRunScheduledAutoBackup,
  restartAutoBackupScheduler,
  runAutoBackupNow,
};
