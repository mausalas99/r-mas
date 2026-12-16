import {
  fetchActiveGuardias,
  fetchOrphanActiveGuardias,
  resolveActiveGuardia,
} from './clinical-access-guardia.mjs';
import {
  clearMembershipRejoin,
  clearMembershipRemoval,
  recordMembershipRejoin,
  recordMembershipRemoval,
} from './clinical-access-directory.mjs';
import {
  effectiveTeamSala,
  getTeamById,
} from './clinical-access-teams-core.mjs';

export function joinTeam(db, teamId, userId, opts = {}) {
  const team = getTeamById(db, String(teamId || ''));
  const teamSala = team ? effectiveTeamSala(db, team) : '';
  const errors = validateSelfJoinTeamMembership(db, {
    userId,
    teamId,
    teamSala,
  });
  if (errors.length) throw new Error(errors.join(' '));
  return addTeamMember(db, teamId, userId, opts);
}

/**
 * Move team rows from a stale device user to the recovered LAN identity.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ fromUserId: string, toUserId: string }} opts
 */
export function migrateTeamMemberships(db, { fromUserId, toUserId }) {
  const from = String(fromUserId || '');
  const to = String(toUserId || '');
  if (!from || !to || from === to) return { moved: 0 };

  const memberships = db
    .prepare('SELECT team_id FROM team_membership WHERE user_id = ?')
    .all(from);
  let moved = 0;
  for (const row of memberships) {
    const teamId = String(row.team_id || '');
    if (!teamId) continue;
    const exists = db
      .prepare('SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?')
      .get(teamId, to);
    if (exists) {
      db.prepare('DELETE FROM team_membership WHERE team_id = ? AND user_id = ?').run(
        teamId,
        from
      );
    } else {
      db.prepare(
        'UPDATE team_membership SET user_id = ? WHERE team_id = ? AND user_id = ?'
      ).run(to, teamId, from);
      moved += 1;
    }
  }

  db.prepare('UPDATE team_guardia_today SET user_id = ? WHERE user_id = ?').run(to, from);
  db.prepare('UPDATE teams SET leader_user_id = ? WHERE leader_user_id = ?').run(to, from);
  db.prepare('UPDATE teams SET created_by = ? WHERE created_by = ?').run(to, from);
  db.prepare('UPDATE active_guardias SET covering_user_id = ? WHERE covering_user_id = ?').run(
    to,
    from
  );

  return { moved };
}

export function validateSalaTeamMembership(_db, { userId, teamId, teamSala: _teamSala }) {
  const errors = [];

  if (!userId || !teamId) {
    errors.push('Usuario o equipo no válido.');
    return errors;
  }

  // No team-count limit for any rank: a user may be in any number of teams.
  return errors;
}

/** Staged (incoming) teams are self-joinable too, so residents can claim their spot ahead of the rotation. */
export function validateSelfJoinTeamMembership(db, { userId, teamId, teamSala }) {
  return validateSalaTeamMembership(db, { userId, teamId, teamSala });
}

/**
 * Soft membership hints (warn only — never block join/add).
 * Sala team-count soft-cap is no longer surfaced per team card / join toast.
 * @param {import('better-sqlite3').Database} _db
 * @param {{ userId?: string, teamId?: string, teamSala?: string, rank?: string }} [_opts]
 * @returns {string[]}
 */
export function getSalaTeamMembershipWarnings(_db, _opts = {}) {
  return [];
}

function updateExistingTeamMemberFraction(db, teamId, userId, fraction) {
  db.prepare(
    `UPDATE team_membership SET sub_area_fraction = ?, cycle_set_at = ? WHERE team_id = ? AND user_id = ?`
  ).run(fraction, new Date().toISOString(), teamId, userId);
  return { warnings: [] };
}

function resolveMemberSubAreaFraction(db, team, userId, opts) {
  const member = db.prepare(`SELECT rank FROM users WHERE user_id = ?`).get(userId);
  const rank = String(member?.rank || '');
  let fraction = opts.subAreaFraction ? String(opts.subAreaFraction).trim() : '';
  if (!fraction && rank === 'R2') {
    const own = db
      .prepare(
        `SELECT sub_area_fraction AS f FROM team_membership
         WHERE user_id = ? AND sub_area_fraction IS NOT NULL AND sub_area_fraction != ''
         ORDER BY cycle_set_at DESC LIMIT 1`
      )
      .get(userId);
    fraction = String(own?.f || team.sub_area_fraction || '').trim();
  }
  return { rank, fraction };
}

function insertTeamMemberRow(db, teamId, userId, fraction) {
  // Rejoin first so joined_at can bump past any leave tombstone, then clear leave.
  recordMembershipRejoin(db, teamId, userId);
  clearMembershipRemoval(db, teamId, userId);
  db.prepare(
    `INSERT INTO team_membership (team_id, user_id, sub_area_fraction, cycle_set_at) VALUES (?, ?, ?, ?)`
  ).run(teamId, userId, fraction || null, fraction ? new Date().toISOString() : null);
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 * @param {string} userId
 * @param {{ subAreaFraction?: string|null }} [opts]
 */
export function addTeamMember(db, teamId, userId, opts = {}) {
  const tid = String(teamId || '');
  const uid = String(userId || '');
  const team = db
    .prepare(
      `SELECT team_id, sala, created_by, service, sub_area_fraction, rotation_active FROM teams WHERE team_id = ?`
    )
    .get(tid);
  if (!team) throw new Error('Equipo no encontrado.');

  const existing = db
    .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
    .get(tid, uid);
  if (existing) {
    const fraction = opts.subAreaFraction ? String(opts.subAreaFraction).trim() : '';
    if (fraction) {
      return updateExistingTeamMemberFraction(db, tid, uid, fraction);
    }
    throw new Error('Ya es integrante de este equipo.');
  }

  const teamSala = effectiveTeamSala(db, team);
  const errors = validateSalaTeamMembership(db, { userId: uid, teamId: tid, teamSala });
  if (errors.length) throw new Error(errors.join(' '));
  const warnings = getSalaTeamMembershipWarnings(db, { userId: uid, teamId: tid, teamSala });

  const { rank, fraction } = resolveMemberSubAreaFraction(db, team, uid, opts);
  insertTeamMemberRow(db, tid, uid, fraction);
  if (rank === 'R2' && fraction && !String(team.sub_area_fraction || '').trim()) {
    db.prepare(`UPDATE teams SET sub_area_fraction = ? WHERE team_id = ?`).run(fraction, tid);
  }

  return { warnings };
}

/**
 * Clear Active handoffs where this user is the covering R1.
 * Must never block leave/inherit — pendientes are resolved, not used as a gate.
 * Matches covering_user only (not source_team): night R leaving their membership
 * team still has source_team_id = day team of each patient.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {string} _teamId unused; kept for call-site stability
 * @param {string} userId
 * @returns {number} entregas resolved
 */
function resolveActiveGuardiasForTeamLeave(db, _teamId, userId) {
  const uid = String(userId || '');
  if (!uid) return 0;
  const rows = db
    .prepare(
      `SELECT guardia_id, patient_id FROM active_guardias
       WHERE status = 'Active' AND covering_user_id = ?`
    )
    .all(uid);
  for (const row of rows) {
    resolveActiveGuardia(db, {
      guardiaId: String(row.guardia_id || ''),
      patientId: String(row.patient_id || ''),
    });
  }
  return rows.length;
}

/** @param {import('better-sqlite3').Database} db @param {string} teamId @param {string} userId */
export function memberHasActiveGuardiaForTeam(db, teamId, userId) {
  // Informational only — leave/remove must not gate on this.
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM active_guardias
       WHERE status = 'Active' AND covering_user_id = ?`
    )
    .get(String(userId || ''));
  return Number(row?.cnt || 0) > 0;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 * @param {string} userId
 * @param {{ keepGuardias?: boolean }} [opts] keepGuardias: the automatic month switch runs at
 *   midnight of day 1, mid night shift — it must not resolve the handoffs the user is covering.
 */
export function removeTeamMember(db, teamId, userId, opts = {}) {
  const tid = String(teamId || '');
  const uid = String(userId || '');
  // Resolve first so Active pendientes never block membership delete.
  if (!opts.keepGuardias) resolveActiveGuardiasForTeamLeave(db, tid, uid);
  recordMembershipRemoval(db, tid, uid);
  clearMembershipRejoin(db, tid, uid);
  db.prepare(`DELETE FROM team_membership WHERE team_id = ? AND user_id = ?`).run(tid, uid);
}

/**
 * Changing a user's sala/rotation (self-service "Mi rotación" or admin
 * profile edit) must move them off any active team in the OLD sala too —
 * otherwise they keep showing up on that team's roster after the move.
 * Only once they are in a live team of the NEW sala: residents set next month's sala early,
 * and must keep this month's team until then (day 1 leaves old teams, see
 * switchUserToNextRotation).
 * Runs on every profile save: the same sala, or no sala before, removes nothing. A user
 * may be in teams of several salas, and each removal syncs as a leave to every device.
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId
 * @param {string|null|undefined} prevSala the stored sala, read before the save
 * @param {string|null|undefined} newSala
 * @returns {number} removed count
 */
export function reconcileTeamMembershipForSalaChange(db, userId, prevSala, newSala) {
  const uid = String(userId || '');
  const prev = String(prevSala || '').trim();
  const next = String(newSala || '').trim();
  if (!uid || !prev || !next || prev === next) return 0;
  const liveTeamsIn = db.prepare(
    `SELECT tm.team_id FROM team_membership tm
     JOIN teams t ON t.team_id = tm.team_id
     WHERE tm.user_id = ? AND t.rotation_active = 1 AND t.archived_at IS NULL AND t.sala = ?`
  );
  if (!liveTeamsIn.get(uid, next)) return 0;
  const rows = liveTeamsIn.all(uid, prev);
  for (const row of rows) {
    removeTeamMember(db, String(row.team_id || ''), uid);
  }
  return rows.length;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 * @param {string} userId
 */
export function setTeamGuardiaToday(db, teamId, userId) {
  const declaredAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO team_guardia_today (team_id, user_id, declared_at)
     VALUES (?, ?, ?)
     ON CONFLICT(team_id) DO UPDATE SET
       user_id = excluded.user_id,
       declared_at = excluded.declared_at`
  ).run(teamId, userId, declaredAt);
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 */
export function getTeamGuardiaToday(db, teamId) {
  return db
    .prepare(`SELECT team_id, user_id, declared_at FROM team_guardia_today WHERE team_id = ?`)
    .get(teamId);
}
