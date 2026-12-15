/** EA panel actions — registro submit, guardar/copiar, propuestas. */
import { removeFaded } from '../ui-motion.mjs';
import { persistClinicalState, getMedRecetaByPatient, getNotes } from '../app-state.mjs';
import { stampDocUpdatedAt } from '../patient-merge.mjs';
import { scheduleCloudSyncPush } from './cloud-sync/mutate-bridge.mjs';
import {
  ensureMonitoreo,
  appendMedicion,
  replaceMedicion,
  removeMedicion,
  resolveDietWeightKg,
  syncDietKcalFromWeight,
} from './estado-actual-data.mjs';
import {
  parseIoEgresoLine,
  parseIoEvacField,
  parseIoIngresoField,
  diuresisValueFromParts,
  sumIoTurnos,
  ioTurnoAggregate,
} from './estado-actual-io.mjs';
import {
  datetimeLocalToIso,
  isoToHHmm,
  formatEaSavedLabel,
} from './estado-actual-panel-format.mjs';
import {
  parseVitalsFromForm,
  parseGlucometriasFromForm,
  parseBombaFromForm,
} from './estado-actual-panel-parse-form.mjs';
import { flagEaGaps, paintEaGaps } from './estado-actual-gap-marks.mjs';
import { validateVitalSeriesTurnLimits } from './estado-actual-panel-vitals.mjs';
import { isOpenShiftRow, openShiftDefaultHm } from './estado-actual-registro-defaults.mjs';
import { liveHistorial } from './estado-actual-data-model.mjs';
import { estadoActualTextToClipboardPayload, eaGapWarning } from './estado-actual-clipboard.mjs';
import { MAX_VITAL_READINGS_PER_DAY } from './estado-actual-vital-series.mjs';
import {
  confirmAllMedProposals,
  confirmDietProposal,
  discardDietProposal,
} from './estado-actual-meds.mjs';
import { backfillDietPendingMacrosFromReceta, selectDietOption } from './estado-actual-meds-diet.mjs';
import { confirmMedProposalItem, discardMedProposalItem } from './estado-actual-med-ui.mjs';
import { renderEstadoActualBar } from './soap-estado.mjs';
import { migrateGranularInner } from '../expediente-tabs.mjs';
import { getEaPanelRuntime } from './estado-actual-panel-runtime.mjs';
import {
  findActivePatient,
  findPatientById,
  setEaFormOpenPatientId,
  getEaFormOpenPatientId,
} from './estado-actual-panel-core.mjs';
import { eaPanelBridge } from './estado-actual-panel-bridge.mjs';
import {
  flushEaEstadoClinicoFieldsFromDom,
  persistEstadoClinicoAndRefresh,
  getEstadoActualTextForPatient,
} from './estado-actual-panel-clinico.mjs';
import {
  ensureRegistroView,
  isRegistroFormViewReady,
  paintRegistroFormInto,
  wireEaRegistroForm,
  resetEaRegistroForm,
  applyEstadoActualParsedToForm,
  readIoExtraPartsFromForm,
  readIoEventsFromForm,
  applyParsedVitals,
  refreshRegistroLead,
} from './estado-actual-panel-registro.mjs';
import { getEaRegistroEditId, editarEstadoActualMedicion } from './estado-actual-panel-registro-edit.mjs';
import {
  buildEaIndicacionesClipboardText,
  hasEaIndicacionesClipboardContent,
} from './ea-indicaciones-clipboard.mjs';
import { resolveEaNoteSend } from './estado-actual-send-note.mjs';
import { isModeSala } from '../mode-features.mjs';

function parseFormMedicion() {
  var form = document.getElementById('ea-form');
  if (!form) return null;

  var recordedLocal = /** @type {HTMLInputElement | null} */ (document.getElementById('ea-recorded-at'));
  var recordedAt = datetimeLocalToIso(recordedLocal ? recordedLocal.value : '');
  var openShift = isOpenShiftRow({ recordedAt: recordedAt });
  var defaultTime = openShift ? openShiftDefaultHm() : isoToHHmm(recordedAt);

  var vitalBlock = parseVitalsFromForm(form, defaultTime, openShift);
  var bombaToggle = /** @type {HTMLInputElement | null} */ (document.getElementById('ea-bomba-enabled'));
  var bombaOn = !!(bombaToggle && bombaToggle.checked);
  var glucometrias = bombaOn ? [] : parseGlucometriasFromForm(form, defaultTime);
  var bombaInsulina = bombaOn ? parseBombaFromForm(form, defaultTime) : [];

  var ingRaw = ['ea-io-ing-t1', 'ea-io-ing-t2', 'ea-io-ing-t3'].map(function (id) {
    var el = document.getElementById(id);
    return el && 'value' in el ? el.value : '';
  });
  var egrRaw = ['ea-io-egr-t1', 'ea-io-egr-t2', 'ea-io-egr-t3'].map(function (id) {
    var el = document.getElementById(id);
    return el && 'value' in el ? el.value : '';
  });
  var evacEl = document.getElementById('ea-io-evac');
  var ingTotals = sumIoTurnos(ingRaw.map(parseIoIngresoField));
  var egrPartsPerTurno = egrRaw.map(parseIoEgresoLine);
  var egrExtra = readIoExtraPartsFromForm(form);
  var egrParts = [].concat.apply([], egrPartsPerTurno).concat(egrExtra);

  return {
    id: Date.now().toString() + '-ea',
    recordedAt: recordedAt,
    // Real save-time clock for cloud LWW — recordedAt is user-editable clinical
    // time and can tie across rapid entries; see patient-merge.mjs.
    savedAt: new Date().toISOString(),
    vitals: vitalBlock.vitals,
    vitalSeries: vitalBlock.vitalSeries,
    alteredAt: vitalBlock.alteredAt,
    glucometrias: glucometrias,
    bombaInsulina: bombaInsulina,
    io: {
      // Untouched turns are "no data", not NC — else a vitals-only registro hides the last balance.
      ing: ingRaw.some(function (v) { return String(v).trim() !== ''; }) ? ioTurnoAggregate(ingTotals) : null,
      egr: diuresisValueFromParts(egrParts),
      egrParts: egrParts,
      egrExtra: egrExtra.map(function (p) { return { kind: p.kind, label: p.label, value: p.value }; }),
      evac: parseIoEvacField(evacEl && 'value' in evacEl ? evacEl.value : ''),
      ingTurnos: ingRaw,
      egrTurnos: egrRaw,
      eventos: readIoEventsFromForm(form),
    },
  };
}

export function registrarEstadoActualMedicion() {
  // Save against the patient the form was opened for, not whatever patient
  // happens to be "active" right now — a background cloud sync render can
  // silently switch the active patient while this form is open.
  var capturedId = getEaFormOpenPatientId();
  var patient = capturedId != null ? findPatientById(capturedId) : findActivePatient();
  if (!patient) {
    getEaPanelRuntime().showToast('Selecciona un paciente primero', 'error');
    return;
  }
  ensureMonitoreo(patient);
  var medicion = parseFormMedicion();
  if (!medicion) {
    getEaPanelRuntime().showToast('Formulario no disponible', 'error');
    return;
  }
  var editId = getEaRegistroEditId(document.getElementById('ea-form'));
  var limitHist = liveHistorial(patient.monitoreo.historial).filter(function (r) {
    return !editId || !r || r.id !== editId;
  });
  // Turno = el del cierre elegido (hoy 00:00 o «Turno en curso» esta noche), no el de `now`.
  var vitalLimit = validateVitalSeriesTurnLimits(limitHist, medicion.vitalSeries || {}, new Date(medicion.recordedAt));
  if (!vitalLimit.ok) {
    getEaPanelRuntime().showToast(
      'Máximo ' + MAX_VITAL_READINGS_PER_DAY + ' lecturas de ' + vitalLimit.label + ' en el turno',
      'error'
    );
    return;
  }
  var result = editId
    ? replaceMedicion(patient.monitoreo, editId, medicion)
    : appendMedicion(patient.monitoreo, medicion);
  if (!result.ok) {
    getEaPanelRuntime().showToast('No se pudo ' + (editId ? 'actualizar' : 'registrar') + ' la medición', 'error');
    return;
  }
  syncDietKcalFromWeight(
    patient.monitoreo.estadoClinico,
    resolveDietWeightKg({
      patientPeso: patient.peso,
      pesoRef: patient.monitoreo.estadoClinico && patient.monitoreo.estadoClinico.pesoRef,
    })
  );
  persistClinicalState();
  scheduleCloudSyncPush();
  resetEaRegistroForm(null);
  if (getEaPanelRuntime().invalidateInnerTabRenderCache) getEaPanelRuntime().invalidateInnerTabRenderCache('estadoActual');
  if (typeof window.closeEstadoActualRegistroModal === 'function') window.closeEstadoActualRegistroModal();
  eaPanelBridge.renderEstadoActualPanel({ syncHeavy: true, dataOnly: true });
  getEaPanelRuntime().showToast(editId ? 'Medición actualizada' : 'Medición registrada', 'success');
  if (typeof getEaPanelRuntime().onMedicionRegistered === 'function') getEaPanelRuntime().onMedicionRegistered();
}

/**
 * Resumen quick tile: saves the given vitals through the same form pipeline as
 * «Registro completo» (validation, series limits, sync), without opening the panel.
 * @param {Record<string, number>} vals
 */
export function quickSaveVitals(vals) {
  var save = function () {
    resetEaRegistroForm(null);
    var form = document.getElementById('ea-form');
    if (!form) return;
    applyParsedVitals(form, vals, {});
    registrarEstadoActualMedicion();
  };
  var ready = ensureEaRegistroModalForm();
  if (ready) ready.then(save);
  else save();
}

/** Load the registro form views ahead of the first open (they are lazy chunks). */
export function prefetchEaRegistroForm() {
  void ensureRegistroView();
}

/**
 * Builds and wires the registro form in the modal body when it is missing.
 * @returns {Promise<void> | undefined} a promise only when the form views were not loaded yet
 *   (the form is then painted once they are); otherwise the form is ready on return.
 */
export function ensureEaRegistroModalForm() {
  var body = document.getElementById('ea-registro-modal-body');
  if (!body) return;
  if (
    !body.querySelector('#ea-form') ||
    !body.querySelector('.ea-registro-shell') ||
    !body.querySelector('[data-ea-vital-stack="tas"]') ||
    !body.querySelector('#ea-add-glu.ea-glu-add-inline') ||
    !body.querySelector('#ea-io-evac')
  ) {
    if (!isRegistroFormViewReady()) {
      return ensureRegistroView().then(function () {
        ensureEaRegistroModalForm();
      });
    }
    paintRegistroFormInto(body);
  }
  var patient = findActivePatient();
  setEaFormOpenPatientId(patient ? patient.id : null);
  var form = body.querySelector('#ea-form');
  if (form) refreshRegistroLead(form, patient ? patient.id : null);
  wireEaRegistroForm(patient && patient.monitoreo ? patient.monitoreo : null);
}

/**
 * @param {string} id
 */
export function eliminarEstadoActualMedicion(id) {
  var patient = findActivePatient();
  if (!patient || !id) return;
  ensureMonitoreo(patient);
  removeMedicion(patient.monitoreo, id);
  persistClinicalState();
  scheduleCloudSyncPush();
  eaPanelBridge.renderEstadoActualPanel({ syncHeavy: true });
  getEaPanelRuntime().showToast('Medición eliminada', 'success');
}

/**
 * @param {ReturnType<typeof findActivePatient>} patient
 * @param {string} text
 */
function persistEstadoActualTexto(patient, text) {
  if (!patient || !patient.monitoreo) return;
  patient.monitoreo.textoGuardado = {
    text: text,
    savedAt: new Date().toISOString(),
  };
  persistClinicalState();
  scheduleCloudSyncPush();
  renderEstadoActualBar();
  var meta = document.getElementById('ea-meta-guardado');
  if (meta && patient.monitoreo.textoGuardado.savedAt) {
    meta.textContent = formatEaSavedLabel(patient.monitoreo.textoGuardado.savedAt);
  }
}

export function estadoActualGuardar() {
  var patient = findActivePatient();
  if (!patient) return;
  ensureMonitoreo(patient);
  flushEaEstadoClinicoFieldsFromDom(patient);
  var text = getEstadoActualTextForPatient(patient);
  if (!text.trim()) {
    getEaPanelRuntime().showToast('No hay texto para guardar', 'error');
    return;
  }
  persistEstadoActualTexto(patient, text);
  getEaPanelRuntime().showToast('Estado Actual guardado', 'success');
}

export async function estadoActualGuardarCopiar() {
  var patient = findActivePatient();
  if (!patient) return;
  ensureMonitoreo(patient);
  flushEaEstadoClinicoFieldsFromDom(patient);
  var text = getEstadoActualTextForPatient(patient);
  if (!text.trim()) {
    getEaPanelRuntime().showToast('No hay texto para guardar', 'error');
    return;
  }
  persistEstadoActualTexto(patient, text);
  var copyPayload = estadoActualTextToClipboardPayload(getEstadoActualTextForPatient(patient, { bold: true }));
  var ok = await getEaPanelRuntime().copyToClipboardSafe(copyPayload.text, copyPayload.html);
  var gaps = markCopiedGaps(patient, copyPayload.text);
  getEaPanelRuntime().showToast(
    ok ? 'Estado Actual guardado y copiado' + (gaps ? '. ' + gaps : '') : 'Guardado, pero no se pudo copiar',
    ok ? (gaps ? 'warn' : 'success') : 'error'
  );
}

/** Marks the empty boxes on screen; returns the warning for the toast. */
function markCopiedGaps(patient, text) {
  var warning = eaGapWarning(text);
  if (warning) flagEaGaps(patient.id);
  paintEaGaps(patient);
  return warning;
}

function navigateToNotasAfterEaSend() {
  var runtime = getEaPanelRuntime();
  if (typeof runtime.switchInnerTab === 'function') {
    runtime.switchInnerTab('notas');
    return;
  }
  if (typeof runtime.switchConsolidatedTab === 'function') {
    runtime.switchConsolidatedTab('clinico');
  }
}

function showEaReplaceEvolucionConfirm(onReplace) {
  import('./estado-actual-panel-actions-view.jsx').then(function (view) {
    var backdrop = document.createElement('div');
    backdrop.className = 'lab-conflict-backdrop';
    backdrop.id = 'ea-note-confirm-backdrop';
    var altsOpen = false;
    var dismiss = function () { removeFaded(backdrop); };
    // Preact keeps the same buttons across repaints, so wire once by delegation.
    backdrop.addEventListener('click', function (ev) {
      var t = /** @type {Element} */ (ev.target);
      if (t === backdrop) return dismiss();
      if (t.closest('[data-rec-accept]')) {
        removeFaded(backdrop);
        onReplace();
      } else if (t.closest('[data-rec-alts]')) {
        altsOpen = !altsOpen;
        view.paintReplaceEvolucionCard(backdrop, altsOpen);
      } else if (t.closest('[data-rec-alt="keep"]')) {
        dismiss();
      }
    });
    view.paintReplaceEvolucionCard(backdrop, altsOpen);
    document.body.appendChild(backdrop);
  });
}

function commitEstadoActualToNote(patient, replaceEvolucion) {
  var activeId = getEaPanelRuntime().getActiveId();
  if (!activeId) return;
  ensureMonitoreo(patient);
  flushEaEstadoClinicoFieldsFromDom(patient);
  if (!getNotes()[activeId]) getNotes()[activeId] = {};
  var note = getNotes()[activeId];
  var result = resolveEaNoteSend(patient, note, {
    replaceEvolucion: replaceEvolucion,
    getEstadoActualText: getEstadoActualTextForPatient,
  });
  if (result.status === 'empty') {
    getEaPanelRuntime().showToast('No hay texto para enviar a la nota', 'error');
    return;
  }
  if (result.status === 'confirm') {
    showEaReplaceEvolucionConfirm(function () {
      commitEstadoActualToNote(patient, true);
    });
    return;
  }
  stampDocUpdatedAt(note);
  persistClinicalState();
  scheduleCloudSyncPush();
  navigateToNotasAfterEaSend();
  if (typeof getEaPanelRuntime().renderNoteForm === 'function') {
    getEaPanelRuntime().renderNoteForm();
  }
  getEaPanelRuntime().showToast('Estado actual enviado a la nota', 'success');
}

export function estadoActualEnviarANota() {
  if (isModeSala(getEaPanelRuntime().getSettings())) return;
  var patient = findActivePatient();
  if (!patient) {
    getEaPanelRuntime().showToast('Selecciona un paciente primero', 'error');
    return;
  }
  commitEstadoActualToNote(patient, false);
}

var eaCopyFabBound = false;

function eaCopyFabContextActive() {
  var runtime = getEaPanelRuntime();
  if (typeof runtime.getActiveAppTab === 'function' && runtime.getActiveAppTab() !== 'nota') return false;
  if (typeof runtime.getActiveInner !== 'function' || typeof runtime.getSettings !== 'function') return true;
  var inner = migrateGranularInner(runtime.getActiveInner() || 'todo', runtime.getSettings());
  return inner === 'estadoActual';
}

function hideLabCopyFabDom() {
  var fab = document.getElementById('lab-copy-fab');
  if (!fab) return;
  fab.setAttribute('hidden', '');
  fab.style.display = 'none';
  fab.setAttribute('aria-hidden', 'true');
  document.documentElement.classList.remove('lab-copy-fab-active');
}

function ensureEaCopyFabController() {
  var fab = document.getElementById('ea-copy-fab');
  if (!fab || eaCopyFabBound) return;
  eaCopyFabBound = true;
  if (fab.parentElement !== document.body) document.body.appendChild(fab);
  fab.removeAttribute('onclick');
  fab.addEventListener(
    'mousedown',
    function (e) {
      e.preventDefault();
      e.stopPropagation();
    },
    true
  );
  fab.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    if (fab.hidden) return;
    void copiarEstadoActualTexto();
  });
}

export function syncEaCopyFab(show) {
  ensureEaCopyFabController();
  var visible = !!show && eaCopyFabContextActive();
  if (visible) hideLabCopyFabDom();
  var fab = document.getElementById('ea-copy-fab');
  if (fab) {
    if (visible) {
      fab.removeAttribute('hidden');
      fab.style.display = 'flex';
      fab.setAttribute('aria-hidden', 'false');
    } else {
      fab.setAttribute('hidden', '');
      fab.style.display = 'none';
      fab.setAttribute('aria-hidden', 'true');
    }
  }
  document.documentElement.classList.toggle('ea-copy-fab-active', visible);
}

/** Reconcile sticky copy FAB from current tab + active patient (safe after setActiveInner). */
export function refreshEaCopyFabVisibility() {
  syncEaCopyFab(!!findActivePatient());
}

export function eaHasCopyableContent() {
  var patient = findActivePatient();
  if (!patient) return false;
  var text = getEstadoActualTextForPatient(patient);
  return !!String(text || '').trim();
}

export async function copiarEstadoActualTexto() {
  var patient = findActivePatient();
  if (!patient) {
    getEaPanelRuntime().showToast('Selecciona un paciente primero', 'error');
    return;
  }
  ensureMonitoreo(patient);
  var text = getEstadoActualTextForPatient(patient, { bold: true });
  if (!text.trim()) {
    getEaPanelRuntime().showToast('No hay texto para copiar', 'error');
    return;
  }
  var payload = estadoActualTextToClipboardPayload(text);
  var ok = await getEaPanelRuntime().copyToClipboardSafe(payload.text, payload.html);
  var gaps = markCopiedGaps(patient, payload.text);
  getEaPanelRuntime().showToast(
    ok ? 'Texto copiado al portapapeles' + (gaps ? '. ' + gaps : '') : 'No se pudo copiar',
    ok ? (gaps ? 'warn' : 'success') : 'error'
  );
}

/**
 * Bloque SOAP/indicaciones (meds confirmados + bomba) → portapapeles para Word/EMR.
 */
export async function copiarEaIndicacionesClipboard() {
  var patient = findActivePatient();
  if (!patient) {
    getEaPanelRuntime().showToast('Selecciona un paciente primero', 'error');
    return;
  }
  ensureMonitoreo(patient);
  flushEaEstadoClinicoFieldsFromDom(patient);
  if (!hasEaIndicacionesClipboardContent(patient.monitoreo, {
    activeId: patient.id,
    medRecetaByPatient: getMedRecetaByPatient(),
  })) {
    getEaPanelRuntime().showToast('No hay indicaciones confirmadas para copiar', 'error');
    return;
  }
  var text = buildEaIndicacionesClipboardText(patient.monitoreo, {
    activeId: patient.id,
    medRecetaByPatient: getMedRecetaByPatient(),
  });
  var ok = await getEaPanelRuntime().copyToClipboardSafe(text);
  getEaPanelRuntime().showToast(
    ok ? 'Indicaciones copiadas al portapapeles' : 'No se pudo copiar',
    ok ? 'success' : 'error'
  );
}

/**
 * @param {string} key
 * @param {number} idx index of the drug inside the pending proposal
 */
export function confirmEaMedProposalItem(key, idx) {
  var patient = findActivePatient();
  if (!patient || !key) return;
  ensureMonitoreo(patient);
  confirmMedProposalItem(patient.monitoreo, key, Number(idx), {
    patientId: patient.id,
    medRecetaByPatient: getMedRecetaByPatient(),
  });
  persistEstadoClinicoAndRefresh(patient.monitoreo, 'Medicamento confirmado', patient);
}

/**
 * @param {string} key
 * @param {number} idx index of the drug inside the pending proposal
 */
export function discardEaMedProposalItem(key, idx) {
  var patient = findActivePatient();
  if (!patient || !key) return;
  ensureMonitoreo(patient);
  discardMedProposalItem(patient.monitoreo, key, Number(idx));
  persistEstadoClinicoAndRefresh(patient.monitoreo, 'Medicamento descartado', patient);
}

export function confirmEaDietProposal() {
  var patient = findActivePatient();
  if (!patient) return;
  ensureMonitoreo(patient);
  var activeId = getEaPanelRuntime().getActiveId();
  var recetaBlock = activeId && getMedRecetaByPatient() ? getMedRecetaByPatient()[activeId] : null;
  backfillDietPendingMacrosFromReceta(patient.monitoreo, recetaBlock);
  confirmDietProposal(patient.monitoreo);
  persistEstadoClinicoAndRefresh(patient.monitoreo, 'Dieta confirmada', patient);
}

export function discardEaDietProposal() {
  var patient = findActivePatient();
  if (!patient) return;
  ensureMonitoreo(patient);
  discardDietProposal(patient.monitoreo);
  persistEstadoClinicoAndRefresh(patient.monitoreo, 'Propuesta de dieta descartada', patient);
}

export function selectEaDietOption(index) {
  var patient = findActivePatient();
  if (!patient) return;
  ensureMonitoreo(patient);
  if (!selectDietOption(patient.monitoreo, index)) return;
  persistEstadoClinicoAndRefresh(patient.monitoreo, null, patient);
}

export function confirmAllEaMedProposals() {
  var patient = findActivePatient();
  if (!patient) return;
  ensureMonitoreo(patient);
  confirmAllMedProposals(patient.monitoreo);
  persistEstadoClinicoAndRefresh(patient.monitoreo, 'Propuestas confirmadas', patient);
}

export function toggleEaEstadoClinico() {
  var details = document.querySelector('.ea-estado-clinico');
  if (details && 'open' in details) details.open = !details.open;
}

export const windowHandlers = {
  registrarEstadoActualMedicion,
  quickSaveVitals,
  eliminarEstadoActualMedicion,
  editarEstadoActualMedicion,
  estadoActualGuardar,
  estadoActualGuardarCopiar,
  estadoActualEnviarANota,
  copiarEstadoActualTexto,
  copiarEaIndicacionesClipboard,
  confirmEaMedProposalItem,
  discardEaMedProposalItem,
  confirmEaDietProposal,
  discardEaDietProposal,
  selectEaDietOption,
  confirmAllEaMedProposals,
  toggleEaEstadoClinico,
  applyEstadoActualParsedToForm,
};
