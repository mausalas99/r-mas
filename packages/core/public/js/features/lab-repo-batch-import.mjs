/** Bulk lab-repo update for mi equipo: sequential IPC + sidebar job queue. */
import { refreshRpcDateFields } from '../rpc-date-picker.mjs';
import { patientsVisibleInSidebar } from './patients-scope.mjs';
import { registerLabPanelRuntime, rt } from './lab-panel-runtime-state.mjs';
import {
  labRepoFetchRangeFromDateInputs,
  labRepoDefaultDateRange,
  labRepoToDateInputValue,
  syncLabRepoDateField,
} from './lab-repo-import.mjs';
import { applyStudyGroupToTotals, openBatchReviewPreview } from './lab-repo-batch-bulk-apply.mjs';
import {
  buildLabRepoBatchRows,
  selectedLabRepoBatchRows,
  setAllSelectableLabRepoBatchRows,
  selectOnlyActiveLabRepoBatchRows,
  setLabRepoBatchRowSelected,
  formatLabRepoBatchSummaryToast,
  classifyLabRepoBatchFetch,
  buildLabRepoBatchJobs,
  setLabRepoBatchJobStatus,
  abortPendingLabRepoBatchJobs,
  jobStatusFromFetchKind,
} from './lab-repo-batch-model.mjs';
import { paintLabRepoBatchQueue } from './lab-repo-batch-queue-view.mjs';
import { drawLabRepoBatchList, drawLabRepoBatchProgress } from './lab-repo-batch-import-view.jsx';
import {
  resolveActivePatientBatchRow,
  resolveBatchOpenMode,
  syncBatchModalModeUi,
  activePatientMissingRegistroMessage,
} from './lab-repo-batch-mode.mjs';
import { showToast } from '../ui-toast.mjs';
import { requestSilentUpdateCheck } from './platform/updater/silent-check.mjs';
import {
  fetchLabRepoRange,
  promptForLabPortalUrl,
  LAB_PORTAL_URL_MISSING_MESSAGE,
} from '../lab-repo-portal-prompt.mjs';

/** @type {import('./lab-repo-batch-model.mjs').LabRepoBatchRow[]} */
var batchRows = [];
/** @type {import('./lab-repo-batch-model.mjs').LabRepoBatchJob[]} */
var batchJobs = [];
var batchBusy = false;
var batchAbort = false;
var batchSinglePatientMode = false;
/** The hourly pull: nothing on screen but new results. A click on «Actualizar labs» turns it into a normal run. */
var batchQuiet = false;
/** @type {ReturnType<typeof setTimeout> | null} */
var queueAutoDismissTimer = null;
var QUEUE_AUTO_DISMISS_MS = 1600;

function clearQueueAutoDismiss() {
  if (queueAutoDismissTimer == null) return;
  clearTimeout(queueAutoDismissTimer);
  queueAutoDismissTimer = null;
}

function scheduleQueueAutoDismiss() {
  clearQueueAutoDismiss();
  queueAutoDismissTimer = setTimeout(function () {
    queueAutoDismissTimer = null;
    if (batchBusy) return;
    batchJobs = [];
    renderSidebarQueue();
  }, QUEUE_AUTO_DISMISS_MS);
}

function teamPatients(override) {
  if (Array.isArray(override)) return override;
  if (typeof rt.getLabRepoBatchTeamPatients === 'function') {
    return rt.getLabRepoBatchTeamPatients() || [];
  }
  // Same team/sala filter as the sidebar — do not re-narrow to explicit assignments only
  // (that hid unassigned structural matches and looked like “patients disappeared”).
  if (typeof rt.getLabRepoBatchCensusPatients === 'function') {
    return rt.getLabRepoBatchCensusPatients() || [];
  }
  return patientsVisibleInSidebar() || [];
}

function batchConfirmLabel(selectedCount) {
  if (batchBusy) return 'Actualizando…';
  if (batchSinglePatientMode) return 'Actualizar';
  if (selectedCount > 0) return 'Actualizar · ' + selectedCount;
  return 'Actualizar';
}

function syncConfirmButtonLabel() {
  var btn = document.getElementById('lab-repo-batch-confirm');
  if (!btn || batchBusy) return;
  var selected = selectedLabRepoBatchRows(batchRows).length;
  btn.textContent = batchConfirmLabel(selected);
}

function renderBatchList() {
  var list = document.getElementById('lab-repo-batch-list');
  if (!list) return;
  drawLabRepoBatchList(list, batchRows, batchBusy);
}

function syncBatchCount() {
  var el = document.getElementById('lab-repo-batch-count');
  var selected = selectedLabRepoBatchRows(batchRows).length;
  var noReg = batchRows.filter(function (r) {
    return r && !r.hasRegistro;
  }).length;
  if (el) {
    var parts = [selected + ' seleccionado' + (selected === 1 ? '' : 's')];
    if (noReg) parts.push(noReg + ' sin registro');
    el.textContent = parts.join(' · ');
  }
  syncConfirmButtonLabel();
}

/**
 * Teal workbench §11c "Cargando labs": while the single-patient "Actualizar
 * labs" flow is fetching/parsing, show the K/Cr/BUN/Hb chemistry-grid
 * skeleton inline (never a full-screen spinner or a generic dots label).
 */
function setBatchProgress(_text, visible) {
  var el = document.getElementById('lab-repo-batch-progress');
  if (!el) return;
  el.hidden = !visible;
  drawLabRepoBatchProgress(el, visible);
}

function renderSidebarQueue() {
  paintLabRepoBatchQueue(batchQuiet ? [] : batchJobs, batchBusy);
}

function showSidebarQueue(jobs) {
  batchJobs = jobs || [];
  renderSidebarQueue();
}

function updateJobStatus(patientId, status) {
  batchJobs = setLabRepoBatchJobStatus(batchJobs, patientId, status);
  renderSidebarQueue();
}

function setBatchBusy(busy) {
  batchBusy = !!busy;
  var btn = document.getElementById('lab-repo-batch-confirm');
  var cancel = document.getElementById('lab-repo-batch-cancel');
  var selectAll = document.getElementById('lab-repo-batch-select-all');
  var selectActive = document.getElementById('lab-repo-batch-select-active');
  var selectNone = document.getElementById('lab-repo-batch-select-none');
  if (btn) {
    btn.disabled = busy;
    btn.setAttribute('aria-disabled', busy ? 'true' : 'false');
    btn.textContent = batchConfirmLabel(selectedLabRepoBatchRows(batchRows).length);
  }
  if (cancel) {
    cancel.textContent = busy ? 'Detener' : 'Cancelar';
  }
  if (selectAll) selectAll.disabled = busy;
  if (selectActive) selectActive.disabled = busy;
  if (selectNone) selectNone.disabled = busy;
  renderBatchList();
  renderSidebarQueue();
}

function onBatchListClick(e) {
  var t = e.target;
  if (!t || !t.classList || !t.classList.contains('lab-repo-batch-check')) return;
  if (batchBusy) return;
  var id = t.getAttribute('data-patient-id');
  batchRows = setLabRepoBatchRowSelected(batchRows, id, !!t.checked);
  syncBatchCount();
}

function wireBatchModalOnce() {
  var list = document.getElementById('lab-repo-batch-list');
  if (list && !list.dataset.wired) {
    list.dataset.wired = '1';
    list.addEventListener('change', onBatchListClick);
  }
  var dismiss = document.getElementById('lab-repo-batch-queue-dismiss');
  if (dismiss && !dismiss.dataset.wired) {
    dismiss.dataset.wired = '1';
    dismiss.addEventListener('click', dismissLabRepoBatchQueue);
  }
  var stopBtn = document.getElementById('lab-repo-batch-queue-stop');
  if (stopBtn && !stopBtn.dataset.wired) {
    stopBtn.dataset.wired = '1';
    stopBtn.addEventListener('click', function () {
      if (!batchBusy) return;
      batchAbort = true;
      rt.showToast('Deteniendo actualización…', 'info');
    });
  }
}

export function registerLabRepoBatchImportRuntime(ctx) {
  registerLabPanelRuntime(ctx);
}

export function dismissLabRepoBatchQueue() {
  if (batchBusy) {
    rt.showToast('Espera a que termine o pulsa Detener', 'info');
    return;
  }
  clearQueueAutoDismiss();
  batchJobs = [];
  renderSidebarQueue();
}

/** @param {object[]} [patients] explicit list (Interconsulta board); default = team/sidebar. */
export function openLabRepoBatchModal(patients) {
  var modal = document.getElementById('lab-repo-batch-modal');
  if (!modal) return;
  if (!window.electronAPI || typeof window.electronAPI.labRepoFetch !== 'function') {
    rt.showToast('Actualización masiva solo en la app de escritorio', 'warn');
    return;
  }
  requestSilentUpdateCheck();
  if (batchBusy) {
    batchQuiet = false;
    renderSidebarQueue();
    rt.showToast('Ya hay una actualización en curso. Mira la cola en la barra lateral', 'info');
    return;
  }

  wireBatchModalOnce();
  batchAbort = false;

  var teamRows = buildLabRepoBatchRows(teamPatients(patients), { defaultSelectWithRegistro: true });
  var teamWithReg = teamRows.filter(function (r) {
    return r && r.hasRegistro;
  }).length;
  var missingReg = activePatientMissingRegistroMessage(rt, teamWithReg);
  if (missingReg) {
    rt.showToast(missingReg, 'error');
    return;
  }

  var range = labRepoDefaultDateRange();
  var desdeEl = document.getElementById('lab-repo-batch-desde');
  var hastaEl = document.getElementById('lab-repo-batch-hasta');
  refreshRpcDateFields(modal);
  if (desdeEl && hastaEl) {
    desdeEl.value = labRepoToDateInputValue(range.desde);
    hastaEl.value = labRepoToDateInputValue(range.hasta);
    syncLabRepoDateField(desdeEl);
    syncLabRepoDateField(hastaEl);
  }

  var mode = resolveBatchOpenMode(teamRows, resolveActivePatientBatchRow(rt));
  batchSinglePatientMode = mode.singlePatientMode;
  batchRows = mode.rows;
  setBatchProgress('', false);
  setBatchBusy(false);
  syncBatchModalModeUi(batchSinglePatientMode, batchRows[0]);
  if (!batchSinglePatientMode) {
    renderBatchList();
    syncBatchCount();
  }

  modal.hidden = false;
  modal.classList.add('open');
  modal.setAttribute('aria-hidden', 'false');
}

export function closeLabRepoBatchModal() {
  if (batchBusy) {
    batchAbort = true;
    rt.showToast('Deteniendo actualización…', 'info');
    return;
  }
  hideBatchModal();
}

function hideBatchModal() {
  var modal = document.getElementById('lab-repo-batch-modal');
  if (!modal) return;
  modal.classList.remove('open');
  modal.setAttribute('aria-hidden', 'true');
  modal.hidden = true;
  setBatchProgress('', false);
}

export function labRepoBatchSelectAll() {
  if (batchBusy) return;
  batchRows = setAllSelectableLabRepoBatchRows(batchRows, true);
  renderBatchList();
  syncBatchCount();
}

export function labRepoBatchSelectActive() {
  if (batchBusy) return;
  var activeId =
    typeof rt.getActiveId === 'function' ? String(rt.getActiveId() || '') : '';
  batchRows = selectOnlyActiveLabRepoBatchRows(batchRows, activeId);
  renderBatchList();
  syncBatchCount();
}

export function labRepoBatchSelectNone() {
  if (batchBusy) return;
  batchRows = setAllSelectableLabRepoBatchRows(batchRows, false);
  renderBatchList();
  syncBatchCount();
}

function readBatchDateRange() {
  var desdeEl = document.getElementById('lab-repo-batch-desde');
  var hastaEl = document.getElementById('lab-repo-batch-hasta');
  if (!desdeEl || !hastaEl) return null;
  return labRepoFetchRangeFromDateInputs(desdeEl.value, hastaEl.value);
}

function validateBatchImportStart() {
  if (batchBusy) return null;
  var selected = selectedLabRepoBatchRows(batchRows);
  if (!selected.length) {
    rt.showToast('Selecciona al menos un paciente con registro', 'error');
    return null;
  }
  var range = readBatchDateRange();
  if (!range) {
    rt.showToast('Revisa el rango de fechas (Desde no puede ser posterior a Hasta)', 'error');
    return null;
  }
  if (!window.electronAPI || typeof window.electronAPI.labRepoFetch !== 'function') {
    rt.showToast('Actualización masiva solo en la app de escritorio', 'warn');
    return null;
  }
  return { selected: selected, range: range };
}

/** @returns the queue row status, set after the save from what really happened */
function applyFetchKindToTotals(kind, studies, errors, totals, row) {
  if (kind === 'connection') {
    totals.failed += 1;
    if (!batchQuiet) rt.showToast('No se pudo conectar al repositorio de laboratorio (revisa red hospital)', 'error');
    batchAbort = true;
  } else if (kind === 'empty') {
    totals.empty += 1;
  } else if (kind === 'error') {
    totals.failed += 1;
  } else {
    return applyStudyGroupToTotals(row, studies, errors, totals, rt);
  }
  return jobStatusFromFetchKind(kind);
}

async function fetchOneBatchPatient(row, range) {
  try {
    var res = await fetchLabRepoRange(row.registro, range);
    var studies = res.studies;
    var errors = res.errors;
    if (res.missingPortalUrl) {
      return { kind: 'missing-portal-url', studies: [], errors: [] };
    }
    return {
      kind: classifyLabRepoBatchFetch(studies, errors),
      studies: studies,
      errors: errors,
    };
  } catch (_unused) {
    void _unused;
    return { kind: 'throw', studies: [], errors: [] };
  }
}

async function runBatchFetches(selected, range) {
  var totals = { reviewTexts: [], importedPatients: 0, unchanged: 0, repeated: 0, empty: 0, failed: 0, quiet: batchQuiet };
  for (var i = 0; i < selected.length; i++) {
    if (batchAbort) break;
    var row = selected[i];
    updateJobStatus(row.id, 'running');
    setBatchProgress(
      'Consultando ' + row.nombre + ' (' + (i + 1) + '/' + selected.length + ')…',
      true
    );
    var one = await fetchOneBatchPatient(row, range);
    if (one.kind === 'missing-portal-url') {
      totals.failed += 1;
      updateJobStatus(row.id, 'error');
      if (!batchQuiet) {
        rt.showToast(LAB_PORTAL_URL_MISSING_MESSAGE, 'error');
        promptForLabPortalUrl();
      }
      batchAbort = true;
      break;
    }
    if (one.kind === 'throw') {
      totals.failed += 1;
      updateJobStatus(row.id, 'error');
      if (!batchQuiet) rt.showToast('Error al consultar el repositorio', 'error');
      batchAbort = true;
      break;
    }
    updateJobStatus(row.id, applyFetchKindToTotals(one.kind, one.studies, one.errors, totals, row));
  }
  if (batchAbort) {
    batchJobs = abortPendingLabRepoBatchJobs(batchJobs);
    renderSidebarQueue();
  }
  return totals;
}

function finishBatchRun(selected, totals, applied) {
  var skippedNoRegistro = batchRows.filter(function (r) {
    return r && !r.hasRegistro;
  }).length;
  var summary = formatLabRepoBatchSummaryToast({
    attempted: selected.length,
    importedPatients: applied.importedPatients,
    unchanged: totals.unchanged,
    repeated: totals.repeated,
    empty: totals.empty,
    skippedNoRegistro: skippedNoRegistro,
    failed: totals.failed,
    needsReview: totals.reviewTexts.length,
    aborted: batchAbort,
  });
  rt.showToast(summary, totals.failed || batchAbort ? 'warn' : 'ok');
}

export async function confirmLabRepoBatchImport() {
  var start = validateBatchImportStart();
  if (!start) return;

  clearQueueAutoDismiss();
  batchAbort = false;
  showSidebarQueue(buildLabRepoBatchJobs(start.selected));
  if (batchSinglePatientMode) {
    // Keep the modal open and show the chemistry-grid skeleton inline —
    // only one patient's values are refreshing, no need to hand off to the
    // sidebar dock (that stays for the multi-patient "Actualizando
    // pacientes" run).
    setBatchProgress('', true);
  } else {
    hideBatchModal();
  }
  setBatchBusy(true);
  try {
    var totals = await runBatchFetches(start.selected, start.range);
    // Each patient was saved as it arrived; only the ones needing review wait for the end.
    var applied = { needsReview: totals.reviewTexts.length > 0, importedPatients: totals.importedPatients };
    if (applied.needsReview) openBatchReviewPreview(totals.reviewTexts, rt);
    finishBatchRun(start.selected, totals, applied);
  } finally {
    batchBusy = false;
    batchAbort = false;
    setBatchBusy(false);
    setBatchProgress('', false);
    if (batchSinglePatientMode) hideBatchModal();
    renderSidebarQueue();
    scheduleQueueAutoDismiss();
  }
}

function tellQuietRun(totals) {
  var people = function (n) { return n + (n === 1 ? ' paciente' : ' pacientes'); };
  var waiting = totals.reviewTexts;
  if (totals.importedPatients) rt.showToast('Labs nuevos de ' + people(totals.importedPatients), 'success');
  if (waiting.length) showToast('Labs de ' + people(waiting.length) + ' por revisar antes de guardar', 'warn', {
    durationMs: 15000,
    action: { label: 'Revisar', onClick: function () { openBatchReviewPreview(waiting, rt); } },
  });
}

/**
 * Labs of every patient of the ward, with no window and without leaving the open patient.
 * @returns {Promise<boolean>} true when the portal answered for the whole ward
 */
export async function pullWardLabsInBackground() {
  if (batchBusy || !window.electronAPI || typeof window.electronAPI.labRepoFetch !== 'function') return false;
  var rows = selectedLabRepoBatchRows(buildLabRepoBatchRows(teamPatients(), { defaultSelectWithRegistro: true }));
  if (!rows.length) return false;
  var days = labRepoDefaultDateRange();
  var range = labRepoFetchRangeFromDateInputs(labRepoToDateInputValue(days.desde), labRepoToDateInputValue(days.hasta));
  wireBatchModalOnce(); // «Detener» must work if the user asks to see this run
  batchQuiet = batchBusy = true;
  batchAbort = batchSinglePatientMode = false;
  batchRows = rows;
  batchJobs = buildLabRepoBatchJobs(rows);
  try {
    var totals = await runBatchFetches(rows, range);
    if (batchQuiet) tellQuietRun(totals);
    else {
      if (totals.reviewTexts.length) openBatchReviewPreview(totals.reviewTexts, rt);
      finishBatchRun(rows, totals, totals);
    }
    return !batchAbort;
  } finally {
    batchBusy = false;
    batchAbort = false;
    setBatchProgress('', false);
    setBatchBusy(false);
    if (batchQuiet) batchJobs = [];
    batchQuiet = false;
    renderSidebarQueue();
    scheduleQueueAutoDismiss();
  }
}
