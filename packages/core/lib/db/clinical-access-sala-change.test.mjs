/** Saving a profile must not take the user off a team unless the ward really changed (2026-12-16). Synthetic data only. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import {
  addTeamMember,
  claimUsername,
  createTeam,
  ensureClinicalUser,
  getMembershipRemovals,
  listTeamsForRenderer,
  removeTeamMember,
  setClinicalUserProfileFromAdmin,
  upsertClinicalProfile,
} from './clinical-access-db.mjs';
import { exportClinicalOpsSnapshot } from './clinical-ops-sync-export.mjs';
import { mergeClinicalOpsSnapshot } from './clinical-ops-sync-merge.mjs';
import { runRotationMonthTick } from './clinical-access-rotation-month.mjs';
import { nextRotationMonth } from './rotation-month.mjs';

function openDb() {
  const db = new Database(':memory:');
  applyMigrations(db);
  return db;
}

/** A user of ward `sala` who is in one live team per ward in `teamSalas`. */
function userInTeams(sala, teamSalas) {
  const db = openDb();
  const { userId } = ensureClinicalUser(db, { clientId: 'dev-a', rank: 'R2', sala, clinicalName: 'Demo Uno' });
  claimUsername(db, { userId, username: 'demo_uno' });
  const ids = teamSalas.map((teamSala) => {
    const team = createTeam(db, { name: `Equipo ${teamSala}`, service: 'Sala', onCallDayIndex: 0, sala: teamSala, rotationMonth: 'current' });
    addTeamMember(db, team.team_id, userId);
    return team.team_id;
  });
  return { db, userId, ids };
}

const teamsOf = (db, userId) =>
  db.prepare('SELECT team_id FROM team_membership WHERE user_id = ?').all(userId).map((r) => r.team_id).sort();

describe('profile save and team membership', () => {
  it('a save with the same ward keeps the team of another ward, here and on a peer', () => {
    const { db, userId, ids } = userInTeams('Sala 1', ['Sala 2']);
    const peer = openDb();
    mergeClinicalOpsSnapshot(peer, exportClinicalOpsSnapshot(db));
    upsertClinicalProfile(db, { userId, clinicalName: 'Demo Uno', rank: 'R2', sala: 'Sala 1' });
    mergeClinicalOpsSnapshot(peer, exportClinicalOpsSnapshot(db));
    assert.deepEqual(teamsOf(db, userId), ids);
    assert.deepEqual(teamsOf(peer, userId), ids);
    assert.deepEqual(getMembershipRemovals(db), []);
  });

  it('an admin who edits only the rank keeps the team', () => {
    const { db, userId, ids } = userInTeams('Sala 1', ['Sala 2']);
    setClinicalUserProfileFromAdmin(db, { username: 'demo_uno', rank: 'R3', sala: 'Sala 1' });
    assert.deepEqual(teamsOf(db, userId), ids);
  });

  it('a real ward change leaves only the teams of the old ward', () => {
    for (const save of [
      (db, userId) => upsertClinicalProfile(db, { userId, clinicalName: 'Demo Uno', rank: 'R2', sala: 'Sala 2' }),
      (db) => setClinicalUserProfileFromAdmin(db, { username: 'demo_uno', rank: 'R2', sala: 'Sala 2' }),
    ]) {
      const { db, userId, ids } = userInTeams('Sala 1', ['Sala 1', 'Sala 2', 'Sala E']);
      save(db, userId);
      assert.deepEqual(teamsOf(db, userId), [ids[1], ids[2]].sort());
      assert.deepEqual(getMembershipRemovals(db).map((r) => r.team_id), [ids[0]]);
    }
  });
});

/**
 * Two computers that know the same person under two different user ids.
 * The admin computer made its own row for @demo_uno before the first sync.
 */
function twoComputers() {
  const { db: own, userId, ids } = userInTeams('Sala 1', ['Sala 1']);
  const admin = openDb();
  const peerRow = ensureClinicalUser(admin, { clientId: 'dev-b', rank: 'R2', sala: 'Sala 1', clinicalName: 'Demo Uno' });
  claimUsername(admin, { userId: peerRow.userId, username: 'demo_uno' });
  const pull = (to, snapshot) => mergeClinicalOpsSnapshot(to, snapshot);
  pull(admin, exportClinicalOpsSnapshot(own));
  const onTeam = (db) =>
    db.prepare(`SELECT COUNT(*) AS n FROM team_membership m JOIN users u ON u.user_id = m.user_id
      WHERE m.team_id = ? AND u.username = 'demo_uno'`).get(ids[0]).n;
  return { own, admin, userId, adminUserId: peerRow.userId, teamId: ids[0], pull, onTeam };
}

describe('leave first, join later, then merge', () => {
  it('the later join wins on both computers, also when an old copy brings the leave back', () => {
    const { own, admin, userId, adminUserId, teamId, pull, onTeam } = twoComputers();
    assert.notEqual(userId, adminUserId);
    removeTeamMember(own, teamId, userId);
    const oldCopyWithLeave = exportClinicalOpsSnapshot(own);
    pull(admin, oldCopyWithLeave);
    assert.deepEqual([onTeam(own), onTeam(admin)], [0, 0]);

    addTeamMember(own, teamId, userId);
    for (let round = 0; round < 3; round += 1) {
      pull(admin, exportClinicalOpsSnapshot(own));
      pull(own, oldCopyWithLeave);
      pull(admin, oldCopyWithLeave);
      pull(own, exportClinicalOpsSnapshot(admin));
      assert.deepEqual([onTeam(own), onTeam(admin)], [1, 1], `round ${round}`);
    }
  });

  it('an admin add on a computer that knows the leave puts the user back on his own computer', () => {
    const { own, admin, userId, adminUserId, teamId, pull, onTeam } = twoComputers();
    removeTeamMember(own, teamId, userId);
    pull(admin, exportClinicalOpsSnapshot(own));
    addTeamMember(admin, teamId, adminUserId);
    pull(own, exportClinicalOpsSnapshot(admin));
    pull(admin, exportClinicalOpsSnapshot(own));
    assert.deepEqual([onTeam(own), onTeam(admin)], [1, 1]);
  });

  it('an admin whose old copy still shows the user on the team cannot repair him with a cycle change', () => {
    const { own, admin, userId, adminUserId, teamId, pull, onTeam } = twoComputers();
    removeTeamMember(own, teamId, userId);
    assert.deepEqual([onTeam(own), onTeam(admin)], [0, 1]);
    addTeamMember(admin, teamId, adminUserId, { subAreaFraction: 'A' });
    pull(own, exportClinicalOpsSnapshot(admin));
    pull(admin, exportClinicalOpsSnapshot(own));
    assert.deepEqual([onTeam(own), onTeam(admin)], [0, 0]);
  });
});

describe('planning next month while this month is live', () => {
  for (const nextSala of ['Sala 1', 'Sala 2']) {
    it(`joining a next-month team of ${nextSala} and setting that ward early keeps this month's team until day 1`, () => {
      const { db, userId, ids } = userInTeams('Sala 1', ['Sala 1']);
      const peer = openDb();
      const next = createTeam(db, { name: 'Equipo siguiente', service: 'Sala', onCallDayIndex: 1, sala: nextSala, rotationMonth: 'next' }).team_id;
      addTeamMember(db, next, userId);
      upsertClinicalProfile(db, { userId, clinicalName: 'Demo Uno', rank: 'R2', sala: nextSala });
      setClinicalUserProfileFromAdmin(db, { username: 'demo_uno', rank: 'R2', sala: nextSala });
      const sync = () => {
        mergeClinicalOpsSnapshot(peer, exportClinicalOpsSnapshot(db));
        mergeClinicalOpsSnapshot(db, exportClinicalOpsSnapshot(peer), null, userId);
      };
      for (let round = 0; round < 3; round += 1) sync();
      const both = [ids[0], next].sort();
      assert.deepEqual([teamsOf(db, userId), teamsOf(peer, userId)], [both, both]);
      const live = listTeamsForRenderer(db, userId).filter((t) => t.rotation_active === 1);
      assert.deepEqual(live.map((t) => t.team_id), ids);

      // Day 1: leaves only the old team, and no leave hits the new one after the syncs.
      const day1 = new Date(`${nextRotationMonth()}-02T18:00:00Z`);
      runRotationMonthTick(db, userId, day1);
      for (let round = 0; round < 3; round += 1) sync();
      assert.deepEqual([teamsOf(db, userId), teamsOf(peer, userId)], [[next], [next]]);
      assert.deepEqual(getMembershipRemovals(db).map((r) => r.team_id), ids);
    });
  }
});
