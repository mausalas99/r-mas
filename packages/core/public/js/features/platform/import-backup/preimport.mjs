/** Pre-import automatic backup UI and restore prompt; daily DB copy list and restore. */
import { flushSaveState, holdClinicalPersist, prepareSyncAfterRestore } from '../../../app-state.mjs';
import { PREIMPORT_BACKUP_KEY } from '../shared.mjs';
import { addAuditEntry } from '../audit.mjs';
import { getPlatformRuntime } from '../runtime.mjs';
import { persistFullBackupPayload } from './backup-payload.mjs';
import { openConfirm } from '../../workbench/confirm.mjs';
import { openKvDb, idbGet, idbPut } from '../../../idb-kv.mjs';

const rt = getPlatformRuntime();

// Full-census snapshot, same size class as the undo stack — shares its
// IndexedDB database (localStorage's ~5-10MB quota is shared with cloud
// sync and the audit log, and this payload alone can be many MB).
const IDB_DB_NAME = 'rplus-undo';
const IDB_STORE = 'stack';
const IDB_KEY = 'preimport';
let _legacyPreimportMigrated = false;

// One-time move of a leftover backup from the old localStorage key — this is
// itself the thing that was filling up storage, so clearing it is the fix.
async function migrateLegacyPreimportBackupOnce(db) {
  if (_legacyPreimportMigrated) return;
  _legacyPreimportMigrated = true;
  var raw = null;
  try {
    raw = localStorage.getItem(PREIMPORT_BACKUP_KEY);
  } catch (_e) { void _e; }
  if (!raw) return;
  try {
    localStorage.removeItem(PREIMPORT_BACKUP_KEY);
  } catch (_e) { void _e; }
  try {
    var payload = JSON.parse(raw);
    if (payload) await idbPut(db, IDB_STORE, IDB_KEY, payload);
  } catch (_e) { void _e; }
}

async function readPreimportBackup() {
  try {
    var db = await openKvDb(IDB_DB_NAME, IDB_STORE);
    await migrateLegacyPreimportBackupOnce(db);
    return (await idbGet(db, IDB_STORE, IDB_KEY)) || null;
  } catch {
    return null;
  }
}

export async function writePreimportBackup(payload) {
  try {
    var db = await openKvDb(IDB_DB_NAME, IDB_STORE);
    await idbPut(db, IDB_STORE, IDB_KEY, payload);
  } catch (e) {
    console.warn('[preimport] failed to write pre-import backup to IndexedDB', e);
  }
}

async function syncPreimportBackupUi() {
  var wrap = document.getElementById('settings-preimport-restore-wrap');
  if (!wrap) return;
  var payload = await readPreimportBackup();
  var has = !!(payload && payload.format === 'r-plus-backup' && payload.version === 1 && payload.data);
  var meta = '';
  if (has) {
    var n = (payload.data.patients || []).length;
    var when = payload.exportedAt ? String(payload.exportedAt).slice(0, 19).replace('T', ' ') : '';
    meta = (when ? when + ' · ' : '') + n + ' paciente(s)';
  }
  wrap.style.display = has ? 'block' : 'none';
  var el = document.getElementById('settings-preimport-meta');
  if (el) el.textContent = has ? meta : '—';
  await syncDailyCopiesUi();
}

function copyWhen(createdAt) {
  var d = new Date(createdAt);
  return Number.isNaN(d.getTime()) ? String(createdAt || '') : d.toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'medium' });
}

async function listDailyCopies() {
  try {
    var res = await window.electronAPI?.dbDailyBackupList?.();
    return res && res.ok && Array.isArray(res.copies) ? res.copies : [];
  } catch {
    return [];
  }
}

/** Ajustes › Respaldos: one row per daily copy inside R+, newest first. */
async function syncDailyCopiesUi() {
  var label = document.getElementById('settings-daily-copies-label');
  var stack = document.getElementById('settings-daily-copies');
  if (!label || !stack) return;
  var copies = await listDailyCopies();
  stack.replaceChildren(
    ...copies.map(function (c) {
      var card = document.createElement('div');
      card.className = 'settings-card';
      card.innerHTML =
        '<div class="settings-card__copy"><p class="settings-card__title"></p></div>' +
        '<div class="settings-card__action"><button type="button" class="wb-btn wb-btn-secondary wb-btn-sm" data-onclick="restoreDailyCopyPrompt">Restaurar…</button></div>';
      card.querySelector('.settings-card__title').textContent = copyWhen(c.createdAt);
      var btn = card.querySelector('button');
      btn.setAttribute('data-onclick-args', JSON.stringify([c.name]));
      btn.setAttribute('aria-label', 'Restaurar la copia del ' + copyWhen(c.createdAt));
      return card;
    })
  );
  label.style.display = stack.style.display = copies.length ? '' : 'none';
}

var DAILY_RESTORE_ERRORS = {
  DB_LOCKED: 'R+ está bloqueado. Desbloquea e intenta de nuevo.',
  DB_BACKUP_NOT_FOUND: 'Esa copia ya no existe.',
  DB_BACKUP_BUSY: 'R+ está guardando. Intenta de nuevo en unos segundos.',
  DB_BACKUP_UNREADABLE: 'Esa copia tiene otra contraseña. No se puede abrir.',
  DB_BACKUP_DAMAGED: 'Esa copia está dañada. Elige otra.',
  DB_BACKUP_NEWER_SCHEMA: 'Esa copia es de una versión más nueva de R+. Actualiza R+ primero.',
  DB_BACKUP_RESTORE_FAILED: 'No se pudo abrir esa copia. Tus datos de antes siguen aquí.',
};

/** @param {string} name a daily copy file name from the list */
async function restoreDailyCopyPrompt(name) {
  var copy = (await listDailyCopies()).find(function (c) {
    return c.name === name;
  });
  if (!copy) {
    rt.showToast(DAILY_RESTORE_ERRORS.DB_BACKUP_NOT_FOUND, 'error');
    syncDailyCopiesUi();
    return;
  }
  var result = await openConfirm({
    weight: 'destructive',
    title: '¿Restaurar la copia del ' + copyWhen(copy.createdAt) + '?',
    message: 'Todo lo que cambió después se pierde en esta computadora. La aplicación se recargará.',
    confirmLabel: 'Restaurar',
  });
  if (result !== 'confirm') return;
  await flushSaveState();
  holdClinicalPersist(true);
  var res;
  try {
    res = await window.electronAPI.dbDailyBackupRestore(name);
  } catch (e) {
    res = { ok: false, error: String((e && e.message) || e) };
  }
  if (!res || res.ok === false) {
    holdClinicalPersist(false);
    rt.showToast(DAILY_RESTORE_ERRORS[res && res.code] || 'No se pudo restaurar la copia.', 'error');
    syncDailyCopiesUi();
    return;
  }
  prepareSyncAfterRestore();
  addAuditEntry('daily-copy-restore', 'ok', 0, copy.createdAt);
  location.reload();
}

async function restorePreimportBackupPrompt() {
  var payload = await readPreimportBackup();
  if (!payload) {
    rt.showToast(
      'No hay copia automática previa a una importación. Revisa Descargas por archivos R-plus-respaldo-.',
      'error'
    );
    syncPreimportBackupUi();
    return;
  }
  if (payload.format !== 'r-plus-backup' || payload.version !== 1 || !payload.data) {
    rt.showToast('Formato de respaldo no válido.', 'error');
    return;
  }
  var n = (payload.data.patients || []).length;
  var result = await openConfirm({
    weight: 'destructive',
    title:
      '¿Restaurar la copia guardada automáticamente antes de la última importación completa? (' +
      n +
      ' pacientes). La aplicación se recargará.',
    confirmLabel: 'Restaurar',
  });
  if (result !== 'confirm') {
    return;
  }
  if (typeof pushUndoSnapshot === 'function') rt.pushUndoSnapshot('Antes de restaurar copia pre-importación');
  persistFullBackupPayload(payload)
    .then(function () {
      prepareSyncAfterRestore();
      addAuditEntry('preimport-restore', 'ok', n, payload.exportedAt || '');
      location.reload();
    })
    .catch(function () {
      rt.showToast('No se pudo restaurar la copia automática.', 'error');
    });
}

export { syncPreimportBackupUi, restorePreimportBackupPrompt, restoreDailyCopyPrompt };
