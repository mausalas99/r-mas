/**
 * «Estado de R+»: gather what the app knows, draw the Ajustes section, and put
 * the quiet signs in the main window. R+ desktop only, loaded after boot.
 */
import { getPatients } from '../../app-state.mjs';
import { isDbMode } from '../../db-storage-bridge.mjs';
import { isCloudSyncActive } from '../cloud-sync/nube-sync-policy.mjs';
import { getCloudSyncToken } from '../cloud-sync/settings.mjs';
import { getSharedNubeOutbox } from '../cloud-sync/panel-conexion-runtime.mjs';
import { resolveCloudConexionChipStatus } from '../cloud-sync/cloud-sync-status-snapshot.mjs';
import { getLastCloudPushAt } from '../cloud-sync/cloud-sync-diagnostics.mjs';
import { openConnectionDropdown } from '../cloud-sync/panel-chrome.mjs';
import { closeSettingsDropdown, isSettingsDropdownOpen, readAutoBackupStatus, showSettingsPanel, toggleSettingsDropdown } from '../settings-help/settings-dropdown.mjs';
import { buildChecks, newestCopyAt, summarize, summaryText, signFor } from './checks.mjs';
import { drawEstado } from './view.jsx';

const PANEL = 'settings-accordion-estado';
let system = null;
/** Daily copy files from the main process (name, createdAt, size). */
let copies = [];
let rows = [];
let checkedAt = 0;

function readNube() {
  if (!isCloudSyncActive()) return { active: false };
  return {
    active: true,
    hasToken: !!getCloudSyncToken(),
    status: resolveCloudConexionChipStatus().status,
    pending: getSharedNubeOutbox()?.list?.()?.length || 0,
    lastPushAt: getLastCloudPushAt(),
  };
}

function paint() {
  const cfg = readAutoBackupStatus();
  rows = buildChecks({
    now: Date.now(),
    patientCount: getPatients().length,
    // The newest copy file itself (exists, not empty), or a manual full export.
    lastBackupAt: Math.max(newestCopyAt(copies), Number(localStorage.getItem('rpc-last-backup-at')) || 0),
    auto: cfg,
    dbMode: isDbMode(),
    nube: readNube(),
    system,
  });
  const host = document.getElementById('settings-estado-body');
  const time = new Date(checkedAt).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (host?.firstChild?.nodeType === Node.TEXT_NODE) host.textContent = '';
  if (host) drawEstado(host, { rows, checkedAt: `Documentos y base revisados a las ${time}`, onAction });
  paintSigns();
}

function paintSigns() {
  const total = summarize(rows);
  const sign = signFor(total);
  const pill = document.getElementById('btn-estado-pill');
  if (pill) {
    pill.hidden = !sign.pill;
    pill.textContent = sign.pill;
    // Narrow windows show only the short form (CSS), so the name is set apart.
    pill.dataset.short = `⚠ ${total.bad}`;
    pill.title = sign.pill;
    pill.setAttribute('aria-label', sign.pill);
  }
  const gear = document.getElementById('btn-open-settings');
  if (!gear) return;
  let dot = gear.querySelector('.estado-dot');
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'estado-dot';
    dot.setAttribute('role', 'img');
    dot.setAttribute('aria-label', 'Hay algo por revisar en R+');
    gear.appendChild(dot);
  }
  dot.hidden = !sign.dot;
}

async function readCopies() {
  try {
    const res = await window.electronAPI.dbDailyBackupList?.();
    return res?.ok ? res.copies : [];
  } catch {
    return [];
  }
}

/** The self-check fills 3 documents and reads the whole database: only at start and on request. */
async function recheck() {
  try {
    system = await window.electronAPI.estadoSelfCheck();
  } catch (err) {
    console.error('[estado] self-check failed:', err);
    system = null;
  }
  copies = await readCopies();
  checkedAt = Date.now();
  paint();
}

/** Same path as the Respaldos selects. Both are set first: an unfilled select would change the retention. */
function enableDailyBackup() {
  document.getElementById('auto-backup-retention').value = String(readAutoBackupStatus().retention);
  document.getElementById('auto-backup-frequency').value = 'daily';
  window.updateAutoBackupSettingsFromUi();
}

// Backup actions go through the same window handlers as the Respaldos buttons,
// so this lazy file adds no chunk to the boot bundle.
const ACTIONS = {
  backup: () => window.runAutoBackupNow(),
  'enable-auto': enableDailyBackup,
  'open-backups': () => showSettingsPanel('settings-accordion-backup-sync'),
  'open-app': () => showSettingsPanel('settings-accordion-updates'),
  'open-nube': () => {
    closeSettingsDropdown();
    openConnectionDropdown();
  },
  'export-db': () => window.exportClinicalDbBackupDb(),
  copy: () => navigator.clipboard.writeText(summaryText(rows, system?.version)),
  recheck,
};

async function onAction(id) {
  await ACTIONS[id]();
  copies = await readCopies();
  paint();
}

function openScreen() {
  if (!isSettingsDropdownOpen()) toggleSettingsDropdown();
  showSettingsPanel(PANEL);
}

export async function initEstadoRPlus() {
  if (!window.electronAPI?.estadoSelfCheck || !document.getElementById('settings-estado-body')) return;
  document.getElementById('btn-estado-pill')?.addEventListener('click', openScreen);
  document.addEventListener('click', (ev) => {
    if (ev.target.closest?.(`#btn-open-settings, [data-settings-target="${PANEL}"]`) && checkedAt) {
      void readCopies().then((list) => {
        copies = list;
        paint();
      });
    }
  });
  // An empty section stays out of the Ajustes menu: put text in it right away.
  document.getElementById('settings-estado-body').textContent = 'Revisando R+…';
  setInterval(() => checkedAt && paint(), 5 * 60 * 1000);
  // ponytail: fixed delay so boot and DB unlock finish first; hook the unlock event if a slow start shows a false warning.
  setTimeout(recheck, 8000);
}
