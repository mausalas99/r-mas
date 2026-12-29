import { getPatients, persistClinicalState } from '../app-state.mjs';
import { syncSalaView } from './sala-view-variants.mjs';
import { syncHeaderContext } from './header-context.mjs';
import { clearMedInput } from './medications.mjs';
import { stashMedPharmPasteForPatient } from './med-pharm-profile-panel.mjs';
import { stashVpoForPatient } from './vpo.mjs';
import { cancelDeferredIdleWork, scheduleTrailing } from '../deferred-work.mjs';
import { isModeSala } from '../mode-features.mjs';
import { migrateGranularInner } from '../expediente-tabs.mjs';
import { canDeletePatientChart } from '../patient-delete-auth.mjs';
import {
  clinicalSessionContext,
  getClinicalScopeContextForEvaluate,
  refreshGuardiaCensusFromDb,
} from '../clinical-access-runtime.mjs';
import { evaluateClinicalScope } from '../clinico-access.mjs';
import { getUiDensity } from './chrome.mjs';
import {
  commitPatientDeletes,
  formatPatientDeleteSummary,
} from './sync-apply/patient-delete-batch.mjs';
import {
  exitPatientBulkSelectMode,
  getPatientBulkSelectedIds,
  isPatientBulkSelectMode,
  togglePatientBulkSelected,
} from './patients-bulk-select.mjs';
import { rt } from './patients-runtime-state.mjs';
import { patientsBridge } from './patients-bridge.mjs';
import { patchPatientListActiveHighlight } from './patients-list.mjs';
import { animateEl, scrollBehavior } from '../ui-motion.mjs';
import { scrollActiveRondaCardIntoView } from './patients-round.mjs';
import { syncPatientBulkBar } from './patients-bulk-bar.mjs';
import { requestSilentUpdateCheck } from './platform/updater/silent-check.mjs';
import { writeLastSelectedPatientId } from './patients-default-id.mjs';
import { openConfirm } from './workbench/confirm.mjs';

/** @param {string} iso */
function formatIncomingEffectiveLabel(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso || '');
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * @param {string|number} id
 * @returns {boolean} true when chart open should be blocked
 */
function blockIncomingPreviewChartOpen(id) {
  if (!clinicalSessionContext.user) return false;
  const patient = getPatients().find((p) => p && String(p.id) === String(id));
  const mapped = patient
    ? {
        id: String(patient.id),
        service: String(patient.servicio || patient.area || ''),
        sub_area: String(patient.area || ''),
        interconsult_type: patient.interconsult_type,
      }
    : { id: String(id) };
  const guardia = clinicalSessionContext.guardiasMap.get(String(id)) || null;
  const scope = evaluateClinicalScope(
    clinicalSessionContext.user,
    mapped,
    guardia,
    getClinicalScopeContextForEvaluate()
  );
  if (!scope.writable && scope.incomingPreview) {
    const assignment = (getClinicalScopeContextForEvaluate().assignments || []).find(
      (a) => String(a.patient_id) === String(id)
    );
    const when = formatIncomingEffectiveLabel(
      String(assignment?.effective_at || '')
    );
    rt.showToast(`Disponible el ${when}`, 'info');
    return true;
  }
  return false;
}

/**
 * @param {string|number} id
 * @param {{ bypassIncomingBlock?: boolean }} [opts]
 */
export function selectPatient(id, opts) {
  if (id == null || id === '') return;
  opts = opts || {};
  if (isPatientBulkSelectMode()) {
    togglePatientBulkSelected(id);
    patientsBridge.renderPatientList({ silent: true, force: true });
    syncPatientBulkBar();
    return;
  }
  try {
    if (!opts.bypassIncomingBlock && blockIncomingPreviewChartOpen(id)) return;
    selectPatientCore(id);
  } catch (err) {
    console.error('[R+] selectPatient:', err && err.message ? err.message : err);
  }
}

function stashPatientDraftsOnChange(prevId) {
  if (prevId == null || prevId === '') return;
  clearMedInput();
  stashMedPharmPasteForPatient(prevId);
  stashVpoForPatient(prevId);
}

function showPatientViewShell() {
  var emptyState = document.getElementById('empty-state');
  var patientView = document.getElementById('patient-view');
  if (emptyState) emptyState.style.display = 'none';
  if (patientView) patientView.style.display = 'flex';
}

function switchInnerToResumen() {
  if (getUiDensity() === 'normal') {
    rt.setActiveInner('resumen');
    rt.syncInnerTabVisualOnly();
  } else {
    rt.switchInnerTab('resumen');
  }
}

function applyInnerTabOnSamePatient(settings, inner) {
  if (isModeSala(settings) && (inner === 'notas' || inner === 'indica' || !inner)) {
    switchInnerToResumen();
    inner = 'resumen';
  } else if (!isModeSala(settings) && inner === 'listado') {
    switchInnerToResumen();
    inner = 'resumen';
  }
}

function migrateInnerOnPatientChange(inner, settings) {
  var migrated = migrateGranularInner(inner || 'resumen', settings);
  if (migrated !== inner) {
    rt.setActiveInner(migrated);
    return migrated;
  }
  return inner;
}

function scrollLabOutputIntoView() {
  var labOutput = document.getElementById('lab-output-section');
  if (!labOutput || labOutput.style.display === 'none') return;
  window.setTimeout(function () {
    try {
      labOutput.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
    } catch {
      labOutput.scrollIntoView(true);
    }
  }, 0);
}

function labInputValue() {
  var ta = document.getElementById('lab-input');
  return ta ? ta.value : '';
}

/** Clear the paste box only on a hand-picked switch whose box text is still the
 * text it held at the click. A background switch (sidebar re-render, Nube team
 * assign landing late) or text pasted after the switch must survive — else the
 * next SOME report is wiped before «Procesar». */
function handleLabTabAfterPatientChange(ctx) {
  if (!ctx.wasOnLab || !ctx.patientChanged) return false;
  var keepInput = !ctx.byHand || labInputValue() !== ctx.labInputAtSelect;
  rt.limpiarReporte({ keepInput: keepInput });
  rt.renderLabHistoryPanel();
  rt.switchAppTab('lab');
  scrollLabOutputIntoView();
  return true;
}

function inputPending() {
  var sched = typeof navigator !== 'undefined' ? navigator.scheduling : null;
  return !!(sched && typeof sched.isInputPending === 'function' && sched.isInputPending());
}

/** True while the user has a text field open inside the chart (a note, an
 * inline eventualidad edit, …) — a background repaint must never yank the
 * DOM out from under an in-progress, unsaved keystroke. */
function hasFocusedEditableInPatientView() {
  var el = typeof document !== 'undefined' ? document.activeElement : null;
  if (!el) return false;
  var tag = el.tagName;
  if (tag !== 'INPUT' && tag !== 'TEXTAREA' && !el.isContentEditable) return false;
  var patientView = document.getElementById('patient-view');
  return !!(patientView && patientView.contains(el));
}

/**
 * Re-paint the currently open patient's chart in place — no navigation, no
 * bulk-select or incoming-scope checks (this must never fire as a side
 * effect of a background cloud pull). For when that patient's own data just
 * changed underneath the screen already showing it (e.g. a phone synced new
 * signos/eventualidades) — same repaint a patient switch already does,
 * without leaving the chart. Cheap to call even when nothing changed: the
 * inner-tab render cache no-ops unless the pulled data actually touched
 * what's on screen.
 */
var repaintAfterBlurArmed = false;

/** The repaint skipped for a focused field is owed, not dropped: run it once focus leaves.
 * The delay lets a click that caused the blur finish before the DOM is replaced. */
function repaintAfterBlur() {
  if (repaintAfterBlurArmed || typeof document === 'undefined') return;
  repaintAfterBlurArmed = true;
  document.addEventListener(
    'focusout',
    function () {
      repaintAfterBlurArmed = false;
      setTimeout(refreshActivePatientViewIfOpen, 400);
    },
    { once: true, capture: true }
  );
}

/** Datos is a modal, not the active inner tab: the chart repaint below never reaches it.
 * A pull must redraw it too, or a teammate's edit stays hidden until the modal is reopened. */
function refreshOpenDatosModal() {
  var backdrop = document.getElementById('exp-datos-modal-backdrop');
  var wrap = document.getElementById('patient-data-form');
  if (!backdrop || !wrap || !backdrop.classList.contains('open')) return;
  rt.renderPatientDataPane(wrap.dataset.patientId);
  if (wrap.contains(document.activeElement)) repaintAfterBlur();
}

export function refreshActivePatientViewIfOpen() {
  var id = rt.getActiveId();
  if (id == null || id === '') return;
  refreshOpenDatosModal();
  if (hasFocusedEditableInPatientView()) {
    import('./expediente-navigation.mjs').then(function (m) { m.syncNoteFormsInPlace(); });
    repaintAfterBlur();
    return;
  }
  scheduleSelectedPatientChart(id, {
    patientChanged: false,
    prevId: id,
    wasOnLab: rt.getActiveAppTab() === 'lab',
    appTab: rt.getActiveAppTab(),
  });
}

function scheduleSelectedPatientChart(id, ctx) {
  cancelDeferredIdleWork();
  scheduleTrailing(function () {
    if (String(rt.getActiveId() || '') !== String(id)) return;
    if (inputPending()) {
      scheduleSelectedPatientChart(id, ctx);
      return;
    }
    paintSelectedPatientChart(id, ctx);
  }, 0); // no wait: clicks show labs at once; inputPending() still yields to arrow bursts
}

/**
 * Heavy chart work after census arrows have paused.
 * Bails if arrows already moved on to another patient.
 * Persist waits until here so a labHistory clone cannot overlap the cold Resumen.
 */
function paintSelectedPatientChart(id, ctx) {
  if (String(rt.getActiveId() || '') !== String(id)) return;
  rt.refreshExpedienteAfterPatientSelect({ patientChanged: ctx.patientChanged });
  if (ctx.appTab === 'lab') rt.renderLabHistoryPanel();
  if (ctx.appTab === 'med') rt.renderMedRecetaPanel();
  handleLabTabAfterPatientChange(ctx);
  rt.refreshTendenciasOrCultivosPanel();
  if (rt.getActiveId()) {
    requestAnimationFrame(function () {
      if (String(rt.getActiveId() || '') !== String(id)) return;
      scrollActiveRondaCardIntoView();
    });
  }
  requestSilentUpdateCheck();
  if (ctx.patientChanged && ctx.prevId != null && ctx.prevId !== '') persistClinicalState();
}

function selectPatientCore(id) {
  var prevId = rt.getActiveId();
  var wasOnLab = rt.getActiveAppTab() === 'lab';
  var appTab = rt.getActiveAppTab();
  var patientChanged = String(prevId ?? '') !== String(id);
  if (patientChanged) {
    stashPatientDraftsOnChange(prevId);
    rt.invalidateInnerTabRenderCache();
  }
  rt.setActiveId(id);
  // The chart repaint below waits 120 ms; old patient's labs must not show meanwhile.
  if (patientChanged) rt.dropOtherPatientsLabOutput();
  writeLastSelectedPatientId(id);
  queueMicrotask(syncSalaView);
  if (!patientChanged || !patchPatientListActiveHighlight(id)) {
    patientsBridge.renderPatientList();
  }
  showPatientViewShell();
  // The new chart rises from 20 % to full in 180 ms. The old one leaves at once: two patients never show together.
  var ev = typeof window !== 'undefined' ? window.event : null;
  var byKey = !!(ev && ev.type === 'keydown'); // arrow-key walk: no dim, a click keeps it
  if (patientChanged && prevId != null && prevId !== '' && !byKey) {
    animateEl(document.getElementById('patient-view'), [{ opacity: 0.2 }, { opacity: 1 }], 180);
  }
  rt.renderEstadoActualButton();
  syncHeaderContext(rt);
  var settings = rt.getSettings();
  var inner = rt.getActiveInner();
  if (patientChanged) {
    inner = migrateInnerOnPatientChange(inner, settings);
    document.dispatchEvent(new Event('rpc:patient-changed')); // an open Historia or Documentos follows
  } else {
    applyInnerTabOnSamePatient(settings, inner);
  }
  rt.syncInnerTabVisualOnly();
  scheduleSelectedPatientChart(id, {
    patientChanged: patientChanged,
    prevId: prevId,
    wasOnLab: wasOnLab,
    appTab: appTab,
    // Synchronous inside a trusted click/key → the user picked this patient.
    byHand: !!(typeof window !== 'undefined' && window.event && window.event.isTrusted),
    labInputAtSelect: labInputValue(),
  });
}

function showEmptyPatientShell() {
  var pv = document.getElementById('patient-view');
  var es = document.getElementById('empty-state');
  if (pv) pv.style.display = 'none';
  if (es) es.style.display = 'flex';
  rt.syncWorkContextChrome();
}

function afterPatientDeletesCommitted(summary, auditLabel) {
  persistClinicalState({ immediate: true });
  rt.addAuditEntry('patient-delete', 'ok', summary.ok || 0, auditLabel || '');
  // Deleting a chart can orphan its guardia handoffs; refresh so the orphan strip shows them.
  void refreshGuardiaCensusFromDb(null);
  patientsBridge.renderPatientList();
  syncPatientBulkBar();
  var msg = formatPatientDeleteSummary(summary);
  if (msg && typeof rt.showToast === 'function') {
    var kind = summary.failed ? 'warn' : 'success';
    rt.showToast(msg, kind);
  }
  if (rt.getActiveId()) patientsBridge.selectPatient(rt.getActiveId());
  else showEmptyPatientShell();
}

var isWardDesktop = function () { return !!document.getElementById('ward-nav'); };

/** Undo point, then the delete. */
function deleteNow(ids, label) {
  if (typeof rt.pushUndoSnapshot === 'function') rt.pushUndoSnapshot(label);
  return commitPatientDeletes(ids);
}

/**
 * R+ desktop only: ask why they leave, save the archive record, then delete.
 * @returns {Promise<object|null>} delete summary, or null when stopped (cancelled, or the save failed)
 */
async function wardDelete(ids, title, many, commit) {
  var mod = await import('./ward/archivo-salida.mjs');
  return mod.askArchiveThenDelete({ ids: ids, title: title, many: many, commit: commit });
}

export async function deletePatient(id, e) {
  e.stopPropagation();
  if (isPatientBulkSelectMode()) {
    togglePatientBulkSelected(id);
    patientsBridge.renderPatientList({ silent: true, force: true });
    syncPatientBulkBar();
    return;
  }
  var target = getPatients().find(function (p) {
    return p.id === id;
  });
  if (!target) return;
  if (
    !canDeletePatientChart(
      clinicalSessionContext.user,
      id,
      getClinicalScopeContextForEvaluate()
    )
  ) {
    if (typeof rt.showToast === 'function') {
      rt.showToast('Solo puedes eliminar pacientes de tu equipo (Admin/R4: todos).', 'warn');
    }
    return;
  }
  var name = target.nombre || target.registro || 'este paciente';
  var label = 'Eliminar ' + (target.nombre || 'paciente');
  var summary;
  if (isWardDesktop()) {
    summary = await wardDelete([id], '¿Eliminar a ' + name + '?', false, function () { return deleteNow([id], label); });
    if (!summary) return;
  } else {
    var answer = await openConfirm({
      weight: 'destructive',
      title: '¿Eliminar a ' + name + '?',
      message: 'Se borran su expediente, labs, notas y pendientes de este equipo.',
      confirmLabel: 'Eliminar',
    });
    if (answer !== 'confirm') return;
    summary = await deleteNow([id], label);
  }
  afterPatientDeletesCommitted(
    summary,
    target.registro || target.nombre || ''
  );
}

export async function confirmBulkDeletePatients() {
  var ids = getPatientBulkSelectedIds();
  if (!ids.length) {
    if (typeof rt.showToast === 'function') rt.showToast('Selecciona al menos un paciente', 'info');
    return;
  }
  var scope = getClinicalScopeContextForEvaluate();
  var user = clinicalSessionContext.user;
  var allowed = ids.filter(function (pid) {
    return canDeletePatientChart(user, pid, scope);
  });
  var skipped = ids.length - allowed.length;
  if (!allowed.length) {
    if (typeof rt.showToast === 'function') {
      rt.showToast('Solo puedes eliminar pacientes de tu equipo (Admin/R4: todos).', 'warn');
    }
    return;
  }
  var n = allowed.length;
  // Owner 2026-12-09: bulk delete asks first, with the same confirm as the card × (W-01).
  var bulkTitle = n === 1 ? '¿Eliminar 1 paciente?' : '¿Eliminar ' + n + ' pacientes?';
  var bulkLabel = 'Eliminar ' + n + ' pacientes';
  var summary;
  if (isWardDesktop()) {
    summary = await wardDelete(allowed, bulkTitle, n > 1, function () { return deleteNow(allowed, bulkLabel); });
    if (!summary) return;
  } else {
    var answer = await openConfirm({
      weight: 'destructive',
      title: bulkTitle,
      message:
        (n === 1 ? 'Se borran su expediente' : 'Se borran sus expedientes') + ', labs, notas y pendientes de este equipo.',
      confirmLabel: 'Eliminar',
    });
    if (answer !== 'confirm') return;
    summary = await deleteNow(allowed, bulkLabel);
  }
  exitPatientBulkSelectMode();
  afterPatientDeletesCommitted(summary, n + ' pacientes');
  if (skipped > 0 && typeof rt.showToast === 'function') {
    rt.showToast(
      skipped === 1
        ? '1 paciente de otro equipo no se eliminó.'
        : skipped + ' pacientes de otro equipo no se eliminaron.',
      'warn'
    );
  }
}
