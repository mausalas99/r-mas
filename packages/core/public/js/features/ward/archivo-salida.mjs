/**
 * The app side of the archive: reads the real chart of a patient and saves it before a delete.
 * Loaded lazily by patients-select.mjs, only in R+ desktop.
 */
import {
  getPatients, getNotes, getIndicaciones, getLabHistory, getMedRecetaByPatient,
  getListadoProblemas, getVpoByPatient,
} from '../../app-state.mjs';
import { storage } from '../../storage.js';
import { clinicalSessionContext } from '../../clinical-session-context.mjs';
import { activePatientTeamId, teamLabelById } from '../../patient-team-assign-ui.mjs';
import { showToast } from '../../ui-toast.mjs';
import * as facts from './facts.mjs';
import { archivePatients, archiveDone } from './archivo.mjs';

var RANKS = /^R[1-4]$/;

function person(u) { return [u && u.rank, u && (u.clinical_name || u.username)].filter(Boolean).join(' '); }

/** Area, team and the residents in charge (the team's R1-R4; else the current user). */
export function careOf(patient, session) {
  var s = session || clinicalSessionContext;
  var tid = activePatientTeamId(String(patient.id));
  var team = (s.teams || []).concat((s.scopeContext && s.scopeContext.teams) || []).find(function (t) { return String(t && t.team_id) === tid; });
  var members = ((team && team.members) || []).filter(function (m) { return RANKS.test(String(m.rank || '')); });
  return {
    area: String(patient.sala || 'Sin área'),
    team: tid ? teamLabelById(tid) : '',
    by: (members.length ? members.map(person).join(', ') : person(s.user)) || '',
  };
}

function realDeps() {
  return {
    facts: facts,
    getPatient: function (id) { return getPatients().find(function (p) { return p && String(p.id) === id; }) || null; },
    receta: function (id) { return (getMedRecetaByPatient() || {})[id]; },
    care: careOf,
    state: function (id) {
      return {
        notes: getNotes(), indicaciones: getIndicaciones(), labHistory: getLabHistory(), receta: getMedRecetaByPatient(),
        problemas: getListadoProblemas(), vpo: getVpoByPatient(),
        todos: storage.getTodos(id),
        procedures: (storage.getScheduledProcedures() || []).filter(function (ev) { return String(ev && ev.patientId) === id; }),
      };
    },
  };
}

/**
 * Saves the archive record and waits. True = safe to delete. False = it failed: an error
 * is shown and the caller must NOT delete.
 */
export async function archiveBeforeDelete(ids, salida, deps) {
  try {
    await archivePatients(ids, salida, deps || realDeps());
    return true;
  } catch (err) {
    console.error('[ward] archive', err);
    (deps && deps.toast || showToast)('No se pudo guardar el expediente en el archivo. No se eliminó nada.', 'error');
    return false;
  }
}

/**
 * Ask why, save the archive record, then run `commit` (the delete). The order is the rule:
 * a record that is not saved means nothing is deleted.
 * @param {{ ids: string[], title: string, many: boolean, commit: () => Promise<object>, ask?: Function, deps?: object }} o
 * @returns {Promise<object|null>} what `commit` returned, or null when stopped
 */
export async function askArchiveThenDelete(o) {
  var ask = o.ask || (await import('./salida-dialog.jsx')).askSalida;
  var why = await ask({ title: o.title, many: o.many });
  if (!why) return null;
  if (!(await archiveBeforeDelete(o.ids, why, o.deps))) return null;
  try {
    return await o.commit();
  } finally {
    archiveDone(o.ids);
    // Share it now: this computer may be closed before the next regular turn.
    if (!o.deps) import('./nube-archivo.mjs').then((m) => m.shareArchivo()).catch((err) => console.warn('[ward] archive share', err));
  }
}
