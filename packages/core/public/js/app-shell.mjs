// Ajustes › Servicio (R+ core only; HF/Neumo have their own app-shell): load the
// saved ward list after unlock, lazily, so it stays out of the boot bundle.
if (typeof document !== 'undefined') {
  document.addEventListener('rpc-clinical-db-unlocked', (e) =>
    e.detail?.pending?.push(import('./service-config-runtime.mjs').then((m) => m.loadServiceConfig()))
  );
}
import { writeRpcSettings } from './clinical-settings.mjs';
/**
 * Shell de aplicación: chrome de contexto, toast, modales, export clínico, atajos y arranque diferido.
 */
import { renderGuardiaCensusGrid, syncGuardiaCensusPanelVisibility } from './clinical-access-runtime.mjs';
import {
  registerDocumentExportRuntime,
  saveOutputDirSelection,
} from './document-export-client.mjs';
import {
  isGuardiaMode,
  syncHeaderModeSeg,
} from './features/chrome.mjs';
import { syncGuardiaModeButtonVisibility } from './features/guardia-mode-button.mjs';
import { ensureGuardiaBoardLoaded } from './lazy-feature-routes.mjs';
import {
  loadSettings,
} from './features/profile.mjs';
import {
  scheduleDeferredShellInits as scheduleDeferredShellInitsImpl,
  scheduleDeferredUiInits as scheduleDeferredUiInitsImpl,
} from './app-shell-deferred.mjs';
import { createPatientUpdateHandler } from './app-shell-patient-update.mjs';
import { publishUserSettingsChange } from './features/cloud-sync/user-settings-sync.mjs';

/** @type {typeof import('./ui-toast.mjs').showToast | null} */
let showToastImpl = null;
let showToastLoadPromise = null;

function loadShowToast() {
  if (showToastImpl) return Promise.resolve(showToastImpl);
  if (!showToastLoadPromise) {
    showToastLoadPromise = import('./ui-toast.mjs').then(function (mod) {
      showToastImpl = mod.showToast;
      return showToastImpl;
    });
  }
  return showToastLoadPromise;
}

/**
 * @param {string} msg
 * @param {'success'|'error'|'warn'|'info'|'ok'|''} [type]
 * @param {Parameters<typeof import('./ui-toast.mjs').showToast>[2]} [opts]
 */
export function showToast(msg, type, opts) {
  if (showToastImpl) {
    showToastImpl(msg, type, opts);
    return;
  }
  void loadShowToast().then(function (fn) {
    fn(msg, type, opts);
  });
}

if (typeof window !== 'undefined') {
  window.showToast = showToast;
}

const shellCtx = {
  getActiveId() { return null; },
  getActiveAppTab() { return 'nota'; },
  getActiveInner() { return 'resumen'; },
  getSettings() { return {}; },
};

export function initModalDismiss() {
  void import('./app-shell-modals.mjs').then(function (mod) {
    mod.initModalDismiss();
  });
}

function quickExportCurrentPatientLazy() {
  var args = arguments;
  void import('./clinical-quick-export.mjs').then(function (mod) {
    mod.quickExportCurrentPatient.apply(null, args);
  });
}

export function registerAppShellContext(ctx) {
  if (ctx && typeof ctx === 'object') Object.assign(shellCtx, ctx);
  void import('./features/command-palette.mjs').then(function (mod) {
    mod.setCommandPaletteContext(shellCtx);
  });
  wireShellExportRuntimes();
}

function wireShellExportRuntimes() {
  registerDocumentExportRuntime({
    showToast,
    getSettings: function () {
      return shellCtx.getSettings();
    },
    loadSettings,
  });
  void import('./clinical-quick-export.mjs').then(function (mod) {
    mod.registerClinicalQuickExportRuntime({
      getActiveId: function () {
        return shellCtx.getActiveId();
      },
      getActiveInner: function () {
        return shellCtx.getActiveInner();
      },
      getSettings: function () {
        return shellCtx.getSettings();
      },
      showToast,
    });
  });
}

function syncActivePatientContextBar() {
  /* Paciente activo solo en la barra lateral; no repetir en el header */
}

function syncMedPatientGate() {
  var empty = document.getElementById('med-empty-guided');
  var shell = document.getElementById('med-active-shell');
  if (!empty || !shell) return;
  var showEmpty = shellCtx.getActiveAppTab() === 'med' && !shellCtx.getActiveId();
  empty.style.display = showEmpty ? 'flex' : 'none';
  shell.style.display = showEmpty ? 'none' : 'flex';
}

function setMedTabAttention(on) {
  var tab = document.getElementById('apptab-med');
  if (tab) tab.classList.toggle('app-tab-attention', !!on);
}

function syncWorkContextChrome() {
  syncActivePatientContextBar();
  syncHeaderModeSeg();
  syncMedPatientGate();
  syncGuardiaModeButtonVisibility();
  syncGuardiaCensusPanelVisibility(shellCtx.getSettings());
  renderGuardiaCensusGrid(shellCtx.getSettings());
  if (isGuardiaMode()) {
    void ensureGuardiaBoardLoaded().then(function (mod) {
      mod.renderGuardiaBoard(shellCtx.getSettings());
    });
  }
  void import('./features/header-context.mjs').then(function (mod) {
    mod.syncHeaderContext(shellCtx);
  });
}

function chooseOutputDir() {
  if (!window.electronAPI || !window.electronAPI.selectOutputDir) {
    showToast('Función no disponible en este entorno', 'error');
    return;
  }
  window.electronAPI.selectOutputDir().then(function (dir) {
    if (!dir) return;
    saveOutputDirSelection(dir);
    showToast('Carpeta actualizada', 'success');
  });
}

function onDefaultServicioBlur() {
  var el = document.getElementById('settings-default-servicio');
  if (!el) return;
  var v = (el.value || '').trim().toUpperCase();
  el.value = v;
  shellCtx.getSettings().defaultServicio = v;
  writeRpcSettings(shellCtx.getSettings());
  void publishUserSettingsChange();
  var w = document.getElementById('default-servicio-warning');
  var looksAbbrev = v.length > 0 && v.length <= 3 && /^[A-Z]+$/.test(v);
  if (w) w.style.display = looksAbbrev ? 'block' : 'none';
}

function onLabPortalUrlBlur() {
  var el = document.getElementById('settings-lab-portal-url');
  if (!el) return;
  var v = (el.value || '').trim();
  if (v && !/^https?:\/\/.+/i.test(v)) {
    showToast('Escribe una dirección http(s) válida', 'error');
    return;
  }
  el.value = v;
  var settings = shellCtx.getSettings();
  if (v === (settings.labPortalUrl || '')) return;
  if (v) settings.labPortalUrl = v;
  else delete settings.labPortalUrl;
  writeRpcSettings(settings);
  if (v) showToast('Dirección del portal guardada', 'success');
}

function onMedicoTemplateBlur() {
  var keys = ['profesor', 'r4', 'r2', 'r1a', 'r1b'];
  var tpl = {};
  keys.forEach(function (k) {
    var inp = document.getElementById('settings-medico-' + k);
    tpl[k] = inp ? (inp.value || '').trim() : '';
  });
  shellCtx.getSettings().medicosPlantilla = tpl;
  writeRpcSettings(shellCtx.getSettings());
  void publishUserSettingsChange();
}

var patientHandlers = createPatientUpdateHandler(shellCtx, syncWorkContextChrome);

export function rpcPrefersReducedMotion() {
  try {
    return (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

/** @deprecated import from document-export-client.mjs */
export {
  guardMobileDocExport,
  requestDocumentJson,
  handleDocumentGenerateResponse,
} from './document-export-client.mjs';

/** @deprecated import from features/chrome.mjs */
export { launchConfetti } from './features/chrome.mjs';

/** @deprecated import from features/patients.mjs */
export {
  applyDefaultsToNewPatient,
  applyDefaultsToNewIndicaciones,
} from './features/patients.mjs';

export {
  syncWorkContextChrome,
  setMedTabAttention,
};

export const appShellWindowHandlers = {
  onDefaultServicioBlur,
  onMedicoTemplateBlur,
  onLabPortalUrlBlur,
  chooseOutputDir,
  updatePatient: patientHandlers.updatePatient,
  updateTorreCama: patientHandlers.updateTorreCama,
  quickExportCurrentPatient: quickExportCurrentPatientLazy,
};

export function scheduleDeferredShellInits() {
  scheduleDeferredShellInitsImpl(showToast);
}

export function scheduleDeferredUiInits() {
  void import('./features/estado-rplus/index.mjs')
    .then((mod) => mod.initEstadoRPlus())
    .catch((err) => console.error('[estado] init failed:', err));
  void import('./features/settings-service-view.jsx')
    .then((m) => m.mountSettingsService())
    .catch((err) => console.error('[servicio] mount failed:', err));
  scheduleDeferredUiInitsImpl(showToast);
}
