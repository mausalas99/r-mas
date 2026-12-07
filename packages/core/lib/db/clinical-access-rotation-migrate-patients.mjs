import { fetchPatientTeamAssignments, assignPatientToTeam } from './clinical-access-assignments.mjs';
import { resolvePatientTeamIdFromAssignments } from '../clinical-scope/team-membership.mjs';

/**
 * Carries patients over for every team linked via `succeeds_team_id`.
 * Runs right after archiveRotationAndTeams promotes staged teams to active —
 * any patient still on the now-archived predecessor moves to its successor,
 * effective now. Local-only: only touches patients this Mac already knows
 * about (patient_team_assignment rows), same as the manual "Traer pacientes"
 * flow — LAN/Nube sync carries the new rows to other Macs afterward.
 * `onlyFromTeamIds` limits it to those predecessors (the per-user month switch
 * archives one emptied team at a time; other old teams still have their people).
 * @param {import('better-sqlite3').Database} db
 * @param {string} nowIso
 * @param {{ onlyFromTeamIds?: Iterable<string> }} [opts]
 */
export function migrateLinkedTeamPatients(db, nowIso, opts = {}) {
  const only = opts.onlyFromTeamIds ? new Set([...opts.onlyFromTeamIds].map(String)) : null;
  const links = db
    .prepare(
      `SELECT team_id, succeeds_team_id FROM teams
       WHERE archived_at IS NULL AND rotation_active = 1 AND succeeds_team_id IS NOT NULL`
    )
    .all()
    .filter((row) => !only || only.has(String(row.succeeds_team_id)));
  if (!links.length) return { migrated: 0 };

  const assignments = fetchPatientTeamAssignments(db);
  const patientIds = [...new Set(assignments.map((row) => String(row.patient_id || '')).filter(Boolean))];

  let migrated = 0;
  for (const { team_id: newTeamId, succeeds_team_id: oldTeamId } of links) {
    for (const patientId of patientIds) {
      const currentTeamId = resolvePatientTeamIdFromAssignments(patientId, assignments, nowIso);
      if (currentTeamId !== String(oldTeamId)) continue;
      assignPatientToTeam(db, { patientId, teamId: newTeamId, effectiveAt: nowIso });
      assignments.push({ patient_id: patientId, team_id: newTeamId, effective_at: nowIso, created_at: nowIso });
      migrated += 1;
    }
  }
  return { migrated };
}

/**
 * Unassigns every patient whose active team is archived. An archived team has no
 * members, so a patient left on it matches no one's scope and drops off every list.
 * An empty team_id row is the «no team» tombstone: the patient is structural again.
 * @param {import('better-sqlite3').Database} db
 * @param {string} nowIso
 */
export function releaseArchivedTeamPatients(db, nowIso) {
  const archived = new Set(
    db.prepare(`SELECT team_id FROM teams WHERE archived_at IS NOT NULL`).all().map((r) => String(r.team_id))
  );
  if (!archived.size) return { released: 0 };
  const assignments = fetchPatientTeamAssignments(db);
  const patientIds = new Set(assignments.map((row) => String(row.patient_id || '')).filter(Boolean));
  let released = 0;
  for (const patientId of patientIds) {
    const teamId = resolvePatientTeamIdFromAssignments(patientId, assignments, nowIso);
    if (!archived.has(teamId)) continue;
    assignPatientToTeam(db, { patientId, teamId: '', effectiveAt: nowIso });
    released += 1;
  }
  return { released };
}
