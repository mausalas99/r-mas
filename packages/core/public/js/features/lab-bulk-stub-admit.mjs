/**
 * Auto-alta de pacientes detectados en pegado masivo (stub sin ubicación).
 */
import { extractLabPatientFromBulkBlock } from '../lab-bulk-paste.mjs';
import { shouldOfferBulkPreviewAddPatient } from './lab-bulk-preview-modal.mjs';
import { commitStubPatientFromLab } from './patients-modal-commit.mjs';
import { elevatedPatientFilters } from './clinical-census-filters-state.mjs';
import { CENSUS_TEAM_FILTER_UNASSIGNED, resolveActiveTeamFilterId } from './clinical-census-filters-ui.mjs';
import { clinicalSessionContext } from '../clinical-access-runtime.mjs';

/**
 * The team a pasted patient joins: the Equipo the sidebar is filtered to, else
 * the user's own team. «Por asignar» keeps it unassigned (Torre handout).
 */
function pasteTeamId() {
  var tid = String(elevatedPatientFilters.teamId || '');
  if (tid === CENSUS_TEAM_FILTER_UNASSIGNED) return '';
  return tid || resolveActiveTeamFilterId(clinicalSessionContext.user, clinicalSessionContext.teams || []);
}

/**
 * @param {object[]} blocks
 * @returns {object[]} pacientes creados o ya existentes
 */
export function autoAdmitStubPatientsFromBulkBlocks(blocks) {
  var admitted = [];
  var teamId = pasteTeamId();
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
