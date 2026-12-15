/** Estado clínico general section + DOM sync. */
import { getPatients, getMedRecetaByPatient, persistClinicalState, getLabHistory } from '../app-state.mjs';
import { scheduleCloudSyncPush } from './cloud-sync/mutate-bridge.mjs';
import {
  ensureMonitoreo,
  deriveSnapshot,
  balanceTurno,
  balanceGlobalHistorico,
  resolveDietWeightKg,
  syncDietKcalFromWeight,
  computeDietKcalTotal,
  computeDietKcalKgFromTotal,
  applyDietaSuplementoPolicy,
  isDietaSuplemento,
  isDietaParenteral,
} from './estado-actual-data.mjs';
import {
  estadoClinicoForDisplay,
  estadoClinicoForText,
  resolveEaAbxFechaActualizacion,
  DIET_PENDING_KEYS,
} from './estado-actual-meds.mjs';
import { getDietOptions, markDietAsManuallyConfirmed } from './estado-actual-meds-diet.mjs';
import { refreshMedCategoryBlock, wireMedCategoryGrid } from './estado-actual-med-ui.mjs';
import { buildEstadoActualText } from './estado-actual-text.mjs';
import { paintEaGaps } from './estado-actual-gap-marks.mjs';
import { getEaPanelRuntime } from './estado-actual-panel-runtime.mjs';
import { eaPanelBridge } from './estado-actual-panel-bridge.mjs';
import {
  buildClinicoViewProps,
  syncSoporteParamsVisibility,
  refreshSoporteCalcHints,
} from './estado-actual-panel-clinico-html.mjs';
import { normalizeSoporteValue } from './estado-actual-ventilatorio.mjs';
import { resolveVentilatorioLabContext } from './estado-actual-ventilatorio-labs.mjs';
import { cloudSyncNowIso } from './cloud-sync/cloud-sync-clock.mjs';

function touchPatientLanUpdatedAt(patientId) {
  const p = getPatients().find(function (row) {
    return String(row.id) === String(patientId);
  });
  if (p) p.lanUpdatedAt = cloudSyncNowIso();
}

/**
 * @param {Record<string, unknown>} pendienteReceta
 */
export function hasDietProposal(pendienteReceta) {
  return DIET_PENDING_KEYS.some(function (k) {
    return pendienteReceta && pendienteReceta[k] && String(pendienteReceta[k]).trim();
  });
}

/**
 * @param {Record<string, unknown>} monitoreo
 * @param {string} key
 * @param {string} val
 */
export function syncDietPendingField(monitoreo, key, val) {
  if (!hasDietProposal(monitoreo.pendienteReceta) || DIET_PENDING_KEYS.indexOf(key) < 0) return;
  if (!monitoreo.pendienteReceta || typeof monitoreo.pendienteReceta !== 'object') {
    monitoreo.pendienteReceta = {};
  }
  monitoreo.pendienteReceta[key] = val;
}

/**
 * @param {HTMLElement | null} panel
 * @param {string} selector
 * @param {string} value
 */
function syncDomInput(panel, selector, value) {
  var input = panel && panel.querySelector(selector);
  if (input && 'value' in input) input.value = value;
}

/**
 * @param {Record<string, unknown>} monitoreo
 * @param {{ peso?: unknown }} patient
 */
export function applyKcalKgFieldChange(monitoreo, patient) {
  var w = resolveDietWeightKg({
    patientPeso: patient.peso,
    pesoRef: monitoreo.estadoClinico.pesoRef,
  });
  if (!syncDietKcalFromWeight(monitoreo.estadoClinico, w)) return;
  var kcalVal = String(monitoreo.estadoClinico.kcal || '');
  syncDomInput(document.getElementById('exp-pane-estado-actual'), '[data-ea-ec="kcal"]', kcalVal);
  syncDietPendingField(monitoreo, 'kcal', kcalVal);
}

/**
 * @param {Record<string, unknown>} monitoreo
 * @param {{ peso?: unknown }} patient
 */
export function applyKcalFieldChange(monitoreo, patient) {
  var w = resolveDietWeightKg({
    patientPeso: patient.peso,
    pesoRef: monitoreo.estadoClinico.pesoRef,
  });
  var kg = computeDietKcalKgFromTotal(monitoreo.estadoClinico.kcal, w);
  if (kg == null) return;
  monitoreo.estadoClinico.kcalKg = String(kg);
  syncDomInput(document.getElementById('exp-pane-estado-actual'), '[data-ea-ec="kcalKg"]', String(kg));
  syncDietPendingField(monitoreo, 'kcalKg', String(kg));
}

/**
 * @param {HTMLElement} el
 * @param {{ monitoreo?: Record<string, unknown>, peso?: unknown }} patient
 */
export function applyEstadoClinicoFieldChange(el, patient) {
  if (!patient || !patient.monitoreo || !patient.monitoreo.estadoClinico) return;
  var monitoreo = patient.monitoreo;
  var key = el.getAttribute('data-ea-ec');
  if (!key) return;
  var val = 'value' in el ? String(el.value) : '';
  if (key === 'soporte') val = normalizeSoporteValue(val);
  if (String(monitoreo.estadoClinico[key] || '') === val) return;
  monitoreo.estadoClinico[key] = val;
  monitoreo.estadoClinicoUpdatedAt = new Date().toISOString();
  if (key === 'dieta') applyDietaSuplementoPolicy(monitoreo.estadoClinico, monitoreo.pendienteReceta);
  if (DIET_PENDING_KEYS.indexOf(key) >= 0) {
    markDietAsManuallyConfirmed(monitoreo);
  } else {
    syncDietPendingField(monitoreo, key, val);
  }
  if (key === 'kcalKg') applyKcalKgFieldChange(monitoreo, patient);
  else if (key === 'kcal') applyKcalFieldChange(monitoreo, patient);
  if (patient.id) touchPatientLanUpdatedAt(String(patient.id));
  persistClinicalState();
  scheduleCloudSyncPush();
}

/**
 * @param {string | null} activeId
 */
function eaManejoFechaOpts(activeId, monitoreo) {
  var medRecetaByPatient = getMedRecetaByPatient();
  var fechaActualizacion = resolveEaAbxFechaActualizacion(activeId, medRecetaByPatient, monitoreo);
  return fechaActualizacion
    ? { fechaActualizacion: fechaActualizacion, activeId: activeId, medRecetaByPatient: medRecetaByPatient }
    : { activeId: activeId, medRecetaByPatient: medRecetaByPatient };
}

function resolveKcalDisplay(ec, pend, dietPending, dietWeight, dietaParenteral) {
  if ((dietPending && String(pend.kcal || '').trim()) || dietWeight == null || dietaParenteral) {
    return ec.kcal;
  }
  var kcalComputed = computeDietKcalTotal(ec.kcalKg, dietWeight);
  return kcalComputed != null ? String(kcalComputed) : ec.kcal;
}

function resolveDietOptionSelected(monitoreo) {
  return monitoreo && monitoreo.dietOptionSelected != null ? Number(monitoreo.dietOptionSelected) : 0;
}

function buildVitalsCtx(monitoreo, activeId, patient) {
  var snap = deriveSnapshot(monitoreo);
  return {
    fr: snap && snap.vitals ? snap.vitals.fr : '',
    sat: snap && snap.vitals ? snap.vitals.sat : '',
    pesoKg: patient && patient.peso,
    lab: resolveVentilatorioLabContext(activeId, getLabHistory()),
  };
}

/**
 * Inputs for `EaClinicoSection` (estado-actual-panel-clinico-view.jsx).
 * @param {Record<string, any>} monitoreo
 * @param {string | null} activeId
 * @param {{ peso?: unknown } | null} patient
 * @param {Date} [now] the clock for "today" in the snapshot strip
 */
function buildEstadoClinicoProps(monitoreo, activeId, patient, now) {
  var pend = monitoreo.pendienteReceta || {};
  var dietPending = hasDietProposal(pend);
  var ec = estadoClinicoForDisplay(monitoreo, eaManejoFechaOpts(activeId, monitoreo));
  var dietaParenteral = isDietaParenteral(ec.dieta);
  var dietWeight = resolveDietWeightKg({ patientPeso: patient && patient.peso, pesoRef: ec.pesoRef });
  return buildClinicoViewProps({
    ec: ec,
    dietPending: dietPending,
    dietaSuplemento: isDietaSuplemento(ec.dieta),
    dietaParenteral: dietaParenteral,
    kcalDisplay: resolveKcalDisplay(ec, pend, dietPending, dietWeight, dietaParenteral),
    dietWeight: dietWeight,
    dietOptions: getDietOptions(monitoreo),
    dietOptionSelected: resolveDietOptionSelected(monitoreo),
    vitalsCtx: buildVitalsCtx(monitoreo, activeId, patient),
    snapshot: deriveSnapshot(monitoreo),
    balGlobal: balanceGlobalHistorico(monitoreo),
    now: now,
  });
}

/** Fill the medication grid frame the view leaves empty (the grid is still built as a string). */
function fillEstadoClinicoMedGrid(root, monitoreo, activeId) {
  refreshMedCategoryBlock(root, null, monitoreo, activeId, getMedRecetaByPatient());
}

/** @param {{ bold?: boolean }} [opts] `bold`: markdown-bold zone labels, meds and vitals (clipboard copy only). */
function getEstadoActualTextForPatient(patient, opts) {
  if (!patient || !patient.monitoreo) return '';
  return generateEstadoActualText(patient.monitoreo, patient, undefined, opts);
}

export function flushEaEstadoClinicoFieldsFromDom(patient, root) {
  var p = patient;
  if (!p) {
    var activeId = getEaPanelRuntime().getActiveId();
    if (!activeId) return false;
    p = getPatients().find(function (x) { return x && x.id === activeId; }) || null;
  }
  if (!p) return false;
  ensureMonitoreo(p);
  /** @type {any} */
  var mon = p.monitoreo;
  if (!mon || !mon.estadoClinico) return false;
  var mount =
    root && typeof root.querySelector === 'function'
      ? root
      : typeof document !== 'undefined'
        ? document.getElementById('exp-pane-estado-actual')
        : null;
  if (!mount) return false;
  var conf =
    mon.confirmado && typeof mon.confirmado === 'object' ? mon.confirmado : {};
  var dietProposalActive = hasDietProposal(mon.pendienteReceta) && !conf.dieta;
  var changed = false;
  mount.querySelectorAll('[data-ea-ec]').forEach(function (el) {
    var key = el.getAttribute('data-ea-ec');
    if (!key) return;
    var val = 'value' in el ? String(el.value) : '';
    if (String(mon.estadoClinico[key] || '') !== val) {
      mon.estadoClinico[key] = val;
      changed = true;
    }
    if (dietProposalActive && DIET_PENDING_KEYS.indexOf(key) >= 0) {
      if (!mon.pendienteReceta || typeof mon.pendienteReceta !== 'object') mon.pendienteReceta = {};
      if (String(mon.pendienteReceta[key] || '') !== val) {
        mon.pendienteReceta[key] = val;
        changed = true;
      }
    }
  });
  if (changed) mon.estadoClinicoUpdatedAt = new Date().toISOString();
  return changed;
}

function persistEstadoClinicoAndRefresh(monitoreo, toastMsg, patient) {
  flushEaEstadoClinicoFieldsFromDom(patient);
  persistClinicalState();
  scheduleCloudSyncPush();
  eaPanelBridge.renderEstadoActualPanel({ dataOnly: true, refreshClinico: true, skipChartsSummary: true });
  if (toastMsg) getEaPanelRuntime().showToast(toastMsg, 'success');
}

function persistEstadoClinicoLight(_monitoreo, patient) {
  flushEaEstadoClinicoFieldsFromDom(patient);
  persistClinicalState();
  scheduleCloudSyncPush();
}

function captureEaPanelUiState(mount) {
  if (!mount) return { clinicoOpen: false, historialOpen: false };
  var det = mount.querySelector('.ea-estado-clinico');
  var hist = mount.querySelector('.ea-historial');
  return { clinicoOpen: !!(det && det.open), historialOpen: !!(hist && hist.open) };
}

function restoreEaPanelUiState(mount, state) {
  if (!mount || !state) return;
  if (state.clinicoOpen) {
    var det = mount.querySelector('.ea-estado-clinico');
    if (det) det.open = true;
  }
  if (state.historialOpen) {
    var hist = mount.querySelector('.ea-historial');
    if (hist) hist.open = true;
  }
}

var SOPORTE_CALC_KEYS = ['soporteFio2', 'vmPeep', 'vmPmeseta', 'vmVt'];

function wireEstadoClinicoInteractions(mount, patient) {
  if (!mount || !patient) return;
  mount.querySelectorAll('[data-ea-ec]').forEach(function (el) {
    var tag = (el.tagName || '').toUpperCase();
    var handler = function () {
      applyEstadoClinicoFieldChange(el, patient);
      paintEaGaps(patient, mount);
      if (el.getAttribute('data-ea-ec') === 'soporte') {
        syncSoporteParamsVisibility(mount, el.value);
        eaPanelBridge.renderEstadoActualPanel({
          dataOnly: true,
          refreshClinico: true,
          skipChartsSummary: true,
        });
      } else if (SOPORTE_CALC_KEYS.indexOf(el.getAttribute('data-ea-ec')) >= 0) {
        refreshSoporteCalcHints(
          mount,
          patient.monitoreo.estadoClinico,
          buildVitalsCtx(patient.monitoreo, getEaPanelRuntime().getActiveId(), patient)
        );
      }
    };
    if (tag === 'SELECT') el.addEventListener('change', handler);
    else el.addEventListener('input', handler);
  });
  mount.querySelectorAll('[data-ea-pill]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var group = btn.parentNode;
      var hid = group.querySelector('[data-ea-ec]');
      var val = btn.getAttribute('data-ea-pill');
      var multi = group.hasAttribute('data-ea-multi');
      if (multi) {
        // keep the letters in pill order; '-' means none
        var cur = hid.value.indexOf(val) >= 0 ? hid.value.replace(val, '') : hid.value + val;
        hid.value = Array.prototype.filter.call(group.querySelectorAll('[data-ea-pill]'), function (b) {
          return cur.indexOf(b.getAttribute('data-ea-pill')) >= 0;
        }).map(function (b) { return b.getAttribute('data-ea-pill'); }).join('') || '-';
      } else {
        hid.value = val;
      }
      group.querySelectorAll('[data-ea-pill]').forEach(function (b) {
        var on = multi ? hid.value.indexOf(b.getAttribute('data-ea-pill')) >= 0 : b === btn;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      if (hid.getAttribute('data-ea-ec') === 'focal') {
        var txt = mount.querySelector('[data-ea-ec="focalTxt"]');
        if (txt) txt.hidden = hid.value !== 'con';
      }
      applyEstadoClinicoFieldChange(hid, patient);
    });
  });
  var soporteSel = mount.querySelector('[data-ea-ec="soporte"]');
  if (soporteSel && 'value' in soporteSel) {
    syncSoporteParamsVisibility(mount, soporteSel.value);
  }
  wireMedCategoryGrid(mount, {
    patient: patient,
    medRecetaByPatient: getMedRecetaByPatient(),
    getActiveId: function () { return getEaPanelRuntime().getActiveId(); },
    // Same tail as applyEstadoClinicoFieldChange: a med added/removed by hand must
    // move the estado clínico clock and reach Nube, or the next pull merge keeps
    // the room's older copy and the edit is lost.
    persistClinicalState: function () {
      if (patient.monitoreo) patient.monitoreo.estadoClinicoUpdatedAt = new Date().toISOString();
      if (patient.id) touchPatientLanUpdatedAt(String(patient.id));
      persistClinicalState();
      scheduleCloudSyncPush();
    },
    syncTextarea: function () {},
  });
}

function generateEstadoActualText(monitoreo, patient, activeId, opts) {
  var snapshot = deriveSnapshot(monitoreo);
  var weightKg = resolveDietWeightKg({
    patientPeso: patient && patient.peso,
    pesoRef: monitoreo.estadoClinico && monitoreo.estadoClinico.pesoRef,
  });
  if (monitoreo.estadoClinico) syncDietKcalFromWeight(monitoreo.estadoClinico, weightKg);
  // El texto es del paciente recibido (⌘⇧C copia varios), no del abierto.
  var id = activeId != null ? activeId : (patient && patient.id) || getEaPanelRuntime().getActiveId();
  var recetaBlock = id && getMedRecetaByPatient() ? getMedRecetaByPatient()[id] : null;
  return buildEstadoActualText(
    estadoClinicoForText(monitoreo, eaManejoFechaOpts(id, monitoreo)),
    snapshot,
    { balanceTurno: balanceTurno(monitoreo) },
    {
      patientId: patient && patient.id,
      patientPeso: patient && patient.peso,
      recetaBlock: recetaBlock,
      bombaAlgoritmo: monitoreo.bombaInsulinaAlgoritmo ?? null,
      bold: !!(opts && opts.bold),
    }
  );
}

export {
  persistEstadoClinicoAndRefresh,
  persistEstadoClinicoLight,
  captureEaPanelUiState,
  restoreEaPanelUiState,
  getEstadoActualTextForPatient,
  buildEstadoClinicoProps,
  fillEstadoClinicoMedGrid,
  wireEstadoClinicoInteractions,
  generateEstadoActualText,
};
