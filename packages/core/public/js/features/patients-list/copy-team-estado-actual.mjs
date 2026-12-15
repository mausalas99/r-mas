/**
 * ⌘⇧C (estado actual tab) — copia al portapapeles el estado actual
 * de todos los pacientes fijados (equipo del turno).
 */
import { getPatients } from '../../clinical-read-model.mjs';
import { getEstadoActualTextForPatient } from '../estado-actual-panel-clinico.mjs';
import { formatPatientNameForCenso } from '../../censo-build.mjs';
import {
  stripEaReviewFlags,
  estadoActualTextToClipboardPayload,
  eaGapWarning,
} from '../estado-actual-clipboard.mjs';
import { getEaPanelRuntime } from '../estado-actual-panel-runtime.mjs';
import { flashEaGapsInList } from '../estado-actual-gap-marks.mjs';

/** @param {object[]} [patients] scope to pick fijados from; defaults to every patient. */
export function buildTeamEstadoActualCopyText(patients) {
  var pinned = (patients || getPatients()).filter(function (p) {
    return p && p.pinned && !p.archived;
  });

  var blocks = [];
  var gapPatients = [];
  pinned.forEach(function (p) {
    var text = stripEaReviewFlags(getEstadoActualTextForPatient(p, { bold: true }));
    if (!text) return;
    blocks.push(formatPatientNameForCenso(p.nombre) + '\n' + text);
    if (eaGapWarning(text)) gapPatients.push({ id: p.id, nombre: p.nombre, text });
  });

  return { text: blocks.join('\n\n'), patientCount: pinned.length, estadoCount: blocks.length, gapPatients };
}

/** @param {(msg: string, type?: string) => void} showToast */
export async function copyTeamEstadoActualForToday(showToast, patients) {
  var built = buildTeamEstadoActualCopyText(patients);
  if (!built.text) {
    showToast('No hay estado actual en los pacientes fijados.', 'info');
    return;
  }
  var payload = estadoActualTextToClipboardPayload(built.text);
  var ok = await getEaPanelRuntime().copyToClipboardSafe(payload.text, payload.html);
  flashEaGapsInList(built.gapPatients);
  var gaps = built.gapPatients
    .map(function (p) {
      return formatPatientNameForCenso(p.nombre);
    })
    .join(', ');
  showToast(
    ok
      ? 'Estado actual copiado (' + built.estadoCount + ' de ' + built.patientCount + ' fijados).' +
          (gaps ? ' Faltan datos en: ' + gaps + '.' : '')
      : 'No se pudo copiar el estado actual.',
    ok ? (gaps ? 'warn' : 'success') : 'error'
  );
}
