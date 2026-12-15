// Lab panel — workbench: limpiar, enviar, bulk paste storage
import { removeFaded } from '../ui-motion.mjs';
import { closeLabSomeTablesModal } from './lab-some-tables-modal.mjs';
import { closeLabPasteModal } from './lab-paste-modal.mjs';
import {
  LAB_BULK_PATIENT_SEPARATOR,
  unknownLabRowsWarning,
} from '../lab-bulk-paste.mjs';
import { sortLabHistoryChronological, normalizeFechaLabHistory } from '../tend-core.mjs';
import { labLinesToClipboardPayload, stripLabCalcLines } from '../lab-clipboard.mjs';
import { getPatients, getNotes, persistClinicalState } from '../app-state.mjs';
import { rt } from './lab-panel-runtime-state.mjs';
import { labPanelBridge } from './lab-panel-bridge.mjs';
import {
  renderLabHistoryPanel,
  maybeShowLabHistoryForActivePatient,
  clearLabOutputDom,
} from './lab-panel-history.mjs';
import { pushLabHistory, finalizeLabHistoryImport, fillPlaceholderNameFromLab } from './lab-panel-workbench-store.mjs';
import { bumpLabHistoryRevision } from '../lab-history-cache.mjs';
import {
  filterProcessableBulkBlocks,
  storeProcessableBulkBlocks,
  toastNoMatchingPatients,
  resolveBulkDisplayPick,
  applyBulkLabPatientSwitch,
  syncBulkLabHistorySelection,
  showBulkLabPasteSummaryToast,
  notifyTourAfterBulkLabStore,
  isMultiBulkLabPaste,
} from './lab-panel-workbench-finalize.mjs';
import { stampDocUpdatedAt } from '../patient-merge.mjs';
import { scheduleCloudSyncPush } from './cloud-sync/mutate-bridge.mjs';

function clearLabInputAfterSuccessfulParse() {
  var ta = document.getElementById('lab-input');
  if (!ta) return;
  ta.value = '';
  try {
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (_e) { void _e; }
}

/** @param {{ keepInput?: boolean }} [opts] */
export function limpiarReporte(opts) {
  if (!(opts && opts.keepInput)) document.getElementById('lab-input').value = '';
  clearLabOutputDom();
  labPanelBridge.setActiveLab(null);
  closeLabSomeTablesModal();
  maybeShowLabHistoryForActivePatient({ forceReload: true });
}

/**
 * @param {{ title?: string, onPick?: (patientId: string) => void }} [opts]
 */
function openLabPatientPicker(opts) {
  var options = opts && typeof opts === 'object' ? opts : {};
  var onPick =
    typeof options.onPick === 'function'
      ? options.onPick
      : function () {
          enviarLabsANota();
        };
  var titleText = String(options.title || '¿A qué paciente enviar los labs?');
  var overlay = document.createElement('div');
  overlay.id = 'lab-picker-overlay';
  overlay.className = 'lab-conflict-backdrop';
  var box = document.createElement('div');
  box.className = 'lab-conflict-modal material-glass wb-modal';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', titleText);
  function close() {
    document.removeEventListener('keydown', onKey);
    removeFaded(overlay);
  }
  function onKey(ev) { if (ev.key === 'Escape') close(); }
  document.addEventListener('keydown', onKey);
  var head = document.createElement('header');
  head.className = 'wb-modal-head';
  var title = document.createElement('h3');
  title.className = 'wb-modal-title';
  title.textContent = titleText;
  var x = document.createElement('button');
  x.type = 'button';
  x.className = 'wb-btn wb-btn-ghost wb-btn-icon wb-modal-close';
  x.setAttribute('aria-label', 'Cerrar');
  x.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  x.onclick = close;
  head.append(title, x);
  var body = document.createElement('div');
  body.className = 'wb-modal-body lab-picker-list';
  getPatients().forEach(function (p) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'wb-btn wb-btn-secondary';
    btn.textContent = p.nombre + (p.registro ? '  •  ' + p.registro : '');
    btn.title = btn.textContent;
    btn.onclick = function () {
      close();
      rt.selectPatient(p.id);
      onPick(p.id);
    };
    body.appendChild(btn);
  });
  box.append(head, body);
  overlay.appendChild(box);
  overlay.onclick = function (e) { if (e.target === overlay) close(); };
  document.body.appendChild(overlay);
}

async function copiarLabsAlPortapapeles() {
  var activeLab = labPanelBridge.getActiveLab();
  if (!activeLab || !activeLab.resLabs || !activeLab.resLabs.length) {
    rt.showToast('No hay resultados procesados', 'error'); return;
  }
  var payload = labLinesToClipboardPayload(stripLabCalcLines(buildLabLines()));
  var ok = await rt.copyToClipboardSafe(payload.text, payload.html);
  rt.showToast(
    ok ? 'Labs copiados al portapapeles' : 'Error al copiar al portapapeles',
    ok ? 'success' : 'error'
  );
}

export function enviarLabsANota() {
  var activeLab = labPanelBridge.getActiveLab();
  if (!activeLab || !activeLab.resLabs || !activeLab.resLabs.length) {
    rt.showToast('No hay resultados procesados', 'error'); return;
  }
  if (!rt.getActiveId()) {
    if (!getPatients().length) { rt.showToast('Agrega un paciente primero', 'error'); return; }
    if (getPatients().length === 1) { rt.selectPatient(getPatients()[0].id); }
    else { openLabPatientPicker(); return; }
  }
  checkStudiosAndInsertLabs();
}

// ── Multilab ──────────────────────────────────────────────────────
function buildLabLines() {
  var lines = [];
  var prefs = rt.getLabOutputPrefs();
  var activeLab = labPanelBridge.getActiveLab();
  if (activeLab && activeLab.patient) {
    var raw = activeLab.patient.fecha || '';
    var fechaDm = normalizeFechaLabHistory(raw) || String(raw).trim();
    if (fechaDm === 'Anterior') fechaDm = '';
    if (!fechaDm && raw) {
      var mesesMap = {ene:'01',feb:'02',mar:'03',abr:'04',may:'05',jun:'06',jul:'07',ago:'08',sep:'09',oct:'10',nov:'11',dic:'12',jan:'01',apr:'04',aug:'08',dec:'12'};
      var mFechaLab = raw.trim().match(/([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4})/);
      var monNum = mFechaLab && mesesMap[mFechaLab[1].toLowerCase().slice(0, 3)];
      if (monNum) fechaDm = mFechaLab[2].padStart(2, '0') + '/' + monNum + '/' + mFechaLab[3];
    }
    if (fechaDm) {
      lines.push(fechaDm.length >= 5 && fechaDm.indexOf('/') !== -1 ? fechaDm.slice(0, 5) : fechaDm);
    }
  }
  var dayGroups = activeLab.dayGroups;
  if (dayGroups && dayGroups.length > 1) {
    dayGroups.forEach(function(group) {
      var hora = String(group.hora || '').trim();
      var tipo = String(group.tipoLabel || '').trim();
      lines.push([hora, tipo === 'Labs' ? '' : tipo].filter(Boolean).join(' · ') || 'Envío');
      var bhExtDone = false;
      (group.resLabs || []).forEach(function(entry) {
        if (prefs.hideGasoAdvInterp && rt.isGasoInterpretacionResLabChunk(entry)) return;
        if (rt.isCitoquimInterpretacionResLabChunk && rt.isCitoquimInterpretacionResLabChunk(entry)) return;
        if (rt.isAscitisInterpretacionResLabChunk(entry)) return;
        entry.split(/\r?\n/).forEach(function(subline) {
          var cleaned = subline.replace(/\t/g, ' ').replace(/  +/g, ' ').trim();
          if (cleaned) lines.push(cleaned);
        });
        if (prefs.showBhExtendedLine && !bhExtDone && group.bhExtras && rt.isBhMainResLabChunk(entry)) {
          var extPlain = rt.formatBhExtendedTabLine(group.bhExtras, group.sourceText);
          if (extPlain) {
            extPlain.split(/\r?\n/).forEach(function(subline) {
              var cleanedExt = subline.replace(/\t/g, ' ').replace(/  +/g, ' ').trim();
              if (cleanedExt) lines.push(cleanedExt);
            });
            bhExtDone = true;
          }
        }
      });
      lines.push('');
    });
  } else {
    var bhExtDone = false;
    activeLab.resLabs.forEach(function(entry) {
      if (prefs.hideGasoAdvInterp && rt.isGasoInterpretacionResLabChunk(entry)) return;
      if (rt.isCitoquimInterpretacionResLabChunk && rt.isCitoquimInterpretacionResLabChunk(entry)) return;
      if (rt.isAscitisInterpretacionResLabChunk(entry)) return;
      entry.split(/\r?\n/).forEach(function(subline) {
        var cleaned = subline.replace(/\t/g, ' ').replace(/  +/g, ' ').trim();
        if (cleaned) lines.push(cleaned);
      });
      if (prefs.showBhExtendedLine && !bhExtDone && activeLab.bhExtras && rt.isBhMainResLabChunk(entry)) {
        var extPlain = rt.formatBhExtendedTabLine(activeLab.bhExtras, activeLab.sourceText);
        if (extPlain) {
          extPlain.split(/\r?\n/).forEach(function(subline) {
            var cleanedExt = subline.replace(/\t/g, ' ').replace(/  +/g, ' ').trim();
            if (cleanedExt) lines.push(cleanedExt);
          });
          bhExtDone = true;
        }
      }
    });
  }
  return lines;
}


function checkStudiosAndInsertLabs() {
  var lines = buildLabLines();
  var history = sortLabHistoryChronological(rt.ensureParsedLabHistory(rt.getActiveId()));
  var recentDate = history.length ? rt.buildLabSetDateLine(history[0]) : '';
  if (!history.length) {
    insertLabsAsRecent(lines);
  } else {
    showLabConflictModal(lines, recentDate);
  }
}


export function insertLabPatientSeparator() {
  var ta = document.getElementById('lab-input');
  if (!ta) return;
  var val = ta.value;
  var start = typeof ta.selectionStart === 'number' ? ta.selectionStart : val.length;
  var end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : start;
  var before = val.slice(0, start);
  var after = val.slice(end);
  var insert = LAB_BULK_PATIENT_SEPARATOR;
  if (before && !before.endsWith('\n')) insert = '\n' + insert;
  insert += '\n';
  ta.value = before + insert + after;
  var pos = before.length + insert.length;
  ta.focus();
  ta.setSelectionRange(pos, pos);
}


/**
 * Alinea el paciente activo con el expediente del reporte pegado.
 * @see docs/superpowers/specs/2026-05-03-lab-auto-switch-active-patient-design.md
 * @returns {{ shouldAutoStore: boolean }}
 */
function applyLabPastePatientResolution(result) {
  if (!result || !result.patient) return { shouldAutoStore: true };
  var reg = String(result.patient.expediente || '').trim();
  if (!reg) return { shouldAutoStore: true };
  var match = rt.findPatientByRegistro(reg);
  if (!match) {
    if (!rt.getLabOutputPrefs().quickLabOutput) {
      rt.showToast(
        'Registro ' + reg + ' no está en la lista. No se guardó en el historial.',
        'error'
      );
    }
    return { shouldAutoStore: false };
  }
  if (fillPlaceholderNameFromLab(match, result.patient.name)) persistClinicalState();
  if (match.id !== rt.getActiveId()) {
    rt.selectPatient(match.id);
    rt.showToast('Paciente: ' + (match.nombre || 'Sin nombre') + ' · Exp ' + reg, 'success');
    rt.addAuditEntry('lab-patient-auto-switch', 'ok', 1, reg);
  }
  return { shouldAutoStore: true };
}


function insertLabsAsRecent(_lines) {
  var activeLab = labPanelBridge.getActiveLab();
  if (!getNotes()[rt.getActiveId()]) getNotes()[rt.getActiveId()] = {};
  pushLabHistory(
    rt.getActiveId(),
    activeLab.resLabs,
    activeLab.patient && activeLab.patient.fecha ? activeLab.patient.fecha : '',
    activeLab.patient && activeLab.patient.hora ? activeLab.patient.hora : '',
    activeLab.sourceText || '',
    activeLab.bhExtras,
    activeLab.refsBySection
  );
  finalizeLabHistoryImport(rt.getActiveId());
  stampDocUpdatedAt(getNotes()[rt.getActiveId()]);
  persistClinicalState({ immediate: true });
  scheduleCloudSyncPush();
  rt.refreshTendenciasOrCultivosPanel();
  renderLabHistoryPanel();
  var el = document.querySelector('#note-form textarea[data-oninput-args*=\'"estudios"\']');
  if (el) el.value = getNotes()[rt.getActiveId()].estudios;
  rt.onboardingAdvanceAfterSend();
  rt.showToast('Labs enviados a la nota', 'success');
  rt.setMedTabAttention(true);
  rt.switchInnerTab('notas');
}

function insertLabsAsAnteriorThenRecent(_newLines) {
  var activeLab = labPanelBridge.getActiveLab();
  if (!getNotes()[rt.getActiveId()]) getNotes()[rt.getActiveId()] = {};
  pushLabHistory(
    rt.getActiveId(),
    activeLab.resLabs,
    activeLab.patient && activeLab.patient.fecha ? activeLab.patient.fecha : '',
    activeLab.patient && activeLab.patient.hora ? activeLab.patient.hora : '',
    activeLab.sourceText || '',
    activeLab.bhExtras,
    activeLab.refsBySection
  );
  finalizeLabHistoryImport(rt.getActiveId());
  stampDocUpdatedAt(getNotes()[rt.getActiveId()]);
  persistClinicalState({ immediate: true });
  scheduleCloudSyncPush();
  rt.refreshTendenciasOrCultivosPanel();
  renderLabHistoryPanel();
  var el = document.querySelector('#note-form textarea[data-oninput-args*=\'"estudios"\']');
  if (el) el.value = getNotes()[rt.getActiveId()].estudios;
  rt.onboardingAdvanceAfterSend();
  rt.showToast('Fecha anterior guardada + nuevos labs agregados', 'success');
  rt.setMedTabAttention(true);
  rt.switchInnerTab('notas');
}

async function showLabConflictModal(newLines, existingDate) {
  var backdrop = document.createElement('div');
  backdrop.className = 'lab-conflict-backdrop';
  backdrop.id = 'lab-conflict-backdrop';
  var { drawLabConflictModal } = await import('./lab-conflict-modal-view.jsx');
  drawLabConflictModal(backdrop, existingDate);
  document.body.appendChild(backdrop);
  document.getElementById('btn-conflict-move').onclick = function() {
    removeFaded(backdrop);
    insertLabsAsAnteriorThenRecent(newLines);
  };
  document.getElementById('btn-conflict-replace').onclick = function() {
    removeFaded(backdrop);
    var activeLab = labPanelBridge.getActiveLab();
    if (!getNotes()[rt.getActiveId()]) getNotes()[rt.getActiveId()] = {};
    pushLabHistory(
      rt.getActiveId(),
      activeLab.resLabs,
      activeLab.patient && activeLab.patient.fecha ? activeLab.patient.fecha : '',
      activeLab.patient && activeLab.patient.hora ? activeLab.patient.hora : '',
      activeLab.sourceText || '',
      activeLab.bhExtras,
      activeLab.refsBySection
    );
    finalizeLabHistoryImport(rt.getActiveId());
    stampDocUpdatedAt(getNotes()[rt.getActiveId()]);
    persistClinicalState({ immediate: true });
    scheduleCloudSyncPush();
    rt.refreshTendenciasOrCultivosPanel();
    renderLabHistoryPanel();
    var el = document.querySelector('#note-form textarea[data-oninput-args*=\'"estudios"\']');
    if (el) el.value = getNotes()[rt.getActiveId()].estudios;
    rt.onboardingAdvanceAfterSend();
    rt.showToast('Fecha reciente reemplazada', 'success');
    rt.setMedTabAttention(true);
    rt.switchInnerTab('notas');
  };
  document.getElementById('btn-conflict-cancel').onclick = function() {
    removeFaded(backdrop);
  };
}

function toastCitoquimInterpFromResult(result) {
  if (!result || !result.resLabs || !result.resLabs.length) return;
  result.resLabs.forEach(function (chunk) {
    var isInterp =
      (rt.isCitoquimInterpretacionResLabChunk && rt.isCitoquimInterpretacionResLabChunk(chunk)) ||
      rt.isAscitisInterpretacionResLabChunk(chunk);
    if (!isInterp) return;
    var msg = rt.citoquimInterpretacionBody_
      ? rt.citoquimInterpretacionBody_(chunk)
      : rt.ascitisInterpretacionBody_(chunk);
    if (msg) rt.showToast(msg, 'warn');
  });
}

function finalizeBulkLabPaste(text, blocks, totalOkReports, opts) {
  var quickOut = rt.getLabOutputPrefs().quickLabOutput;
  var processable = filterProcessableBulkBlocks(blocks);
  var storeSummary = processable.length
    ? storeProcessableBulkBlocks(blocks, processable, opts)
    : {
        storedSets: 0,
        mergedSets: 0,
        skippedDupes: 0,
        skippedBlocks: blocks.length - processable.length,
        storedByPatient: {},
      };

  if (!processable.length) toastNoMatchingPatients(blocks, quickOut);

  var displayPick = resolveBulkDisplayPick(blocks, processable, text);
  if (!displayPick || !displayPick.result) {
    rt.showToast('No se pudo interpretar el laboratorio pegado', 'error');
    notifyTourAfterBulkLabStore(blocks, processable.length > 0);
    return;
  }

  var displayResult = displayPick.result;
  displayResult.sourceText = displayPick.reportText || text;
  applyBulkLabPatientSwitch(displayPick, displayResult, processable, applyLabPastePatientResolution);
  // Re-bump for the now-active patient — the dashboard's revision listener drops
  // events stamped with the pre-switch active id (see dashboard-mount.mjs).
  bumpLabHistoryRevision(rt.getActiveId());
  // applyBulkLabPatientSwitch only reloads the Laboratorio history list when it
  // switches patient — re-importing for the already-active patient (Actualizar
  // labs) left the date list stale until the user switched away and back.
  renderLabHistoryPanel();
  rt.refreshTendenciasOrCultivosPanel();
  // Same reason: the note's "estudios" textarea is plain DOM state, not
  // re-rendered by anything above — only a patient switch used to repaint it.
  var estudiosEl = document.querySelector('#note-form textarea[data-oninput-args*=\'"estudios"\']');
  var activeNotes = getNotes()[rt.getActiveId()];
  if (estudiosEl && activeNotes) estudiosEl.value = activeNotes.estudios || '';

  labPanelBridge.renderOutput(displayResult);
  toastCitoquimInterpFromResult(displayResult);
  rt.renderDiagramas(displayResult.resLabs);
  syncBulkLabHistorySelection(rt.getActiveId(), displayResult, processable);

  showBulkLabPasteSummaryToast(
    isMultiBulkLabPaste(blocks, totalOkReports, processable),
    storeSummary,
    processable,
    blocks,
    quickOut,
    displayResult
  );
  var unknownRowsMsg = unknownLabRowsWarning(processable);
  if (unknownRowsMsg) rt.showToast(unknownRowsMsg, 'warn');

  clearLabInputAfterSuccessfulParse();
  closeLabPasteModal();
  notifyTourAfterBulkLabStore(blocks, true);
}

export { finalizeBulkLabPaste, clearLabInputAfterSuccessfulParse, openLabPatientPicker, copiarLabsAlPortapapeles };
