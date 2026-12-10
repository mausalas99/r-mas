/**
 * Per-user rotation change (no global archive). Each resident picks next month's team
 * (a staged team with rotation_month = next month); on day 1 (Mexico City):
 *  1. promoteDueStagedTeams — every device activates staged teams whose month has come.
 *  2. switchUserToNextRotation — the signed-in user's own device moves them: it leaves
 *     their old teams (synced as leave tombstones) once they are in a team for this month.
 *  3. archiveEmptyOldTeams — an old team is archived only when nobody is left in it;
 *     its patients go to the linked successor team or are released, never lost.
 * «Iniciar nueva rotación» (R4) stays as the force-everyone path.
 */
import { currentRotationMonth } from './rotation-month.mjs';
import { removeTeamMember } from './clinical-access-teams-membership.mjs';
import { clearTeamGuardiaToday } from './clinical-access-teams-core.mjs';
import { getMembershipRemovals, recordTeamArchive } from './clinical-access-directory.mjs';
import {
  migrateLinkedTeamPatients,
  releaseArchivedTeamPatients,
} from './clinical-access-rotation-migrate-patients.mjs';

/** @param {Date|string|number} now */
function toDate(now) {
  return now instanceof Date ? now : new Date(now ?? Date.now());
}

/**
 * Activate staged teams whose rotation month has started. Deterministic and stamp-free
 * (updated_at is not bumped) so every device converges on the same rows. Staged teams
 * with no rotation_month (legacy) are left alone: they wait for «Iniciar nueva rotación».
 * @param {import('better-sqlite3').Database} db
 * @param {Date|string|number} [now]
 * @returns {{ promoted: string[] }} promoted team ids
 */
export function promoteDueStagedTeams(db, now = new Date()) {
  const month = currentRotationMonth(toDate(now));
  const rows = db
    .prepare(
      `SELECT team_id FROM teams
       WHERE archived_at IS NULL AND rotation_active = 0
         AND rotation_month IS NOT NULL AND rotation_month <= ?`
    )
    .all(month);
  const promote = db.prepare(`UPDATE teams SET rotation_active = 1 WHERE team_id = ?`);
  for (const row of rows) promote.run(row.team_id);
  return { promoted: rows.map((r) => String(r.team_id)) };
}

/**
 * Teams the user is in for this month that were made ahead of time for it (created in an
 * earlier month = created staged / promoted on day 1). A team made mid-month with «Este
 * mes» does not count: joining one must not pull the user out of their other teams.
 * @param {import('better-sqlite3').Database} db @param {string} userId @param {string} month
 */
function listUserArrivedTeams(db, userId, month) {
  return db
    .prepare(
      `SELECT t.team_id, t.name, t.created_at FROM teams t
       JOIN team_membership tm ON tm.team_id = t.team_id
       WHERE tm.user_id = ? AND t.archived_at IS NULL AND t.rotation_active = 1
         AND t.rotation_month = ? AND t.created_at IS NOT NULL
       ORDER BY t.name`
    )
    .all(userId, month)
    .filter((t) => currentRotationMonth(new Date(String(t.created_at))) < month);
}

/**
 * A team from an earlier month. No rotation_month (legacy, iOS, pre-v33 desktop) falls back
 * to the month it was made in: one made this month is not old, or day 1 would leave and
 * archive every such January team. No created_at either = made before the update = old.
 * @param {{ rotation_month?: string|null, created_at?: string|null }} t @param {string} month
 */
function isOldTeam(t, month) {
  if (t.rotation_month != null) return t.rotation_month < month;
  return !t.created_at || currentRotationMonth(new Date(String(t.created_at))) < month;
}

/** Active teams from an earlier month (or legacy, no month) the user is still in. */
function listUserOldTeams(db, userId, month) {
  return db
    .prepare(
      `SELECT t.team_id, t.name, t.rotation_month, t.created_at FROM teams t
       JOIN team_membership tm ON tm.team_id = t.team_id
       WHERE tm.user_id = ? AND t.archived_at IS NULL AND t.rotation_active = 1
         AND (t.rotation_month IS NULL OR t.rotation_month < ?)`
    )
    .all(userId, month)
    .filter((t) => isOldTeam(t, month));
}

/**
 * Archive old teams (rotation_month before this month, or legacy NULL) that nobody is in.
 * A legacy team only counts once someone has left it (a leave tombstone), so an empty
 * roster an R4 created before the update and has not staffed yet is not swept away.
 * Patients: carried to the successor team (succeeds_team_id) when there is a live one,
 * otherwise released (no team) — never left on an archived team.
 * @param {import('better-sqlite3').Database} db
 * @param {Date|string|number} [now]
 * @returns {{ archived: string[], migratedPatients: number, releasedPatients: number }}
 */
export function archiveEmptyOldTeams(db, now = new Date()) {
  const nowDate = toDate(now);
  const month = currentRotationMonth(nowDate);
  const leftTeams = new Set(getMembershipRemovals(db).map((row) => row.team_id));
  const candidates = db
    .prepare(
      `SELECT t.team_id, t.rotation_month, t.created_at FROM teams t
       WHERE t.archived_at IS NULL AND t.rotation_active = 1
         AND (t.rotation_month IS NULL OR t.rotation_month < ?)
         AND NOT EXISTS (SELECT 1 FROM team_membership tm WHERE tm.team_id = t.team_id)`
    )
    .all(month)
    .filter((t) => isOldTeam(t, month) && (t.rotation_month != null || leftTeams.has(String(t.team_id))))
    .map((t) => String(t.team_id));
  if (!candidates.length) return { archived: [], migratedPatients: 0, releasedPatients: 0 };

  const nowIso = nowDate.toISOString();
  // Successor first, while the old team is still the patients' current team.
  const migration = migrateLinkedTeamPatients(db, nowIso, { onlyFromTeamIds: candidates });
  const archive = db.prepare(
    `UPDATE teams SET archived_at = ?, rotation_active = 0, updated_at = ? WHERE team_id = ?`
  );
  for (const teamId of candidates) {
    archive.run(nowIso, nowIso, teamId);
    clearTeamGuardiaToday(db, teamId);
    recordTeamArchive(db, teamId, nowIso);
  }
  const release = releaseArchivedTeamPatients(db, nowIso);
  return { archived: candidates, migratedPatients: migration.migrated, releasedPatients: release.released };
}

/**
 * Day-1 move for the signed-in user, on their own device only. When they are in a team made
 * for this month, leave every old team (earlier month or legacy) — through removeTeamMember,
 * so the leave is a tombstone that syncs to peers — then archive old teams left empty.
 * Idempotent: a second call changes nothing.
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId
 * @param {Date|string|number} [now]
 */
export function switchUserToNextRotation(db, userId, now = new Date()) {
  const uid = String(userId || '').trim();
  const nowDate = toDate(now);
  const month = currentRotationMonth(nowDate);
  const result = {
    moved: false,
    month,
    teams: /** @type {{ team_id: string, name: string }[]} */ ([]),
    left: /** @type {{ team_id: string, name: string }[]} */ ([]),
    archived: /** @type {string[]} */ ([]),
    migratedPatients: 0,
    releasedPatients: 0,
  };
  if (!uid) return result;
  const arrived = listUserArrivedTeams(db, uid, month);
  if (arrived.length) {
    const arrivedIds = new Set(arrived.map((t) => String(t.team_id)));
    const old = listUserOldTeams(db, uid, month).filter((t) => !arrivedIds.has(String(t.team_id)));
    for (const team of old) {
      removeTeamMember(db, String(team.team_id), uid, { keepGuardias: true });
      result.left.push({ team_id: String(team.team_id), name: String(team.name || '') });
    }
    result.teams = arrived.map((t) => ({ team_id: String(t.team_id), name: String(t.name || '') }));
    result.moved = result.left.length > 0;
  }
  const swept = archiveEmptyOldTeams(db, nowDate);
  result.archived = swept.archived;
  result.migratedPatients = swept.migratedPatients;
  result.releasedPatients = swept.releasedPatients;
  return result;
}

/**
 * The day-1 tick (IPC db:rotation-month-tick): promote due staged teams on this device,
 * then move this device's user and archive emptied old teams.
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId
 * @param {Date|string|number} [now]
 */
export function runRotationMonthTick(db, userId, now = new Date()) {
  const { promoted } = promoteDueStagedTeams(db, now);
  const switched = switchUserToNextRotation(db, userId, now);
  return {
    ...switched,
    promoted,
    changed: promoted.length > 0 || switched.left.length > 0 || switched.archived.length > 0,
  };
}
