/**
 * Paint and wire the Paciente Resumen glance.
 */
import { getPatients, getLabHistory, getMedRecetaByPatient, persistClinicalState } from '../../app-state.mjs';
import { scheduleAfterPaintThenIdle } from '../../deferred-work.mjs';
import { storage } from '../../storage.js';
import { openPatientDatosModal } from '../../patient-datos-modal.mjs';
import { resolveEaAbxFechaActualizacion } from '../estado-actual-meds-core.mjs';
import { resolvePafi } from '../estado-actual-ventilatorio.mjs';
import { resolveVentilatorioLabContext } from '../estado-actual-ventilatorio-labs.mjs';
import { collectEaGlanceSoap } from './ea-glance-meds.mjs';
import { toggleInterconsultId, serviceById, hueForService } from './interconsult-catalog.mjs';
import { isGlucometriaMarkedAltered, isVitalAltered } from '../estado-actual-ranges.mjs';
import { isTodoOverdue } from '../../todos-due.mjs';
import { packSoapCols } from './ea-glance-model.mjs';
import { clinicalPriorityRank } from '../../labs-critical-values.mjs';
import { buildDashboardModel, buildLabsForDashboard } from './dashboard-model.mjs';
import { lazyView } from '../../deferred-work.mjs';

const dashboardView = lazyView(() => import('./dashboard-view.jsx'));
const viewDeps = { isVitalAltered, isGlucometriaMarkedAltered, isTodoOverdue, serviceById, hueForService, packSoapCols, clinicalPriorityRank };
import { watchDashboardFit } from './dashboard-fit.mjs';
import { openInterconsultModal } from './ic-modal.mjs';
import { switchLabInner } from './lab-inner.mjs';
import { onLabHistoryRevision, TREND_REFRESH_DEBOUNCE_MS } from '../../lab-history-cache.mjs';
import { scheduleCloudSyncPush } from '../cloud-sync/mutate-bridge.mjs';
import { pendingCultivosForPatient } from '../cultivo-pending.mjs';

/**
 * Loaded lazily (not a top-level import) so the 10b Interconsulta chrome
 * stays out of the eager boot payload — dashboard-mount.mjs itself is
 * eager (imported by expediente-inner-cache.mjs), but
 * the interconsulta chrome only matters once a user is in that mode.
 */
function syncInterconsultaModeChrome() {
  import('../interconsulta-mode-chrome.mjs').then(function (mod) {
    mod.syncInterconsultaModeChrome();
  });
}

var rt = {
  getActiveId() {
    return null;
  },
  getActiveInner() {
    return 'resumen';
  },
  getActiveAppTab() {
    return 'nota';
  },
  switchAppTab() {},
  switchInnerTab() {},
  navigateToEstadoActualPanel() {},
  persistClinicalState: persistClinicalState,
  openLabRepoBatchModal() {},
  loadLabHistorySetIntoOutput() {},
  setLabHistorySelectedSetId() {},
};

export function registerPatientDashboardRuntime(ctx) {
  if (ctx && typeof ctx === 'object') Object.assign(rt, ctx);
  wireDashboardLabRefresh();
}

function activePatient() {
  var id = rt.getActiveId();
  if (!id) return null;
  return (
    getPatients().find(function (p) {
      return String(p.id) === String(id);
    }) || null
  );
}

export function buildEaInputFromPatient(patient, opts) {
  opts = opts && typeof opts === 'object' ? opts : {};
  var mon = (patient && patient.monitoreo) || {};
  var ec = mon.estadoClinico && typeof mon.estadoClinico === 'object' ? mon.estadoClinico : {};
  var recetaMap = opts.medRecetaByPatient || getMedRecetaByPatient();
  var receta = patient && patient.id ? recetaMap[patient.id] : null;
  var soap = collectEaGlanceSoap({
    estadoClinico: ec,
    pendienteReceta: mon.pendienteReceta,
    recetaItems: receta && receta.items,
    fechaActualizacion: resolveEaAbxFechaActualizacion(patient && patient.id, recetaMap, mon),
    refDate: opts.refDate,
  });
  var bombaOn = !!(
    Array.isArray(mon.historial) &&
    mon.historial.some(function (row) {
      return row && Array.isArray(row.bombaInsulina) && row.bombaInsulina.length;
    })
  );
  return {
    soporte: ec.soporte,
    soporteLitros: ec.soporteLitros,
    dieta: ec.dieta,
    bombaOn: bombaOn,
    pafi: patient && patient.id ? resolvePafi(ec, resolveVentilatorioLabContext(patient.id, getLabHistory())) : null,
    soap: soap,
  };
}

function collectPendientes(patientId) {
  if (!patientId) return [];
  return (storage.getTodos(patientId) || []).filter(function (t) {
    return t && !t.completed && String(t.text || '').trim();
  });
}

var archivoApi = null;
var archivoLoading = false;

/** R+ desktop only: chip data when this registro has an earlier stay in the ward archive. */
function previoOf(patient) {
  if (!document.getElementById('ward-nav') || !patient || !patient.id) return null;
  if (!archivoApi) {
    if (archivoLoading) return null;
    archivoLoading = true;
    void import('../ward/archivo.mjs').then(function (mod) {
      var live = getPatients().filter(function (p) { return p && !p.archived; }).map(function (p) { return p.id; });
      return mod.reconcileArchivo(live).then(function () { archivoApi = mod; renderPatientDashboard(); });
    }).catch(function (err) { archivoLoading = false; console.error('[ward] archivo', err); });
    return null;
  }
  var rows = archivoApi.previosDe(archivoApi.archivo(), patient.registro, patient.id);
  if (!rows.length) return null;
  return { count: rows.length, label: new Date(rows[0].at).toLocaleDateString('es-MX', { month: 'short', year: 'numeric' }) };
}

function collectDashboardModel(inner, opts) {
  var patient = activePatient() || {};
  var pid = patient.id;
  var skipLabs = !!(opts && opts.skipLabs);
  var model = buildDashboardModel({
    patient: patient,
    inner: inner || rt.getActiveInner(),
    labSets: skipLabs ? null : pid ? getLabHistory()[pid] || [] : [],
    eaInput: buildEaInputFromPatient(patient),
    pendientes: collectPendientes(pid),
    skipLabs: skipLabs,
  });
  if (model.identity) model.identity.previo = previoOf(patient);
  if (pid && model.labs && !skipLabs) model.labs.cultivosSinRevisar = pendingCultivosForPatient(pid).length;
  return model;
}

export function syncPacienteCompositeVisibility(inner) {
  var onResumen = inner === 'resumen';
  var onTodo = inner === 'todo';
  var dash = document.getElementById('patient-dashboard-mount');
  var pend = document.querySelector('#itab-content-paciente .exp-pendientes-mount');
  var head = document.getElementById('exp-pendientes-header');
  if (dash) dash.hidden = !onResumen;
  if (pend) pend.hidden = !onTodo;
  if (head) head.hidden = !onTodo;
}

function persistIcToggle(id) {
  var patient = activePatient();
  if (!patient) return [];
  var cur = Array.isArray(patient.interconsultServiceIds) ? patient.interconsultServiceIds : [];
  var next = toggleInterconsultId(cur, id);
  patient.interconsultServiceIds = next;
  patient.lanUpdatedAt = new Date().toISOString(); // Nube LWW clock for entries/{id}/fields
  if (typeof rt.persistClinicalState === 'function') rt.persistClinicalState();
  else persistClinicalState();
  scheduleCloudSyncPush();
  renderPatientDashboard();
  return next;
}

function openLabs(setId) {
  if (typeof rt.switchAppTab === 'function') rt.switchAppTab('lab');
  var pid = rt.getActiveId();
  if (setId && typeof rt.setLabHistorySelectedSetId === 'function' && pid) {
    rt.setLabHistorySelectedSetId(pid, setId);
  }
  if (setId && typeof rt.loadLabHistorySetIntoOutput === 'function') {
    rt.loadLabHistorySetIntoOutput(setId, { silent: true });
  }
}

function openLabsRepoModal() {
  if (typeof rt.openLabRepoBatchModal === 'function') rt.openLabRepoBatchModal();
  else if (typeof window.openLabRepoBatchModal === 'function') window.openLabRepoBatchModal();
}

function switchDashInner(tab) {
  if (tab === 'estadoActual' && typeof rt.navigateToEstadoActualPanel === 'function') {
    rt.navigateToEstadoActualPanel();
    return;
  }
  if (typeof rt.switchInnerTab === 'function') rt.switchInnerTab(tab);
}

var QUICK_LIMITS = { fc: [20, 250], fr: [4, 80], temp: [30, 44], sat: [30, 100] };

/** One quick tile → same save path as «Registro completo» (window.quickSaveVitals). Bad value: toast, tile restored. */
function saveQuickVital(input) {
  var key = input.getAttribute('data-vital-quick');
  var raw = String(input.value || '').trim().replace(',', '.');
  if (!raw) {
    renderPatientDashboard(null, { settle: false });
    return;
  }
  var vals = null;
  if (key === 'ta') {
    var m = /^(\d{2,3})\s*\/\s*(\d{2,3})$/.exec(raw);
    if (m) vals = { tas: Number(m[1]), tad: Number(m[2]) };
  } else if (/^\d+(\.\d+)?$/.test(raw)) {
    var n = Number(raw);
    var lim = QUICK_LIMITS[key];
    if (lim && n >= lim[0] && n <= lim[1]) {
      vals = {};
      vals[key] = n;
    }
  }
  if (!vals || typeof window.quickSaveVitals !== 'function') {
    if (typeof rt.showToast === 'function') rt.showToast(vals ? 'Registro no disponible' : 'Valor no válido', 'error');
    renderPatientDashboard(null, { settle: false });
    return;
  }
  window.quickSaveVitals(vals);
  renderPatientDashboard(null, { settle: false });
}

/** Dialogs of the ward row (R+ desktop), loaded when first used. */
var WARD_DOORS = {
  previo: function (id) { return import('../ward/archivo-previo.jsx').then(function (m) { m.openPrevio(id); }); },
  avisame: function (id) { return import('../ward/avisame.jsx').then(function (m) { m.openAvisame(id); }); },
};

/** Action → inner tab it opens. */
var DASH_INNER = { estadoActual: 'estadoActual', pendientes: 'todo' };

function handleDashboardAction(action, el) {
  if (action === 'datos') {
    openPatientDatosModal();
    return;
  }
  if (action === 'registro-completo') {
    if (typeof window.openEstadoActualRegistroModal === 'function') window.openEstadoActualRegistroModal();
    return;
  }
  if (Object.hasOwn(WARD_DOORS, action)) {
    void WARD_DOORS[action](String(rt.getActiveId() || ''));
    return;
  }
  if (action === 'actualizar-labs') {
    openLabsRepoModal();
    return;
  }
  if (action === 'ic-add') {
    var p = activePatient();
    openInterconsultModal({
      assignedIds: (p && p.interconsultServiceIds) || [],
      onToggle: persistIcToggle,
      trigger: el,
    });
    return;
  }
  if (action === 'ic-toggle') {
    persistIcToggle(el.getAttribute('data-ic-id'));
    return;
  }
  if (action === 'cultivos') {
    switchLabInner('cult');
    return;
  }
  if (action === 'labs-envio' || action === 'labs-full') {
    openLabs(el.getAttribute('data-lab-set-id'));
    return;
  }
  if (Object.hasOwn(DASH_INNER, action)) switchDashInner(DASH_INNER[action]);
}

var dashWiredHosts = new Set();
var dashBackWired = false;
var dashLabWired = false;
var dashLabTimer = null;
var dashPainting = false;

export function shouldRefreshDashboardForLabs(appTab, inner) {
  if (appTab && appTab !== 'nota') return false;
  return inner === 'resumen';
}

function paintDashboardFromLabRevision(patientId) {
  if (dashPainting) return;
  if (String(patientId || '') !== String(rt.getActiveId() || '')) return;
  var appTab = typeof rt.getActiveAppTab === 'function' ? rt.getActiveAppTab() : 'nota';
  var inner = rt.getActiveInner() || 'resumen';
  if (!shouldRefreshDashboardForLabs(appTab, inner)) return;
  dashPainting = true;
  try {
    renderPatientDashboard(null, { settle: false });
  } finally {
    dashPainting = false;
  }
}

function scheduleDashboardLabRefresh(patientId) {
  if (String(patientId || '') !== String(rt.getActiveId() || '')) return;
  if (dashLabTimer) clearTimeout(dashLabTimer);
  dashLabTimer = setTimeout(function () {
    dashLabTimer = null;
    paintDashboardFromLabRevision(patientId);
  }, TREND_REFRESH_DEBOUNCE_MS);
}

function wireDashboardLabRefresh() {
  if (dashLabWired) return;
  dashLabWired = true;
  onLabHistoryRevision(scheduleDashboardLabRefresh);
}

function wireDashboardHost(mount) {
  if (!mount || dashWiredHosts.has(mount)) return;
  dashWiredHosts.add(mount);
  mount.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || typeof t.closest !== 'function') return;
    var btn = t.closest('[data-dash-action]');
    if (!btn || !mount.contains(btn)) return;
    handleDashboardAction(btn.getAttribute('data-dash-action'), btn);
  });
  mount.addEventListener('change', function (ev) {
    var input = ev.target;
    if (input && input.matches && input.matches('[data-vital-quick]')) saveQuickVital(input);
  });
  mount.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target && ev.target.matches && ev.target.matches('[data-vital-quick]')) ev.target.blur();
  });
}

function wireDashboardOnce() {
  wireDashboardLabRefresh();
  wireDashboardHost(document.getElementById('patient-dashboard-mount'));
  if (dashBackWired) return;
  dashBackWired = true;
  var back = document.getElementById('btn-volver-al-resumen');
  if (back) {
    back.addEventListener('click', function () {
      if (typeof rt.switchInnerTab === 'function') rt.switchInnerTab('resumen');
    });
  }
}

export function dashboardHostIsPaintable(el, wrapEl) {
  if (!el) return false;
  if (el.hidden) return false;
  if (wrapEl && (wrapEl.hidden || (wrapEl.style && wrapEl.style.display === 'none'))) {
    return false;
  }
  return true;
}

export function resolveDashboardPaintTargets(opts) {
  opts = opts || {};
  if (opts.hostEl) return [opts.hostEl];
  var inner = opts.inner || 'resumen';
  var targets = [];
  if (opts.classic && inner === 'resumen' && dashboardHostIsPaintable(opts.classic, opts.classicWrap)) {
    targets.push(opts.classic);
  }
  return targets;
}

function localTodayKey() {
  var d = new Date();
  return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
}

/** Last model painted per host, so the deferred labs can repaint through the same view. */
var paintedModels = new WeakMap();

function fillDashboardLabs(targets, pid) {
  if (String(rt.getActiveId() || '') !== String(pid || '')) return false;
  var labs = pid
    ? buildLabsForDashboard({
        todayKey: localTodayKey(),
        orderedSets: getLabHistory()[pid] || [],
      })
    : { envios: [] };
  if (pid) labs.cultivosSinRevisar = pendingCultivosForPatient(pid).length;
  targets.forEach(function (mount) {
    var model = mount && mount.isConnected ? paintedModels.get(mount) : null;
    if (!model) return;
    model.labs = labs;
    dashboardView.use(function (v) { v.setDashboardDeps(viewDeps); v.drawDashboard(mount, model, true); });
  });
  return true;
}

export function renderPatientDashboard(hostEl, opts) {
  opts = opts || {};
  wireDashboardOnce();
  var inner = rt.getActiveInner() || 'resumen';
  syncPacienteCompositeVisibility(inner);
  var targets = resolveDashboardPaintTargets({
    hostEl: hostEl || null,
    classic: document.getElementById('patient-dashboard-mount'),
    classicWrap: document.getElementById('patient-expediente-classic'),
    inner: inner,
  });
  if (!targets.length) return;
  var deferLabs = !!opts.deferLabs;
  var pid = rt.getActiveId();
  var model = collectDashboardModel(inner, { skipLabs: deferLabs });
  targets.forEach(function (mount) {
    wireDashboardHost(mount);
    paintedModels.set(mount, model);
    dashboardView.use(function (v) {
      v.setDashboardDeps(viewDeps);
      v.drawDashboard(mount, model);
      watchDashboardFit(mount);
    });
  });
  syncInterconsultaModeChrome();
  if (!deferLabs) {
    if (typeof opts.onLabsReady === 'function') opts.onLabsReady();
    return;
  }
  scheduleAfterPaintThenIdle(function () {
    var painted = fillDashboardLabs(targets, pid);
    if (painted && typeof opts.onLabsReady === 'function') opts.onLabsReady();
  });
}

export const windowHandlers = {
  renderPatientDashboard: renderPatientDashboard,
};

export { persistIcToggle };
