/**
 * Expediente inner-tab navigation (nota sub-tabs).
 */
import { isModeSala } from '../mode-features.mjs';
import { getNotes, getIndicaciones } from '../app-state.mjs';
import { invalidateEventualidadesPanel } from './eventualidades-panel.mjs';
import { invalidateEaPanelCache, refreshEaCopyFabVisibility } from './estado-actual-panel.mjs';
import { renderEstadoActualBar } from './soap-estado.mjs';
import {
  animateTabPanelEnter,
  initTabBarMotion,
  syncInnerTabIndicator,
  syncExpedienteSegmentIndicators,
  syncAllSubTabIndicators,
} from '../ui-tab-motion.mjs';
import {
  applyExpedientePaneLayout,
  consolidatedInnerTabButtonId,
  defaultGranularForConsolidatedTab,
  isClinicoCompositeVisible,
  shouldShowConsolidatedTab,
  migrateGranularInner,
  resetExpedientePaneLayoutCache,
  syncConsolidatedPaneVisibility,
  syncConsolidatedSegmentBars,
} from '../expediente-tabs.mjs';
import {
  openPatientDatosModal,
  openPatientDatosModalForPatient,
  wirePatientDatosModalOnce,
} from '../patient-datos-modal.mjs';
import {
  renderExpedienteGroupRow,
  wireGroupRowBreakpointResync,
} from './expediente-group-row-ui.mjs';
import { syncHeaderContext } from './header-context.mjs';
import { cancelDeferredIdleWork, scheduleAfterPaint } from '../deferred-work.mjs';
import { rt } from './app-tabs-runtime.mjs';
import { switchAppTab } from './app-tabs.mjs';
import { syncLabInnerVisibility } from './patient-dashboard/lab-inner.mjs';
import {
  cancelExpedienteWarm,
  warmExpedienteHeavyTabs,
  initExpedienteTabPreload,
  invalidateInnerTabRenderCache,
  renderGranularInnerTab,
  syncConsolidatedInnerTabButtons,
  isInnerTabContentFresh,
  isInnerTabPaintStale,
  isInnerTabRenderedForOtherPatient,
  granularMountIsEmpty,
  expedienteCompositeTab,
  syncInnerTabVisualOnly,
} from './expediente-inner-cache.mjs';

/** Tras cambiar Sala ↔ Interconsulta: remonta pestañas del expediente y repinta contenido. */
export function refreshExpedienteForAppModeChange() {
  cancelExpedienteWarm();
  cancelDeferredIdleWork();
  invalidateEaPanelCache();
  invalidateEventualidadesPanel();
  invalidateInnerTabRenderCache();
  var settings = rt.getSettings();
  var tab = migrateGranularInner(rt.getActiveInner() || "resumen", settings);
  if (tab !== rt.getActiveInner()) rt.setActiveInner(tab);
  resetExpedientePaneLayoutCache();
  renderInnerTabs();
  syncInnerTabVisualOnly();
}

/** Tras cambiar de paciente: repinta solo la pestaña interna activa (sin reset de layout). */
export function refreshExpedienteAfterPatientSelect(opts) {
  opts = opts || {};
  cancelExpedienteWarm();
  invalidateEaPanelCache();
  var settings = rt.getSettings();
  var tab = migrateGranularInner(rt.getActiveInner() || "resumen", settings);
  var forceRender = !!opts.patientChanged || granularMountIsEmpty(tab);
  if (forceRender || !isInnerTabContentFresh(tab, settings)) {
    renderGranularInnerTab(
      tab,
      forceRender ? { force: true, deferLabs: !!opts.patientChanged } : undefined
    );
  }
}

export function switchConsolidatedTab(compositeTab) {
  var settings = rt.getSettings();
  if (compositeTab === "clinico" && !isClinicoCompositeVisible(settings)) {
    compositeTab = "paciente";
  }
  var current = migrateGranularInner(rt.getActiveInner() || "resumen", settings);
  var currentComposite = consolidatedInnerTabButtonId(current, settings).replace(/^itab-/, "");
  var targetGranular = defaultGranularForConsolidatedTab(compositeTab, settings);
  if (currentComposite === compositeTab) {
    // Pendientes lives inside the Paciente composite: «Resumen» must still leave it.
    if ((compositeTab === "clinico" || compositeTab === "paciente") && current !== targetGranular) {
      switchInnerTab(targetGranular);
      return;
    }
    document.dispatchEvent(new Event('rpc:inner-tab'));
    syncConsolidatedInnerTabButtons(current, settings);
    syncConsolidatedPaneVisibility(current, settings);
    syncConsolidatedSegmentBars(current, settings);
    renderExpedienteGroupRow(current, settings);
    syncInnerTabIndicator(current, { consolidated: true, settings: settings });
    if (granularMountIsEmpty(current)) {
      renderGranularInnerTab(current, { force: true });
    }
    return;
  }
  switchInnerTab(targetGranular);
}

var EXPEDIENTE_INNER_TABS = {
  datos: 1,
  resumen: 1,
  notas: 1,
  indica: 1,
  tend: 1,
  cult: 1,
  listado: 1,
  todo: 1,
  historia: 1,
  estadoActual: 1,
  eventualidades: 1,
};

function isExpedienteInnerTab(tab) {
  return !!EXPEDIENTE_INNER_TABS[tab];
}

function ensureAppTabForInner(tab) {
  if (tab === 'tend' || tab === 'cult') {
    if (rt.getActiveAppTab() !== 'lab') switchAppTab('lab');
    return;
  }
  if (isExpedienteInnerTab(tab) && rt.getActiveAppTab() !== 'nota') {
    switchAppTab('nota');
  }
}

/**
 * A teammate's edit lands in the open nota / indicaciones form while the user types in it: a repaint
 * would swap the focused field for a new node and the keystrokes aimed at it would vanish. So write the
 * synced text straight into the other single-value fields and leave the focused one alone.
 */
export function syncNoteFormsInPlace() {
  var id = rt.getActiveId();
  var focused = document.activeElement;
  [['#note-form', 'updateNote', getNotes()[id]], ['#indica-form', 'updateIndica', getIndicaciones()[id]]].forEach(function (f) {
    if (!f[2]) return;
    document.querySelectorAll(f[0] + ' [data-oninput="' + f[1] + '"]').forEach(function (el) {
      var field = JSON.parse(el.getAttribute('data-oninput-args') || '[]')[0];
      var next = field && f[2][field];
      if (el !== focused && typeof next === 'string' && el.value !== next) el.value = next;
    });
  });
}

/**
 * The post-paint repaint must not replace a note / indicaciones form the user is already typing in
 * (see syncNoteFormsInPlace). The tab stays stale, so the next tab switch repaints it.
 */
function repaintUnlessTyping(tab, opts) {
  var el = document.activeElement;
  if (el && /^(INPUT|TEXTAREA)$/.test(el.tagName) && el.closest('#note-form, #indica-form')) {
    syncNoteFormsInPlace();
    return;
  }
  renderGranularInnerTab(tab, opts);
}

function scheduleInnerTabPaint(tab, settings, opts, prevInner, prevComposite, nextComposite) {
  var mountNeedsRender = granularMountIsEmpty(tab);
  var needsContentRender =
    mountNeedsRender ||
    ((prevInner !== tab || opts.forceRender) &&
      (opts.forceRender || !isInnerTabContentFresh(tab, settings))) ||
    // Same tab tapped again: a pull may have changed its data while its repaint was cancelled.
    (prevInner === tab && isInnerTabPaintStale(tab, settings));
  if (needsContentRender) {
    var targetTab = tab;
    var forceRender = !!opts.forceRender || mountNeedsRender;
    if (prevInner !== tab && prevComposite !== nextComposite) {
      var panelEl = document.getElementById(
        'itab-content-' + consolidatedInnerTabButtonId(tab, settings).replace(/^itab-/, '')
      );
      animateTabPanelEnter(panelEl);
    }
    if (prevInner !== tab) {
      syncExpedienteSegmentIndicators(settings, tab);
    }
    // Never let the pane paint the previous patient's rows, even for one frame.
    if (isInnerTabRenderedForOtherPatient(targetTab, settings)) {
      renderGranularInnerTab(targetTab, { force: true });
      syncInnerTabIndicator(targetTab, { consolidated: true, settings: settings });
      return;
    }
    scheduleAfterPaint(function () {
      if (migrateGranularInner(rt.getActiveInner() || 'resumen', settings) !== targetTab) return;
      repaintUnlessTyping(targetTab, forceRender ? { force: true } : undefined);
      syncExpedienteSegmentIndicators(settings, targetTab);
      syncInnerTabIndicator(targetTab, { consolidated: true, settings: settings });
    });
    return;
  }
  if (prevInner !== tab) {
    syncExpedienteSegmentIndicators(settings, tab);
    if (tab === 'estadoActual') refreshEaCopyFabVisibility();
    if (!mountNeedsRender) return;
  } else if (!mountNeedsRender) {
    return;
  }
  invalidateInnerTabRenderCache(tab);
  scheduleAfterPaint(function () {
    if (migrateGranularInner(rt.getActiveInner() || 'resumen', settings) !== tab) return;
    repaintUnlessTyping(tab, { force: true });
    syncExpedienteSegmentIndicators(settings, tab);
  });
}

function openDatosModalFromNavigation(opts) {
  if (opts.datosPatientId != null && opts.datosPatientId !== '') {
    openPatientDatosModalForPatient(opts.datosPatientId);
  } else {
    openPatientDatosModal();
  }
}

export function switchInnerTab(tab, opts) {
  opts = opts || {};
  cancelExpedienteWarm();
  cancelDeferredIdleWork();
  var settings = rt.getSettings();
  if (tab === 'datos') {
    openDatosModalFromNavigation(opts);
    return;
  }
  tab = migrateGranularInner(tab, settings);
  var prevInner = migrateGranularInner(rt.getActiveInner() || 'resumen', settings);
  var prevComposite = expedienteCompositeTab(prevInner, settings);
  var nextComposite = expedienteCompositeTab(tab, settings);
  ensureAppTabForInner(tab);
  document.dispatchEvent(new Event('rpc:inner-tab')); // a page over the patient (Historia, Documentos) gives its place back
  rt.setActiveInner(tab);
  syncLabInnerVisibility();
  syncConsolidatedInnerTabButtons(tab, settings);
  syncConsolidatedPaneVisibility(tab, settings, opts);
  syncConsolidatedSegmentBars(tab, settings);
  renderExpedienteGroupRow(tab, settings);
  syncHeaderContext(rt);
  if (granularMountIsEmpty(tab)) {
    opts.forceRender = true;
    invalidateInnerTabRenderCache(tab);
  }
  scheduleInnerTabPaint(tab, settings, opts, prevInner, prevComposite, nextComposite);
  if (prevInner !== tab && isModeSala(settings) && (tab === 'estadoActual' || tab === 'tend')) {
    warmExpedienteHeavyTabs();
  }
  syncInnerTabIndicator(tab, { consolidated: true, settings: settings });
  refreshEaCopyFabVisibility();
}

export function renderInnerTabs() {
  var settings = rt.getSettings();
  function setOrder(id, order) {
    var el = document.getElementById(id);
    if (el) el.style.order = String(order);
  }
  resetExpedientePaneLayoutCache();
  document.querySelectorAll(".exp-consolidated-tab").forEach(function (el) {
    el.style.display = shouldShowConsolidatedTab(el.id, settings) ? "" : "none";
  });
  applyExpedientePaneLayout(settings);

  var showClinico = shouldShowConsolidatedTab("itab-clinico", settings);
  var clinicoPane = document.getElementById("itab-content-clinico");
  if (clinicoPane) clinicoPane.hidden = !showClinico;
  var order = 1;
  setOrder("itab-paciente", order++);
  if (showClinico) setOrder("itab-clinico", order++);
  if (shouldShowConsolidatedTab("itab-salida", settings)) setOrder("itab-salida", order++);
  wirePatientDatosModalOnce();
  wireGroupRowBreakpointResync(syncInnerTabVisualOnly);
  var activeInner = migrateGranularInner(rt.getActiveInner() || "resumen", settings);
  if (activeInner !== rt.getActiveInner()) rt.setActiveInner(activeInner);
  syncInnerTabVisualOnly();
  invalidateInnerTabRenderCache();
  renderGranularInnerTab(activeInner, { force: true });

  renderEstadoActualBar();
  var active = migrateGranularInner(rt.getActiveInner() || "resumen", settings);
  syncInnerTabIndicator(active, { consolidated: true, settings: settings });
  syncAllSubTabIndicators();
  initExpedienteTabPreload();
}

export function getActiveInnerTab() {
  var v = rt.getActiveInner();
  return v || null;
}

export const windowHandlers = {
  switchAppTab,
  switchInnerTab,
  switchConsolidatedTab,
  initTabBarMotion,
  renderInnerTabs,
  getActiveInnerTab,
  refreshExpedienteForAppModeChange,
};
