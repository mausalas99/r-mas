import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import { upsertBlob } from './clinical-blobs.mjs';
import { setAdminAccessCode } from '../admin-access-code.mjs';
import {
  createProcedimientoItem,
  serializePendientesJson,
} from '../entrega/entrega-pendientes.mjs';
import {
  ensureClinicalUser,
  fetchActiveGuardias,
  upsertRotationCycle,
  getActiveRotationCycle,
  archiveRotationAndTeams,
  createTeam,
  addTeamMember,
  removeTeamMember,
  setTeamGuardiaToday,
  getTeamGuardiaToday,
  upsertActiveGuardia,
  promoteTeamLeader,
  getTeamById,
  updateTeam,
  archiveTeam,
  findUserTeamForAutoAssign,
  claimUsername,
  resolveBootstrapClinicalUser,
  attachClinicalIdentityByUsername,
  migrateTeamMemberships,
  listTeamsBySala,
  listTeamsForRenderer,
  buildActivePatientCountByTeam,
  buildLanAssignmentCountByTeam,
  countTeamsInEffectiveSala,
  effectiveTeamSala,
  joinTeam,
  getSalaTeamCountWarning,
  SOFT_MAX_TEAMS_PER_SALA,
  fetchOrphanActiveGuardias,
  resolveActiveGuardia,
  getResolvedGuardiasMeta,
  getClinicalScopeContext,
  fetchIncomingAssignments,
  assignPatientToTeam,
  fetchActivePatientTeamId,
  upsertClinicalProfile,
  setClinicalUserProfileFromAdmin,
  provisionClinicalUserFromCloudIdentity,
  touchClinicalUserActivity,
  completeActiveGuardiaPendiente,
  listDirectoryUsers,
  deleteDirectoryUser,
} from './clinical-access-db.mjs';

/** A program admin the honest way: a plain user, then the flag (what Mi perfil + PIN sets). */
function programAdmin(db, clientId) {
  const user = ensureClinicalUser(db, { clientId, rank: 'R1' });
  db.prepare('UPDATE users SET is_program_admin = 1 WHERE user_id = ?').run(user.userId);
  return user;
}

describe('clinical-access-db', () => {
  /** @type {import('better-sqlite3').Database} */
  let db;

  beforeEach(() => {
    db = new Database(':memory:');
    applyMigrations(db);
  });

  // A new row never starts as rank 'Admin' from a payload (no PIN there): it clamps to R1.
  it("ensureClinicalUser clamps a new rank 'Admin' to R1 and leaves an existing row alone", () => {
    const fresh = ensureClinicalUser(db, { clientId: 'boot-admin', rank: 'Admin' });
    const row = db.prepare('SELECT rank, is_program_admin FROM users WHERE user_id = ?').get(fresh.userId);
    assert.deepEqual({ ...row }, { rank: 'R1', is_program_admin: 0 });
    db.prepare(`UPDATE users SET rank = 'Admin' WHERE user_id = ?`).run(fresh.userId);
    assert.equal(ensureClinicalUser(db, { clientId: 'boot-admin', rank: 'R2' }).rank, 'Admin');
  });

  it('ensureClinicalUser creates and reuses a device user', () => {
    const first = ensureClinicalUser(db, { clientId: 'client-a', rank: 'R2' });
    const second = ensureClinicalUser(db, { clientId: 'client-a', rank: 'R4' });
    assert.equal(first.userId, second.userId);
    assert.equal(second.rank, 'R2');
    assert.match(first.publicKeyPem, /BEGIN PUBLIC KEY/);
    assert.match(first.privateKeyPem, /BEGIN PRIVATE KEY/);
  });

  it('derives preview_start_at from effective_at and preview_days', () => {
    db.prepare(
      `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key)
       VALUES ('u-admin', 'u-admin', 'x', 'Admin', 'pk', 'ek')`
    ).run();
    const cycle = upsertRotationCycle(db, {
      monthEndAt: '2026-05-31T23:59:59',
      effectiveAt: '2026-06-01T00:00:00',
      previewDays: 2,
      createdBy: 'u-admin',
    });
    assert.equal(cycle.preview_start_at, '2026-05-30T00:00:00');
    assert.equal(getActiveRotationCycle(db)?.cycle_id, cycle.cycle_id);
  });

  it('declares team Guardia with last-write per team_id', () => {
    const u1 = ensureClinicalUser(db, { clientId: 'a', rank: 'R2' });
    const u2 = ensureClinicalUser(db, { clientId: 'b', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Sala A',
      service: 'Sala',
      onCallDayIndex: 1,
      createdBy: u1.userId,
    });
    assert.equal(team.leader_user_id, u1.userId);
    assert.equal(team.rotation_active, 1);
    addTeamMember(db, team.team_id, u1.userId);
    setTeamGuardiaToday(db, team.team_id, u1.userId);
    setTeamGuardiaToday(db, team.team_id, u2.userId);
    const g = getTeamGuardiaToday(db, team.team_id);
    assert.equal(g.user_id, u2.userId);
  });

  it('upserts guardia row for Entrega', () => {
    const u = ensureClinicalUser(db, { clientId: 'r1', rank: 'R1' });
    const team = createTeam(db, {
      name: 'A1',
      service: 'Sala',
      onCallDayIndex: 0,
      createdBy: u.userId,
    });
    upsertActiveGuardia(db, {
      patientId: 'p1',
      coveringUserId: u.userId,
      sourceTeamId: team.team_id,
      isCritical: 1,
      pendientesJson: '[]',
      vitalsFrequency: '2h',
    });
    const rows = fetchActiveGuardias(db);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].patient_id, 'p1');
    assert.equal(rows[0].is_critical, 1);
    assert.equal(rows[0].vitals_frequency, '2h');
  });

  it('fetchActiveGuardias filters by covering user', () => {
    const user = ensureClinicalUser(db, { clientId: 'u1' });
    const other = ensureClinicalUser(db, { clientId: 'u2' });
    db.prepare(
      `INSERT INTO active_guardias (guardia_id, patient_id, covering_user_id, source_team_id, status)
       VALUES ('g1', 'p1', ?, 't1', 'Active')`
    ).run(user.userId);
    db.prepare(
      `INSERT INTO active_guardias (guardia_id, patient_id, covering_user_id, source_team_id, status)
       VALUES ('g2', 'p2', ?, 't1', 'Active')`
    ).run(other.userId);

    const mine = fetchActiveGuardias(db, user.userId);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].patient_id, 'p1');
  });

  it('promoteTeamLeader updates leader_user_id and returns full team row', () => {
    const u = ensureClinicalUser(db, { clientId: 'leader', rank: 'R2' });
    const newLeader = ensureClinicalUser(db, { clientId: 'new-leader', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Team A',
      service: 'Sala',
      onCallDayIndex: 2,
      createdBy: u.userId,
    });
    assert.equal(team.leader_user_id, u.userId);

    const updated = promoteTeamLeader(db, team.team_id, newLeader.userId);
    assert.ok(updated);
    assert.equal(updated.team_id, team.team_id);
    assert.equal(updated.leader_user_id, newLeader.userId);
    assert.equal(updated.name, 'Team A');
    assert.equal(updated.service, 'Sala');
    assert.equal(updated.on_call_day_index, 2);
    assert.equal(updated.rotation_active, 1);
    assert.equal(updated.archived_at, null);
  });

  it('getTeamById returns full team row', () => {
    const u = ensureClinicalUser(db, { clientId: 'u', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Team B',
      service: 'Sala',
      onCallDayIndex: 1,
      sala: 'Sala 1',
      teamLeaderName: 'Dr. Smith',
      createdBy: u.userId,
    });

    const fetched = getTeamById(db, team.team_id);
    assert.ok(fetched);
    assert.equal(fetched.team_id, team.team_id);
    assert.equal(fetched.name, 'Team B');
    assert.equal(fetched.service, 'Sala');
    assert.equal(fetched.on_call_day_index, 1);
    assert.equal(fetched.sala, 'Sala 1');
    assert.equal(fetched.team_leader_name, 'Dr. Smith');
    assert.equal(fetched.leader_user_id, u.userId);
    assert.equal(fetched.rotation_active, 1);
    assert.equal(fetched.sub_area_fraction, null);
    assert.equal(fetched.archived_at, null);
  });

  it('getTeamById returns undefined for nonexistent team', () => {
    assert.equal(getTeamById(db, 'nonexistent-id'), undefined);
  });

  it('findUserTeamForAutoAssign returns team_id for active team member', () => {
    const u = ensureClinicalUser(db, { clientId: 'r1', rank: 'R1' });
    const leader = ensureClinicalUser(db, { clientId: 'r2leader', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Auto Team',
      service: 'Sala',
      onCallDayIndex: 1,
      createdBy: leader.userId,
    });
    addTeamMember(db, team.team_id, u.userId);

    const result = findUserTeamForAutoAssign(db, u.userId);
    assert.ok(result);
    assert.equal(result.team_id, team.team_id);
  });

  it('findUserTeamForAutoAssign returns null for non-member', () => {
    const u = ensureClinicalUser(db, { clientId: 'nonmember', rank: 'R1' });
    assert.equal(findUserTeamForAutoAssign(db, u.userId), null);
  });

  it('findUserTeamForAutoAssign returns null when team is archived', () => {
    const u = ensureClinicalUser(db, { clientId: 'archived-r1', rank: 'R1' });
    const leader = ensureClinicalUser(db, { clientId: 'archived-r2', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Archived Team',
      service: 'Sala',
      onCallDayIndex: 3,
      createdBy: leader.userId,
    });
    addTeamMember(db, team.team_id, u.userId);
    db.prepare(`UPDATE teams SET archived_at = ?, rotation_active = 0 WHERE team_id = ?`).run(
      new Date().toISOString(),
      team.team_id
    );

    assert.equal(findUserTeamForAutoAssign(db, u.userId), null);
  });

  it('findUserTeamForAutoAssign returns null when rotation_active is 0', () => {
    const u = ensureClinicalUser(db, { clientId: 'inactive-r1', rank: 'R1' });
    const leader = ensureClinicalUser(db, { clientId: 'inactive-r2', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Inactive Team',
      service: 'Sala',
      onCallDayIndex: 4,
      createdBy: leader.userId,
    });
    addTeamMember(db, team.team_id, u.userId);
    db.prepare(`UPDATE teams SET rotation_active = 0 WHERE team_id = ?`).run(team.team_id);

    assert.equal(findUserTeamForAutoAssign(db, u.userId), null);
  });

  it('removeTeamMember resolves active guardias and leaves team', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-leave', rank: 'R2' });
    const r1 = ensureClinicalUser(db, { clientId: 'r1leave', rank: 'R1' });
    const team = createTeam(db, {
      name: 'Leave Block',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    addTeamMember(db, team.team_id, r1.userId);
    upsertActiveGuardia(db, {
      patientId: 'p-leave-1',
      coveringUserId: r1.userId,
      sourceTeamId: team.team_id,
    });
    removeTeamMember(db, team.team_id, r1.userId);
    const row = db
      .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
      .get(team.team_id, r1.userId);
    assert.equal(row, undefined);
    const guardia = db
      .prepare(`SELECT status FROM active_guardias WHERE patient_id = ?`)
      .get('p-leave-1');
    assert.equal(guardia?.status, 'Resolved');
  });

  it('removeTeamMember resolves coverings even when source_team is another day team', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-leave-night', rank: 'R2' });
    const night = ensureClinicalUser(db, { clientId: 'r1night', rank: 'R1' });
    const membershipTeam = createTeam(db, {
      name: 'Night Squad',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    const dayTeam = createTeam(db, {
      name: 'Day Fer',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    addTeamMember(db, membershipTeam.team_id, night.userId);
    upsertActiveGuardia(db, {
      patientId: 'p-night-cover',
      coveringUserId: night.userId,
      sourceTeamId: dayTeam.team_id,
    });
    removeTeamMember(db, membershipTeam.team_id, night.userId);
    assert.equal(
      db
        .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
        .get(membershipTeam.team_id, night.userId),
      undefined
    );
    assert.equal(
      db.prepare(`SELECT status FROM active_guardias WHERE patient_id = ?`).get('p-night-cover')
        ?.status,
      'Resolved'
    );
  });

  it('assignPatientToTeam works while patient has Active entrega pendientes', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-inherit-ag', rank: 'R2' });
    const r1 = ensureClinicalUser(db, { clientId: 'r1inherit-ag', rank: 'R1' });
    const teamOld = createTeam(db, {
      name: 'Old',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    const teamNew = createTeam(db, {
      name: 'New',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    addTeamMember(db, teamNew.team_id, r1.userId);
    assignPatientToTeam(db, {
      patientId: 'p-inherit-ag',
      teamId: teamOld.team_id,
      effectiveAt: '2026-07-01T00:00:00.000Z',
    });
    upsertActiveGuardia(db, {
      patientId: 'p-inherit-ag',
      coveringUserId: r1.userId,
      sourceTeamId: teamOld.team_id,
    });
    assignPatientToTeam(db, {
      patientId: 'p-inherit-ag',
      teamId: teamNew.team_id,
      effectiveAt: '2026-08-01T00:00:00.000Z',
    });
    const asg = db
      .prepare(
        `SELECT team_id FROM patient_team_assignment WHERE patient_id = ? ORDER BY effective_at DESC LIMIT 1`
      )
      .get('p-inherit-ag');
    assert.equal(asg?.team_id, teamNew.team_id);
    assert.equal(
      db.prepare(`SELECT status FROM active_guardias WHERE patient_id = ?`).get('p-inherit-ag')
        ?.status,
      'Active',
      'heredar/asignar censo must not be blocked; leave resolves coverings separately'
    );
  });

  it('buildActivePatientCountByTeam ignores LAN stubs without census chart', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-stub-count', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Stub Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    const now = new Date().toISOString();
    assignPatientToTeam(db, { patientId: 'stub-only', teamId: team.team_id, effectiveAt: now });
    assignPatientToTeam(db, { patientId: 'p-real', teamId: team.team_id, effectiveAt: now });
    db.prepare(`INSERT OR IGNORE INTO patients (id) VALUES ('p-real')`).run();
    upsertBlob(db, 'patients', JSON.stringify([{ id: 'p-real', nombre: 'REAL' }]));
    const censusCounts = buildActivePatientCountByTeam(db, now);
    const lanCounts = buildLanAssignmentCountByTeam(db, now);
    assert.equal(censusCounts.get(team.team_id), 1);
    assert.equal(lanCounts.get(team.team_id), 2);
  });

  it('buildActivePatientCountByTeam counts latest assignment per patient', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-pat-count', rank: 'R2' });
    const teamA = createTeam(db, {
      name: 'Team A',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    const teamB = createTeam(db, {
      name: 'Team B',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    const now = new Date().toISOString();
    assignPatientToTeam(db, { patientId: 'p1', teamId: teamA.team_id, effectiveAt: '2026-06-01T00:00:00.000Z' });
    assignPatientToTeam(db, { patientId: 'p2', teamId: teamA.team_id, effectiveAt: '2026-06-01T00:00:00.000Z' });
    assignPatientToTeam(db, { patientId: 'p1', teamId: teamB.team_id, effectiveAt: now });
    upsertBlob(
      db,
      'patients',
      JSON.stringify([
        { id: 'p1', nombre: 'P1' },
        { id: 'p2', nombre: 'P2' },
      ])
    );
    const counts = buildActivePatientCountByTeam(db, now);
    assert.equal(counts.get(teamA.team_id), 1);
    assert.equal(counts.get(teamB.team_id), 1);
  });

  it('listTeamsBySala returns members, joinEligible, and patientCount', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead', rank: 'R2' });
    const r1 = ensureClinicalUser(db, { clientId: 'r1join', rank: 'R1' });
    const team = createTeam(db, {
      name: 'Sala Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: leader.userId,
    });
    addTeamMember(db, team.team_id, leader.userId);
    const rows = listTeamsBySala(db, { sala: 'Sala 1', forUserId: r1.userId });
    assert.ok(rows.length >= 1);
    const row = rows.find((t) => t.team_id === team.team_id);
    assert.ok(row);
    assert.ok(Array.isArray(row.members));
    assert.equal(row.joinEligible, true);
    assert.equal(row.patientCount, 0);
    joinTeam(db, team.team_id, r1.userId);
    const after = listTeamsBySala(db, { sala: 'Sala 1', forUserId: r1.userId });
    const joined = after.find((t) => t.team_id === team.team_id);
    assert.equal(joined?.isMember, true);
  });

  it('R2 can join a team that already has two R1s', () => {
    const r2join = ensureClinicalUser(db, { clientId: 'r2-join-full', rank: 'R2', sala: 'Sala 1' });
    const r1a = ensureClinicalUser(db, { clientId: 'r1a-full', rank: 'R1', sala: 'Sala 1' });
    const r1b = ensureClinicalUser(db, { clientId: 'r1b-full', rank: 'R1', sala: 'Sala 1' });
    const team = createTeam(db, {
      name: 'Full R1 Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: r1a.userId,
    });
    addTeamMember(db, team.team_id, r1a.userId);
    addTeamMember(db, team.team_id, r1b.userId);

    const rows = listTeamsBySala(db, { sala: 'Sala 1', forUserId: r2join.userId });
    const row = rows.find((t) => t.team_id === team.team_id);
    assert.ok(row);
    assert.equal(row.joinEligible, true);

    joinTeam(db, team.team_id, r2join.userId);
    const member = db
      .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
      .get(team.team_id, r2join.userId);
    assert.ok(member);
  });

  it('R2 can be in any number of teams with own letter; R1 leads a team', () => {
    const r2 = ensureClinicalUser(db, { clientId: 'r2-two', rank: 'R2', sala: 'Sala 1' });
    const r1 = ensureClinicalUser(db, { clientId: 'r1-lead', rank: 'R1', sala: 'Sala 1' });
    const mk = (name, createdBy) => {
      const t = createTeam(db, { name, service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy });
      db.prepare(`UPDATE teams SET rotation_active = 1 WHERE team_id = ?`).run(t.team_id);
      return t;
    };
    const t1 = mk('T1', r1.userId);
    const t2 = mk('T2', r1.userId);
    const t3 = mk('T3', r1.userId);
    assert.equal(t1.leader_user_id, r1.userId);
    addTeamMember(db, t1.team_id, r2.userId, { subAreaFraction: 'A' });
    addTeamMember(db, t2.team_id, r2.userId);
    const letter = db
      .prepare(`SELECT sub_area_fraction AS f FROM team_membership WHERE team_id = ? AND user_id = ?`)
      .get(t2.team_id, r2.userId).f;
    assert.equal(letter, 'A');
    addTeamMember(db, t3.team_id, r2.userId);
    assert.ok(
      db
        .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
        .get(t3.team_id, r2.userId)
    );
  });

  it('addTeamMember keeps a non-R2 user in other teams (no move)', () => {
    const lead = ensureClinicalUser(db, { clientId: 'lead-keep', rank: 'R1', sala: 'Sala 2' });
    const r1 = ensureClinicalUser(db, { clientId: 'r1-keep', rank: 'R1', sala: 'Sala 2' });
    const mk = (name, sala) =>
      createTeam(db, { name, service: 'Sala', onCallDayIndex: 0, sala, createdBy: lead.userId });
    const teamA = mk('Team A', 'Sala 2');
    const teamB = mk('Team B', 'Sala E');
    addTeamMember(db, teamA.team_id, r1.userId, { subAreaFraction: 'A1' });
    addTeamMember(db, teamB.team_id, r1.userId, { subAreaFraction: 'B1' });
    const onTeam = db.prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`);
    assert.ok(onTeam.get(teamA.team_id, r1.userId), 'stays in team A');
    assert.ok(onTeam.get(teamB.team_id, r1.userId), 'is in team B');
  });

  it('R1 can join a team that already has two R1s with no member-count warning', () => {
    const r1a = ensureClinicalUser(db, { clientId: 'r1a-soft', rank: 'R1', sala: 'Sala 1' });
    const r1b = ensureClinicalUser(db, { clientId: 'r1b-soft', rank: 'R1', sala: 'Sala 1' });
    const r1c = ensureClinicalUser(db, { clientId: 'r1c-soft', rank: 'R1', sala: 'Sala 1' });
    const team = createTeam(db, {
      name: 'Soft R1 Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: r1a.userId,
    });
    addTeamMember(db, team.team_id, r1a.userId);
    addTeamMember(db, team.team_id, r1b.userId);

    const rows = listTeamsBySala(db, { sala: 'Sala 1', forUserId: r1c.userId });
    const row = rows.find((t) => t.team_id === team.team_id);
    assert.ok(row);
    assert.equal(row.joinEligible, true);
    assert.equal(String(row.joinWarning || ''), '');

    const { warnings } = joinTeam(db, team.team_id, r1c.userId);
    assert.ok(Array.isArray(warnings));
    assert.equal(warnings.length, 0);
    const member = db
      .prepare(`SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?`)
      .get(team.team_id, r1c.userId);
    assert.ok(member);
  });

  it('allows more than SOFT_MAX_TEAMS_PER_SALA teams with create warning but no per-team joinWarning', () => {
    for (let i = 0; i < SOFT_MAX_TEAMS_PER_SALA; i += 1) {
      const leader = ensureClinicalUser(db, {
        clientId: `sala-max-lead-${i}`,
        rank: 'R2',
        sala: 'Sala 1',
      });
      const team = createTeam(db, {
        name: `Team ${i + 1}`,
        service: 'Sala',
        onCallDayIndex: 0,
        sala: 'Sala 1',
        createdBy: leader.userId,
      });
      addTeamMember(db, team.team_id, leader.userId);
    }
    assert.match(String(getSalaTeamCountWarning(db, 'Sala 1') || ''), /recomendado máximo/);
    const joiner = ensureClinicalUser(db, {
      clientId: 'sala-max-joiner',
      rank: 'R1',
      sala: 'Sala 1',
    });
    // Directory only lists rotation_active=1; soft-cap still counts staged teams.
    const listed = listTeamsBySala(db, { sala: 'Sala 1', forUserId: joiner.userId });
    assert.ok(listed.length >= 1);
    for (const row of listed) {
      if (!row.isMember) assert.equal(String(row.joinWarning || ''), '');
    }
    const extraLeader = ensureClinicalUser(db, {
      clientId: 'sala-max-lead-extra',
      rank: 'R2',
      sala: 'Sala 1',
    });
    const extra = createTeam(db, {
      name: 'Team extra',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: extraLeader.userId,
    });
    assert.ok(extra.team_id);
    assert.equal(countTeamsInEffectiveSala(db, 'Sala 1'), SOFT_MAX_TEAMS_PER_SALA + 1);
  });

  it('fetchOrphanActiveGuardias returns entregas missing from census blob', () => {
    const u = ensureClinicalUser(db, { clientId: 'orphan-guardia', rank: 'R2' });
    const team = createTeam(db, {
      name: 'Orphan Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: u.userId,
    });
    upsertActiveGuardia(db, {
      patientId: 'orphan-patient',
      coveringUserId: u.userId,
      sourceTeamId: team.team_id,
      vitalsFrequency: '2h',
    });
    upsertActiveGuardia(db, {
      patientId: 'local-patient',
      coveringUserId: u.userId,
      sourceTeamId: team.team_id,
      vitalsFrequency: '1h',
    });
    upsertBlob(db, 'patients', JSON.stringify([{ id: 'local-patient', nombre: 'LOCAL' }]));

    const orphans = fetchOrphanActiveGuardias(db, u.userId);
    assert.equal(orphans.length, 1);
    assert.equal(orphans[0].patient_id, 'orphan-patient');
  });

  it('resolveActiveGuardia records LAN resolution tombstone', () => {
    const u = ensureClinicalUser(db, { clientId: 'resolve-tombstone', rank: 'R1' });
    const team = createTeam(db, {
      name: 'Tombstone Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: u.userId,
    });
    upsertActiveGuardia(db, {
      patientId: 'p-tombstone',
      coveringUserId: u.userId,
      sourceTeamId: team.team_id,
    });
    const res = resolveActiveGuardia(db, { patientId: 'p-tombstone' });
    assert.equal(res.resolved, true);
    const tombstones = getResolvedGuardiasMeta(db);
    assert.equal(tombstones.length, 1);
    assert.equal(tombstones[0].patient_id, 'p-tombstone');
    assert.ok(tombstones[0].assigned_at);
  });

  it('resolveActiveGuardia marks entrega as Resolved', () => {
    const u = ensureClinicalUser(db, { clientId: 'resolve-guardia', rank: 'R1' });
    const team = createTeam(db, {
      name: 'Resolve Team',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: u.userId,
    });
    upsertActiveGuardia(db, {
      patientId: 'p-resolve',
      coveringUserId: u.userId,
      sourceTeamId: team.team_id,
    });
    const res = resolveActiveGuardia(db, { patientId: 'p-resolve' });
    assert.equal(res.resolved, true);
    assert.equal(fetchActiveGuardias(db, u.userId).length, 0);
    const row = db
      .prepare(`SELECT status FROM active_guardias WHERE patient_id = ?`)
      .get('p-resolve');
    assert.equal(row.status, 'Resolved');
  });

  it('countTeamsInEffectiveSala includes teams inferred from creator', () => {
    const leader = ensureClinicalUser(db, {
      clientId: 'lead-count-sala',
      rank: 'R2',
      sala: 'Sala 2',
    });
    createTeam(db, {
      name: 'Ficticio Sintetico Casoay',
      service: 'Sala',
      onCallDayIndex: 0,
      createdBy: leader.userId,
    });
    assert.equal(countTeamsInEffectiveSala(db, 'Sala 2'), 1);
  });

  it('listTeamsBySala matches teams without sala via creator profile', () => {
    const leader = ensureClinicalUser(db, {
      clientId: 'lead-infer-sala',
      rank: 'R2',
      sala: 'Sala 2',
    });
    const r1 = ensureClinicalUser(db, { clientId: 'r1-infer-sala', rank: 'R1', sala: 'Sala 2' });
    const team = createTeam(db, {
      name: 'Legacy Team',
      service: 'Torre HU',
      onCallDayIndex: 0,
      createdBy: leader.userId,
    });
    assert.equal(effectiveTeamSala(db, team), 'Sala 2');
    addTeamMember(db, team.team_id, leader.userId);
    const rows = listTeamsBySala(db, { sala: 'Sala 2', forUserId: r1.userId });
    assert.ok(rows.some((t) => t.team_id === team.team_id));
  });

  it('claimUsername updates row and rejects duplicate', () => {
    const u1 = ensureClinicalUser(db, { clientId: 'device-a', rank: 'R1' });
    const u2 = ensureClinicalUser(db, { clientId: 'device-b', rank: 'R1' });
    claimUsername(db, { userId: u1.userId, username: 'mgarcia' });
    const row = db.prepare('SELECT username FROM users WHERE user_id = ?').get(u1.userId);
    assert.equal(row.username, 'mgarcia');
    assert.throws(
      () => claimUsername(db, { userId: u2.userId, username: 'mgarcia' }),
      /ya está en uso/
    );
  });

  it('resolveBootstrapClinicalUser prefers LAN handle over new device row', () => {
    const u1 = ensureClinicalUser(db, { clientId: 'device-a', rank: 'R1' });
    claimUsername(db, { userId: u1.userId, username: 'msalas' });
    const ghost = ensureClinicalUser(db, { clientId: 'device-b', rank: 'R1' });
    assert.notEqual(ghost.userId, u1.userId);
    const resumed = resolveBootstrapClinicalUser(db, {
      clientId: 'device-b',
      rank: 'R1',
      preferredUsername: 'msalas',
    });
    assert.equal(resumed.userId, u1.userId);
    assert.equal(resumed.username, 'msalas');
  });

  it('resolveBootstrapClinicalUser prefers stored user id', () => {
    const u1 = ensureClinicalUser(db, { clientId: 'device-a', rank: 'R2' });
    const resumed = resolveBootstrapClinicalUser(db, {
      clientId: 'other-device',
      preferredUserId: u1.userId,
    });
    assert.equal(resumed.userId, u1.userId);
  });

  it('resolveBootstrapClinicalUser ignores stale user id when LAN handle is set', () => {
    const u1 = ensureClinicalUser(db, { clientId: 'device-a', rank: 'R1' });
    claimUsername(db, { userId: u1.userId, username: 'msalas' });
    const ghost = ensureClinicalUser(db, { clientId: 'device-b', rank: 'R1' });
    const resumed = resolveBootstrapClinicalUser(db, {
      clientId: 'device-b',
      preferredUserId: ghost.userId,
      preferredUsername: 'msalas',
    });
    assert.equal(resumed.userId, u1.userId);
    assert.equal(resumed.username, 'msalas');
  });

  it('migrateTeamMemberships moves rows to recovered user', () => {
    const ghost = ensureClinicalUser(db, { clientId: 'ghost-dev', rank: 'R1' });
    const real = ensureClinicalUser(db, { clientId: 'real-dev', rank: 'R1' });
    claimUsername(db, { userId: real.userId, username: 'msalas' });
    const team = createTeam(db, {
      name: 'Equipo',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: ghost.userId,
    });
    joinTeam(db, team.team_id, ghost.userId);
    const moved = migrateTeamMemberships(db, {
      fromUserId: ghost.userId,
      toUserId: real.userId,
    });
    assert.equal(moved.moved, 1);
    const members = db
      .prepare('SELECT user_id FROM team_membership WHERE team_id = ?')
      .all(team.team_id);
    assert.equal(members.length, 1);
    assert.equal(members[0].user_id, real.userId);
  });

  it('attachClinicalIdentityByUsername returns existing LAN user', () => {
    const u1 = ensureClinicalUser(db, { clientId: 'device-a', rank: 'R1' });
    claimUsername(db, { userId: u1.userId, username: 'msalas' });
    const found = attachClinicalIdentityByUsername(db, 'msalas');
    assert.equal(found.userId, u1.userId);
    assert.throws(() => attachClinicalIdentityByUsername(db, 'nope'), /No encontramos/);
  });

  it('touchClinicalUserActivity keeps newest; profile upsert does not stamp activity', () => {
    const u = ensureClinicalUser(db, { clientId: 'activity-dev', rank: 'R2' });
    touchClinicalUserActivity(db, u.userId, '2026-06-10T10:00:00.000Z');
    let row = db.prepare('SELECT last_activity_at FROM users WHERE user_id = ?').get(u.userId);
    assert.equal(row.last_activity_at, '2026-06-10T10:00:00.000Z');
    touchClinicalUserActivity(db, u.userId, '2026-06-09T08:00:00.000Z');
    row = db.prepare('SELECT last_activity_at FROM users WHERE user_id = ?').get(u.userId);
    assert.equal(row.last_activity_at, '2026-06-10T10:00:00.000Z');
    upsertClinicalProfile(db, {
      userId: u.userId,
      clinicalName: 'Dr. Activo',
      rank: 'R2',
      sala: 'Sala 1',
    });
    row = db.prepare('SELECT last_activity_at FROM users WHERE user_id = ?').get(u.userId);
    assert.equal(row.last_activity_at, '2026-06-10T10:00:00.000Z');
  });

  it('upsertClinicalProfile requires admin code when enabling program admin', () => {
    const u = ensureClinicalUser(db, { clientId: 'device-a', rank: 'R1' });
    assert.throws(
      () =>
        upsertClinicalProfile(db, {
          userId: u.userId,
          clinicalName: 'Dr. Test',
          rank: 'R1',
          sala: 'Sala 1',
          isProgramAdmin: true,
        }),
      /Código de administración incorrecto/
    );
    setAdminAccessCode(db, { userId: u.userId, newCode: 'owner-code-1' });
    assert.throws(
      () =>
        upsertClinicalProfile(db, {
          userId: u.userId,
          clinicalName: 'Dr. Test',
          rank: 'R1',
          sala: 'Sala 1',
          isProgramAdmin: true,
          adminAccessCode: 'wrong-code',
        }),
      /Código de administración incorrecto/
    );
    const profile = upsertClinicalProfile(db, {
      userId: u.userId,
      clinicalName: 'Dr. Test',
      rank: 'R1',
      sala: 'Sala 1',
      isProgramAdmin: true,
      adminAccessCode: 'owner-code-1',
    });
    assert.equal(profile.is_program_admin, 1);
  });

  // Server admin PIN plan: rank 'Admin' gives admin powers, so raising it needs the code like the flag.
  it("upsertClinicalProfile requires the admin code to raise rank to 'Admin'", () => {
    const u = ensureClinicalUser(db, { clientId: 'device-rank', rank: 'R2' });
    const base = { userId: u.userId, clinicalName: 'Dr. Demo', sala: 'Sala 1' };
    assert.throws(() => upsertClinicalProfile(db, { ...base, rank: 'Admin' }), /Código de administración incorrecto/);
    setAdminAccessCode(db, { userId: u.userId, newCode: 'owner-code-2' });
    assert.throws(() => upsertClinicalProfile(db, { ...base, rank: 'Admin', adminAccessCode: 'wrong-code' }), /Código de administración incorrecto/);
    assert.equal(upsertClinicalProfile(db, { ...base, rank: 'Admin', adminAccessCode: 'owner-code-2' }).rank, 'Admin');
    // Already Admin: other edits need no code; turning admin off (the checkbox) lowers the rank, no code.
    assert.equal(upsertClinicalProfile(db, { ...base, clinicalName: 'Dr. Demo 2', rank: 'Admin' }).rank, 'Admin');
    assert.equal(upsertClinicalProfile(db, { ...base, rank: 'R3', isProgramAdmin: false }).rank, 'R3');
    // Server PIN mode: main passes Nube's answer; it wins over the local PIN.
    assert.throws(() => upsertClinicalProfile(db, { ...base, rank: 'Admin', adminAccessCode: 'owner-code-2', adminCodeVerified: false }), /Código de administración incorrecto/);
    assert.equal(upsertClinicalProfile(db, { ...base, rank: 'Admin', adminCodeVerified: true }).rank, 'Admin');
    upsertClinicalProfile(db, { ...base, rank: 'R3', isProgramAdmin: false });
    // A program admin (flag) already has the powers: rank 'Admin' needs no code.
    db.prepare('UPDATE users SET is_program_admin = 1 WHERE user_id = ?').run(u.userId);
    assert.equal(upsertClinicalProfile(db, { ...base, rank: 'Admin' }).rank, 'Admin');
  });

  // Rank «Admin» is no longer offered in any form (admin power = the checkbox + PIN). A user who
  // already holds it sees R1 in Mi perfil, and saving without touching the checkbox must keep it.
  it("an existing rank 'Admin' survives a profile save that sends R1..R4", () => {
    const u = ensureClinicalUser(db, { clientId: 'device-keep-admin', rank: 'R2' });
    db.prepare(`UPDATE users SET rank = 'Admin', is_program_admin = 0 WHERE user_id = ?`).run(u.userId);
    const base = { userId: u.userId, clinicalName: 'Dr. Demo', sala: 'Sala 1' };
    let p = upsertClinicalProfile(db, { ...base, rank: 'R1' });
    assert.equal(p.rank, 'Admin');
    assert.equal(p.is_program_admin, 0);
    p = upsertClinicalProfile(db, { ...base, clinicalName: 'Dr. Demo 3', rank: 'R2' });
    assert.equal(p.rank, 'Admin');
    assert.equal(p.clinical_name, 'Dr. Demo 3');
    // Only turning admin off lowers it.
    p = upsertClinicalProfile(db, { ...base, rank: 'R2', isProgramAdmin: false });
    assert.equal(p.rank, 'R2');
    assert.equal(p.is_program_admin, 0);
  });

  // The Nube admin panel carries no PIN: it can never raise anyone to rank 'Admin'.
  it("admin panel and provisioning refuse a raise to rank 'Admin' and keep a held one", () => {
    const u = ensureClinicalUser(db, { clientId: 'panel-dev', rank: 'R2' });
    claimUsername(db, { userId: u.userId, username: 'demo_panel' });
    assert.throws(() => setClinicalUserProfileFromAdmin(db, { username: 'demo_panel', rank: 'Admin' }), /Privilegios de administración/);
    assert.throws(() => setClinicalUserProfileFromAdmin(db, { username: 'demo_nuevo', rank: 'Admin' }), /Privilegios de administración/);
    assert.throws(() => provisionClinicalUserFromCloudIdentity(db, { username: 'demo_nuevo2', rank: 'Admin' }), /Privilegios de administración/);
    assert.equal(setClinicalUserProfileFromAdmin(db, { username: 'demo_panel', rank: 'R3' }).rank, 'R3');
    db.prepare(`UPDATE users SET rank = 'Admin' WHERE user_id = ?`).run(u.userId);
    // A holder shows as R1 in the panel: saving the row keeps 'Admin'; re-saving 'Admin' is fine too.
    assert.equal(setClinicalUserProfileFromAdmin(db, { username: 'demo_panel', rank: 'R1', displayName: 'Dr. Panel' }).rank, 'Admin');
    assert.equal(setClinicalUserProfileFromAdmin(db, { username: 'demo_panel', rank: 'Admin' }).rank, 'Admin');
  });

  it('updateTeam and archiveTeam require elevated roster privileges', () => {
    const r2 = ensureClinicalUser(db, { clientId: 'r2-dev', rank: 'R2' });
    const r4 = ensureClinicalUser(db, { clientId: 'r4-dev', rank: 'R4' });
    const team = createTeam(db, {
      name: 'Equipo A',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: r4.userId,
    });

    assert.throws(
      () => updateTeam(db, team.team_id, { name: 'Nuevo', callerUserId: r2.userId }),
      /privilegios de administración/
    );
    assert.throws(
      () => archiveTeam(db, team.team_id, r2.userId),
      /privilegios de administración/
    );

    const updated = updateTeam(db, team.team_id, {
      name: 'Equipo renombrado',
      sala: 'Sala 2',
      callerUserId: r4.userId,
    });
    assert.equal(updated.name, 'Equipo renombrado');
    assert.equal(updated.sala, 'Sala 2');

    const archived = archiveTeam(db, team.team_id, r4.userId);
    assert.ok(archived.archived_at);
    assert.equal(getTeamById(db, team.team_id).archived_at, archived.archived_at);
    assert.equal(
      db.prepare('SELECT COUNT(*) AS cnt FROM team_membership WHERE team_id = ?').get(team.team_id)
        .cnt,
      0
    );
  });

  it('updateTeam lets an admin manually override rotation_active', () => {
    const r4 = ensureClinicalUser(db, { clientId: 'r4-rotation', rank: 'R4' });
    createTeam(db, { name: 'A', service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy: r4.userId });
    const staged = createTeam(db, { name: 'B', service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy: r4.userId, rotationActive: 0 });
    assert.equal(staged.rotation_active, 0, 'staged only when asked');

    const movedToThisRotation = updateTeam(db, staged.team_id, { rotationActive: 1, callerUserId: r4.userId });
    assert.equal(movedToThisRotation.rotation_active, 1);

    const movedBack = updateTeam(db, staged.team_id, { rotationActive: 0, callerUserId: r4.userId });
    assert.equal(movedBack.rotation_active, 0);

    assert.throws(
      () => updateTeam(db, staged.team_id, { rotationActive: 2, callerUserId: r4.userId }),
      /Estado de rotación inválido/
    );

    // Omitting rotationActive on an unrelated edit leaves it untouched.
    const renamedOnly = updateTeam(db, staged.team_id, { name: 'B renombrado', callerUserId: r4.userId });
    assert.equal(renamedOnly.rotation_active, 0);
  });

  it('completeActiveGuardiaPendiente marks item and persists v2 JSON', () => {
    const u = ensureClinicalUser(db, { clientId: 'r1-complete', rank: 'R1' });
    const team = createTeam(db, {
      name: 'A1',
      service: 'Sala',
      onCallDayIndex: 0,
      createdBy: u.userId,
    });
    const item = createProcedimientoItem({ label: 'TAC', kind: 'imagen' });
    const pendientesJson = serializePendientesJson({ version: 2, items: [item] });
    upsertActiveGuardia(db, {
      patientId: 'p-complete',
      coveringUserId: u.userId,
      sourceTeamId: team.team_id,
      pendientesJson,
    });

    const completed = completeActiveGuardiaPendiente(db, {
      patientId: 'p-complete',
      itemId: item.id,
      completedBy: { kind: 'interno', name: 'Ana' },
    });
    assert.ok(completed?.completedAt);
    assert.equal(completed.completedBy.name, 'Ana');

    const row = fetchActiveGuardias(db).find((g) => g.patient_id === 'p-complete');
    const stored = JSON.parse(row.pendientes_json);
    assert.equal(stored.items[0].completedAt, completed.completedAt);

    const again = completeActiveGuardiaPendiente(db, {
      patientId: 'p-complete',
      itemId: item.id,
      completedBy: { kind: 'interno', name: 'Other' },
    });
    assert.equal(again.completedAt, completed.completedAt);
  });

  it('completeActiveGuardiaPendiente returns null when patient or item missing', () => {
    assert.equal(
      completeActiveGuardiaPendiente(db, {
        patientId: 'missing',
        itemId: 'x',
        completedBy: { kind: 'interno' },
      }),
      null
    );
  });

  it('getClinicalScopeContext includes active patient team assignments', () => {
    const admin = programAdmin(db, 'admin-scope');
    const team = createTeam(db, {
      name: 'Equipo A',
      service: 'Sala',
      onCallDayIndex: 1,
      sala: 'Sala 1',
      createdBy: admin.userId,
    });
    assignPatientToTeam(db, {
      patientId: 'p-active',
      teamId: team.team_id,
      effectiveAt: '2026-06-01T00:00:00Z',
    });
    const ctx = getClinicalScopeContext(db, admin.userId);
    assert.ok(Array.isArray(ctx.assignments));
    assert.equal(
      ctx.assignments.some((row) => row.patient_id === 'p-active' && row.team_id === team.team_id),
      true
    );
  });

  it('getClinicalScopeContext includes teams_archived for month handoff', () => {
    const admin = programAdmin(db, 'admin-arch');
    const team = createTeam(db, {
      name: 'Dr. Fer',
      service: 'Sala',
      onCallDayIndex: 1,
      sala: 'Sala 2',
      subAreaFraction: 'B',
      createdBy: admin.userId,
    });
    archiveTeam(db, team.team_id, admin.userId);
    const ctx = getClinicalScopeContext(db, admin.userId);
    assert.ok(Array.isArray(ctx.teams_archived));
    assert.ok(ctx.teams_archived.some((t) => t.team_id === team.team_id && t.name === 'Dr. Fer'));
    assert.equal(ctx.teams.some((t) => t.team_id === team.team_id), false);
  });

  it('archiveTeam unassigns the patients that were on the team', () => {
    const admin = programAdmin(db, 'admin');
    const team = createTeam(db, {
      name: 'Dr. Fer',
      service: 'Sala',
      onCallDayIndex: 1,
      sala: 'Sala 2',
      subAreaFraction: 'B',
      createdBy: admin.userId,
    });
    const other = createTeam(db, {
      name: 'Dra. Leslie',
      service: 'Sala',
      onCallDayIndex: 2,
      sala: 'Sala 2',
      subAreaFraction: 'C',
      createdBy: admin.userId,
    });
    const past = '2026-06-01T00:00:00.000Z';
    assignPatientToTeam(db, { patientId: 'p-arch', teamId: team.team_id, effectiveAt: past });
    assignPatientToTeam(db, { patientId: 'p-live', teamId: other.team_id, effectiveAt: past });
    archiveTeam(db, team.team_id, admin.userId);
    assert.equal(fetchActivePatientTeamId(db, 'p-arch'), null);
    assert.equal(fetchActivePatientTeamId(db, 'p-live'), other.team_id);
  });

  it('fetchIncomingAssignments uses only patients columns present in schema', () => {
    const admin = programAdmin(db, 'admin');
    upsertRotationCycle(db, {
      monthEndAt: '2026-05-31T23:59:59',
      effectiveAt: '2026-06-01T00:00:00',
      previewDays: 2,
      createdBy: admin.userId,
    });
    db.prepare(`INSERT INTO patients (id) VALUES ('p-incoming')`).run();
    const team = createTeam(db, {
      name: 'Sala 2',
      service: 'Sala',
      onCallDayIndex: 1,
      sala: 'Sala 2',
      createdBy: admin.userId,
    });
    assignPatientToTeam(db, {
      patientId: 'p-incoming',
      teamId: team.team_id,
      effectiveAt: '2026-06-01T00:00:00',
    });
    const nowIso = '2026-05-30T12:00:00';
    const rows = fetchIncomingAssignments(db, nowIso);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].patient_id, 'p-incoming');
    assert.doesNotThrow(() => getClinicalScopeContext(db));
  });

  it('listDirectoryUsers lists registered handles and hides teammates without @usuario', () => {
    const admin = ensureClinicalUser(db, {
      clientId: 'admin-dir',
      rank: 'R4',
      clinicalName: 'Admin',
    });
    claimUsername(db, { userId: admin.userId, username: 'admin_dir' });

    const legacy = ensureClinicalUser(db, {
      clientId: 'lc_pending_device',
      rank: 'R1',
      clinicalName: 'Residente Pendiente',
      sala: 'Sala 1',
    });
    const team = createTeam(db, {
      name: 'Equipo dir',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 1',
      createdBy: admin.userId,
    });
    addTeamMember(db, team.team_id, legacy.userId);

    const listed = listDirectoryUsers(db);
    const adminRow = listed.find((u) => u.user_id === admin.userId);
    const legacyRow = listed.find((u) => u.user_id === legacy.userId);
    assert.ok(adminRow);
    assert.equal(adminRow.lanDirectoryPending, false);
    assert.equal(legacyRow, undefined);
  });

  it('deleteDirectoryUser removes user and blocks listDirectoryUsers', () => {
    const admin = ensureClinicalUser(db, {
      clientId: 'admin-del',
      rank: 'R4',
      clinicalName: 'Admin Del',
    });
    claimUsername(db, { userId: admin.userId, username: 'admin_del' });

    const target = ensureClinicalUser(db, {
      clientId: 'target-del-device',
      rank: 'R1',
      clinicalName: 'Borrar Yo',
      sala: 'Sala 1',
    });
    claimUsername(db, { userId: target.userId, username: 'borrar_yo' });
    const team = createTeam(db, {
      name: 'Equipo del',
      service: 'Sala',
      onCallDayIndex: 1,
      createdBy: admin.userId,
      sala: 'Sala 1',
    });
    joinTeam(db, team.team_id, target.userId);

    deleteDirectoryUser(db, {
      targetUserId: target.userId,
      callerUserId: admin.userId,
    });

    assert.equal(
      db.prepare('SELECT 1 AS ok FROM users WHERE user_id = ?').get(target.userId),
      undefined
    );
    assert.equal(
      db
        .prepare('SELECT 1 AS ok FROM team_membership WHERE team_id = ? AND user_id = ?')
        .get(team.team_id, target.userId),
      undefined
    );
    const listed = listDirectoryUsers(db);
    assert.ok(!listed.some((u) => u.user_id === target.userId));
    assert.throws(
      () =>
        deleteDirectoryUser(db, {
          targetUserId: admin.userId,
          callerUserId: admin.userId,
        }),
      /No puedes eliminar tu propio usuario/
    );
  });

  it('promotes explicitly staged teams on nueva rotación', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-rot-stage', rank: 'R4' });
    const r1 = ensureClinicalUser(db, { clientId: 'r1-rot-stage', rank: 'R1' });
    const current = createTeam(db, {
      name: 'Dr. Fer',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 2',
      createdBy: leader.userId,
    });
    assert.equal(current.rotation_active, 1);
    const incoming = createTeam(db, {
      name: 'Dra. Leslie',
      service: 'Sala',
      onCallDayIndex: 0,
      sala: 'Sala 2',
      createdBy: leader.userId,
      rotationActive: 0,
    });
    assert.equal(incoming.rotation_active, 0);

    const browse = listTeamsBySala(db, { sala: 'Sala 2', forUserId: r1.userId });
    assert.ok(browse.some((t) => t.team_id === current.team_id));
    // Staged teams are self-joinable too, so residents can claim their spot early.
    assert.ok(browse.some((t) => t.team_id === incoming.team_id));

    addTeamMember(db, incoming.team_id, r1.userId);
    const rendererTeams = listTeamsForRenderer(db, r1.userId);
    assert.ok(rendererTeams.some((t) => t.team_id === incoming.team_id));

    archiveRotationAndTeams(db);
    assert.ok(getTeamById(db, current.team_id).archived_at);
    assert.equal(getTeamById(db, incoming.team_id).rotation_active, 1);
    assert.equal(getTeamById(db, incoming.team_id).archived_at, null);
  });

  it('a new team in a sala that already has an active team starts active', () => {
    const leader = ensureClinicalUser(db, { clientId: 'lead-rot-new', rank: 'R4' });
    const base = { service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy: leader.userId };
    assert.equal(createTeam(db, { ...base, name: 'Primero' }).rotation_active, 1);
    assert.equal(createTeam(db, { ...base, name: 'Segundo' }).rotation_active, 1);
  });
});
