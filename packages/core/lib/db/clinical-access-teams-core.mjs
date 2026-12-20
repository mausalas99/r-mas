import crypto from 'node:crypto';
import { canManageTeamRoster, hasElevatedTeamPrivileges } from './clinical-privileges.mjs';
import { getClinicalProfile } from './clinical-access-users.mjs';
import { recordTeamArchive } from './clinical-access-directory.mjs';
import { releaseArchivedTeamPatients } from './clinical-access-rotation-migrate-patients.mjs';
import {
  currentRotationMonth,
  isRotationMonth,
  nextRotationMonth,
} from './rotation-month.mjs';

/**
 * Rotation month + active flag for a new team. `rotationMonth` is 'current', 'next'
 * or an explicit YYYY-MM (Mexico City): a month after the current one is staged
 * (rotation_active 0) and promoteDueStagedTeams activates it on that month's day 1.
 * Without `rotationMonth` the legacy `rotationActive` flag decides; an active team is
 * then stamped with the current month and an explicitly staged one with next month.
 * @param {{ rotationMonth?: unknown, rotationActive?: unknown }} input
 * @param {Date} now
 * @returns {{ rotationActive: 0|1, rotationMonth: string }}
 */
export function resolveNewTeamRotation(input, now = new Date()) {
  const current = currentRotationMonth(now);
  const raw = String(input?.rotationMonth ?? '').trim();
  let month = '';
  if (raw === 'current') month = current;
  else if (raw === 'next') month = nextRotationMonth(now);
  else if (raw) {
    if (!isRotationMonth(raw)) throw new Error('Mes de rotación inválido.');
    month = raw;
  }
  if (!month) {
    const active = input?.rotationActive === 0 ? 0 : 1;
    return { rotationActive: active, rotationMonth: active ? current : nextRotationMonth(now) };
  }
  if (month < current) throw new Error('No se puede crear un equipo para un mes que ya pasó.');
  return { rotationActive: month > current ? 0 : 1, rotationMonth: month };
}

function normalizeTeamInput(teamInput) {
  const input = teamInput && typeof teamInput === 'object' ? teamInput : {};
  return {
    name: String(input.name),
    service: String(input.service),
    subAreaFraction: input.subAreaFraction ?? null,
    onCallDayIndex: Number(input.onCallDayIndex),
    sala: input.sala ?? null,
    teamLeaderName: input.teamLeaderName ?? null,
    createdBy: input.createdBy ?? null,
    leaderUserId: input.leaderUserId ?? input.createdBy ?? null,
    // New teams start in the current rotation unless the creator picks next month
    // (rotationMonth: 'next' | YYYY-MM) — see resolveNewTeamRotation.
    rotationActive: input.rotationActive === 0 ? 0 : 1,
    rotationMonth: input.rotationMonth ?? null,
  };
}

export function createTeam(db, teamInput, now = new Date()) {
  const n = normalizeTeamInput(teamInput);
  const teamId = crypto.randomUUID();
  const { rotationActive, rotationMonth } = resolveNewTeamRotation(n, now);
  // created_at guards the row against a late «nueva rotación» stamp; updated_at = created_at
  // is the stamp the merge compares (teamRowVersion reads updated_at, never created_at).
  const createdAt = now.toISOString();
  db.prepare(
    `INSERT INTO teams (team_id, name, service, sub_area_fraction, on_call_day_index, sala, team_leader_name, created_by, leader_user_id, rotation_active, rotation_month, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    teamId,
    n.name,
    n.service,
    n.subAreaFraction,
    n.onCallDayIndex,
    n.sala,
    n.teamLeaderName,
    n.createdBy,
    n.leaderUserId,
    rotationActive,
    rotationMonth,
    createdAt,
    createdAt
  );
  return {
    team_id: teamId,
    name: n.name,
    service: n.service,
    sub_area_fraction: n.subAreaFraction,
    on_call_day_index: n.onCallDayIndex,
    sala: n.sala,
    team_leader_name: n.teamLeaderName,
    created_by: n.createdBy,
    leader_user_id: n.leaderUserId,
    rotation_active: rotationActive,
    rotation_month: rotationMonth,
    created_at: createdAt,
  };
}

/**
 * @param {import('better-sqlite3').Database} db
 */
export function listActiveTeams(db) {
  return db
    .prepare(
      `SELECT team_id, name, service, sub_area_fraction, on_call_day_index, created_by, archived_at, sala, team_leader_name, leader_user_id, rotation_active, succeeds_team_id, rotation_month, created_at
       FROM teams
       WHERE archived_at IS NULL
       ORDER BY name`
    )
    .all();
}

/** Teams visible for join / census during the active rotation month. */
export function listRotationVisibleTeams(db) {
  return db
    .prepare(
      `SELECT team_id, name, service, sub_area_fraction, on_call_day_index, created_by, archived_at, sala, team_leader_name, leader_user_id, rotation_active, succeeds_team_id, rotation_month, created_at
       FROM teams
       WHERE archived_at IS NULL AND rotation_active = 1
       ORDER BY name`
    )
    .all();
}

/**
 * Teams for Mi rotación: current rotation + staged teams the user already belongs to.
 * @param {import('better-sqlite3').Database} db
 * @param {string} [userId]
 */
export function listTeamsForRenderer(db, userId) {
  const uid = String(userId || '').trim();
  // R4/Admin see every active team, staged ones too — same list as getClinicalScopeContext,
  // so the patient Equipo picker never loses a team that Mi perfil shows.
  const actor = uid ? db.prepare('SELECT rank, is_program_admin FROM users WHERE user_id = ?').get(uid) : null;
  if (hasElevatedTeamPrivileges(actor)) return listActiveTeams(db);
  const visible = listRotationVisibleTeams(db);
  if (!uid) return visible;
  const staged = db
    .prepare(
      `SELECT t.team_id, t.name, t.service, t.sub_area_fraction, t.on_call_day_index, t.created_by,
              t.archived_at, t.sala, t.team_leader_name, t.leader_user_id, t.rotation_active, t.succeeds_team_id, t.rotation_month, t.created_at
       FROM teams t
       INNER JOIN team_membership tm ON tm.team_id = t.team_id
       WHERE t.archived_at IS NULL AND t.rotation_active = 0 AND tm.user_id = ?
       ORDER BY t.name`
    )
    .all(uid);
  if (!staged.length) return visible;
  const seen = new Set(visible.map((t) => String(t.team_id)));
  return visible.concat(staged.filter((t) => !seen.has(String(t.team_id))));
}

/**
 * Recently archived teams (for month handoff: Dr. Fer → Dra. Leslie).
 * @param {import('better-sqlite3').Database} db
 * @param {{ limit?: number }} [opts]
 */
export function listArchivedTeams(db, opts = {}) {
  const limit = Math.min(Math.max(Number(opts.limit) || 80, 1), 200);
  return db
    .prepare(
      `SELECT team_id, name, service, sub_area_fraction, on_call_day_index, created_by, archived_at, sala, team_leader_name, leader_user_id, rotation_active, succeeds_team_id, rotation_month, created_at
       FROM teams
       WHERE archived_at IS NOT NULL
       ORDER BY archived_at DESC
       LIMIT ?`
    )
    .all(limit);
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {{ sala?: string, forUserId?: string }} opts
 */
export function clearTeamGuardiaToday(db, teamId) {
  db.prepare(`DELETE FROM team_guardia_today WHERE team_id = ?`).run(String(teamId || ''));
}

/**
 * Teams may lack `sala` when created before the field was required; infer from creator profile.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {{ sala?: string|null, created_by?: string|null }} team
 */
export function effectiveTeamSala(db, team) {
  const direct = String(team?.sala || '').trim();
  if (direct) return direct;
  const createdBy = String(team?.created_by || '').trim();
  if (!createdBy) return '';
  const row = db.prepare('SELECT sala FROM users WHERE user_id = ?').get(createdBy);
  return String(row?.sala || '').trim();
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {object} team
 */
export function withEffectiveTeamSala(db, team) {
  const resolved = effectiveTeamSala(db, team);
  return {
    ...team,
    sala: resolved || team.sala || null,
  };
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} sala
 */
export const SOFT_MAX_TEAMS_PER_SALA = 4;
export const SOFT_MAX_R1_PER_TEAM = 2;

export function countTeamsInEffectiveSala(db, sala) {
  const target = String(sala || '').trim();
  if (!target) return 0;
  return listActiveTeams(db).filter((team) => effectiveTeamSala(db, team) === target).length;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} sala
 * @returns {string|null}
 */
export function getSalaTeamCountWarning(db, sala) {
  const target = String(sala || '').trim();
  if (!target) return null;
  if (countTeamsInEffectiveSala(db, target) >= SOFT_MAX_TEAMS_PER_SALA) {
    return `Ya hay ${SOFT_MAX_TEAMS_PER_SALA} equipos en esta Sala (recomendado máximo).`;
  }
  return null;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId
 * @param {string} sala
 */
export function userHasR1MembershipInEffectiveSala(db, userId, sala, exceptTeamId) {
  const uid = String(userId || '');
  const target = String(sala || '').trim();
  const skipTeam = String(exceptTeamId || '');
  if (!uid || !target) return false;
  const user = db.prepare(`SELECT rank FROM users WHERE user_id = ?`).get(uid);
  if (String(user?.rank || '') !== 'R1') return false;
  for (const team of listActiveTeams(db)) {
    if (skipTeam && String(team.team_id) === skipTeam) continue;
    if (effectiveTeamSala(db, team) !== target) continue;
    const member = db
      .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
      .get(team.team_id, uid);
    if (member) return true;
  }
  return false;
}

export function promoteTeamLeader(db, teamId, userId) {
  db.prepare(
    `UPDATE teams SET leader_user_id = ? WHERE team_id = ?`
  ).run(userId, teamId);
  return getTeamById(db, teamId);
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 */
export function getTeamById(db, teamId) {
  return db.prepare(
    `SELECT team_id, name, service, sub_area_fraction, on_call_day_index, created_by,
            archived_at, sala, team_leader_name, leader_user_id, rotation_active, succeeds_team_id, rotation_month, created_at
     FROM teams WHERE team_id = ?`
  ).get(teamId);
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId
 */
export function assertCanManageTeamRoster(db, userId) {
  const profile = getClinicalProfile(db, String(userId || ''));
  if (!canManageTeamRoster(profile)) {
    throw new Error(
      'Solo R4, Admin o usuarios con privilegios de administración pueden gestionar equipos.'
    );
  }
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 * @param {{ name?: string, sala?: string, callerUserId: string }} opts
 */
function resolveNextTeamName(name, team) {
  return name != null ? String(name).trim() : String(team.name || '').trim();
}

function resolveNextTeamSala(db, sala, team) {
  return sala != null
    ? String(sala).trim()
    : String(team.sala || effectiveTeamSala(db, team) || '').trim();
}

function resolveNextSucceedsTeamId(db, tid, team, succeedsTeamId) {
  if (succeedsTeamId === undefined) return team.succeeds_team_id ?? null;
  const sid = String(succeedsTeamId || '').trim();
  if (!sid) return null;
  if (sid === tid) throw new Error('Un equipo no puede heredar de sí mismo.');
  const source = getTeamById(db, sid);
  if (!source || source.archived_at) {
    throw new Error('El equipo del que hereda no existe o ya está archivado.');
  }
  return sid;
}

/**
 * Manual override for `rotation_active` — an admin moves a team between
 * "esta rotación" and "próxima rotación" by hand.
 * @param {number|undefined} rotationActive
 * @param {{rotation_active: number}} team
 */
function resolveNextRotationActive(rotationActive, team) {
  if (rotationActive === undefined) return Number(team.rotation_active);
  const next = Number(rotationActive);
  if (next !== 0 && next !== 1) throw new Error('Estado de rotación inválido.');
  return next;
}

/** Team cycle letter: A–D = on call on day-of-month 1/2/3/4, repeating. Empty clears it. */
function resolveNextSubAreaFraction(subAreaFraction, team) {
  if (subAreaFraction === undefined) return team.sub_area_fraction ?? null;
  const letter = String(subAreaFraction || '').trim().toUpperCase();
  if (!letter) return null;
  if (!['A', 'B', 'C', 'D'].includes(letter)) throw new Error('Letra de ciclo inválida.');
  return letter;
}

export function updateTeam(
  db,
  teamId,
  { name, sala, succeedsTeamId, rotationActive, subAreaFraction, callerUserId }
) {
  assertCanManageTeamRoster(db, callerUserId);
  const tid = String(teamId || '').trim();
  const team = getTeamById(db, tid);
  if (!team || team.archived_at) throw new Error('Equipo no encontrado.');

  const nextName = resolveNextTeamName(name, team);
  const nextSala = resolveNextTeamSala(db, sala, team);
  if (!nextName) throw new Error('Indica el nombre del equipo.');
  if (!nextSala) throw new Error('Selecciona la sala del equipo.');

  const nextSucceeds = resolveNextSucceedsTeamId(db, tid, team, succeedsTeamId);
  const nextRotationActive = resolveNextRotationActive(rotationActive, team);
  const nextFraction = resolveNextSubAreaFraction(subAreaFraction, team);

  const nowDate = new Date();
  const now = nowDate.toISOString();
  // A manual move re-stamps the month too: back to «próxima» means next month (or
  // promoteDueStagedTeams would re-activate it at once), «esta» means this month.
  let nextMonth = team.rotation_month ?? null;
  if (nextRotationActive !== Number(team.rotation_active)) {
    nextMonth = nextRotationActive ? currentRotationMonth(nowDate) : nextRotationMonth(nowDate);
  }
  db.prepare(
    `UPDATE teams SET name = ?, sala = ?, team_leader_name = ?, succeeds_team_id = ?, rotation_active = ?, rotation_month = ?, sub_area_fraction = ?, updated_at = ? WHERE team_id = ?`
  ).run(nextName, nextSala, nextName, nextSucceeds, nextRotationActive, nextMonth, nextFraction, now, tid);

  const warning = getSalaTeamCountWarning(db, nextSala);
  return {
    ...withEffectiveTeamSala(db, getTeamById(db, tid)),
    members: listTeamMembers(db, tid),
    warnings: warning ? [warning] : [],
  };
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 * @param {string} callerUserId
 */
export function archiveTeam(db, teamId, callerUserId) {
  assertCanManageTeamRoster(db, callerUserId);
  const tid = String(teamId || '').trim();
  const team = getTeamById(db, tid);
  if (!team || team.archived_at) throw new Error('Equipo no encontrado.');

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE teams SET archived_at = ?, rotation_active = 0, updated_at = ? WHERE team_id = ?`
  ).run(now, now, tid);
  db.prepare(`DELETE FROM team_membership WHERE team_id = ?`).run(tid);
  clearTeamGuardiaToday(db, tid);
  releaseArchivedTeamPatients(db, now);
  recordTeamArchive(db, tid, now);
  return { team_id: tid, archived_at: now };
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} userId
 * @returns {{ team_id: string }|null}
 */
export function findUserTeamForAutoAssign(db, userId) {
  return db.prepare(
    `SELECT tm.team_id
     FROM team_membership tm
     JOIN teams t ON t.team_id = tm.team_id
     WHERE tm.user_id = ? AND t.rotation_active = 1 AND t.archived_at IS NULL
     LIMIT 1`
  ).get(userId) || null;
}

/**
 * @param {import('better-sqlite3').Database} db
 * @param {string} teamId
 */
export function listTeamMembers(db, teamId) {
  return db
    .prepare(
      `SELECT tm.team_id, tm.user_id, tm.sub_area_fraction, u.username, u.rank, u.clinical_name
       FROM team_membership tm
       JOIN users u ON u.user_id = tm.user_id
       WHERE tm.team_id = ?
       ORDER BY u.rank DESC, u.username`
    )
    .all(teamId);
}
