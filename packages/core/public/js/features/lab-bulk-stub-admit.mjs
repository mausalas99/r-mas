/**
 * Auto-alta de pacientes detectados en pegado masivo (stub sin ubicación).
 */
import { extractLabPatientFromBulkBlock } from '../lab-bulk-paste.mjs';
import { shouldOfferBulkPreviewAddPatient } from './lab-bulk-preview-modal.mjs';
import { commitStubPatientFromLab } from './patients-modal-commit.mjs';
import { elevatedPatientFilters } from './clinical-census-filters-state.mjs';
import { CENSUS_TEAM_FILTER_UNASSIGNED } from './clinical-census-filters-ui.mjs';

/**
 * The Equipo the sidebar is filtered to, '' when it shows all or «Por asignar».
 * A pasted patient joins it so it stays in the list the user is looking at;
 * with no single-team filter it stays unassigned (Torre handout).
 */
function sidebarTeamId() {
  var tid = String(elevatedPatientFilters.teamId || '');
  return tid === CENSUS_TEAM_FILTER_UNASSIGNED ? '' : tid;
}

/**
 * @param {object[]} blocks
 * @returns {object[]} pacientes creados o ya existentes
 */
export function autoAdmitStubPatientsFromBulkBlocks(blocks) {
  var admitted = [];
  var teamId = sidebarTeamId();
  (blocks || []).forEach(function (block) {
    if (!shouldOfferBulkPreviewAddPatient(block)) return;
    var labPatient = extractLabPatientFromBulkBlock(block);
    if (!labPatient || !String(labPatient.name || '').trim()) return; // nameless report: no placeholder chart
    var patient = commitStubPatientFromLab(labPatient, { teamId: teamId });
    if (patient) admitted.push(patient);
  });
  return admitted;
}

/**
 * @param {string} text
 * @param {Function} findPatientByRegistro
 * @param {import('../lab-bulk-paste.mjs').buildBulkLabPreview} buildPreview
 */
export function autoAdmitStubPatientsFromBulkText(text, findPatientByRegistro, buildPreview) {
  var initial = buildPreview(text, { findPatientByRegistro: findPatientByRegistro });
  var created = autoAdmitStubPatientsFromBulkBlocks(initial);
  if (!created.length) return { created: [], blocks: initial };
  var rebuilt = buildPreview(text, { findPatientByRegistro: findPatientByRegistro });
  return { created: created, blocks: rebuilt };
}
