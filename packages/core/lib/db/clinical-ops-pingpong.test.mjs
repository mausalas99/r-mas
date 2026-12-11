// Two desktops in one sala room. Each pulls the room's clinicalOps, merges it, and
// pushes its own whole sala export back when the export holds a row the room copy
// lacks (clinicalOpsHasRowsRoomLacks, the v8.6.2 re-push rule). The pair must settle.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import { ensureClinicalUser, claimUsername, createTeam, addTeamMember, removeTeamMember, assignPatientToTeam } from './clinical-access-db.mjs';
import { mergeClinicalOpsSnapshot } from './clinical-ops-sync.mjs';
import { persistMembershipRemovals, persistMembershipRejoins, getMembershipRemovals, getMembershipRejoins } from './clinical-access-directory.mjs';
import { exportClinicalOpsSnapshotForSala } from './clinical-ops-sync-export.mjs';
import { clinicalOpsHasRowsRoomLacks } from '../../public/js/features/cloud-sync/cloud-clinical-ops-sala.mjs';
import { mergeClinicalOpsLww } from '../../cloud/sync-worker/src/clinical-ops-lww.js';
import { applyOps } from '../../cloud/sync-worker/src/lww.js';

const SALA = 'Torre HU';
const T0 = new Date('2026-12-10T15:00:00.000Z');

function openDb() {
  const db = new Database(':memory:');
  applyMigrations(db);
  return db;
}
function user(db, handle, sala = SALA) {
  const u = ensureClinicalUser(db, { clientId: handle, rank: 'R2', sala, clinicalName: handle });
  claimUsername(db, { userId: u.userId, username: handle });
  return u.userId;
}

/** Run the ping-pong; returns how many pushes happened in `rounds` rounds of A then B. */
function pingPong(a, aSelf, b, bSelf, room, rounds = 6) {
  let pushes = 0;
  const log = [];
  for (let r = 0; r < rounds; r += 1) {
    for (const [name, db, self] of [['A', a, aSelf], ['B', b, bSelf]]) {
      mergeClinicalOpsSnapshot(db, room, null, self);
      const local = exportClinicalOpsSnapshotForSala(db, SALA);
      if (clinicalOpsHasRowsRoomLacks(local, room)) {
        room = local;
        pushes += 1;
        log.push(`${r}${name}`);
      }
    }
  }
  return { pushes, log, room };
}

function twoDesktops() {
  const a = openDb();
  const owner = user(a, 'drowner');
  const t = createTeam(a, { name: 'Equipo 1', service: 'Sala', onCallDayIndex: 0, sala: SALA, createdBy: owner, rotationMonth: 'current' }, T0);
  addTeamMember(a, t.team_id, owner);
  const b = openDb();
  mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshotForSala(a, SALA));
  const other = user(b, 'drother');
  addTeamMember(b, t.team_id, other);
  return { a, b, owner, other, teamId: t.team_id };
}

describe('two desktops settle (v8.6.2 re-push rule)', () => {
  it('baseline: plain members, one leave', () => {
    const { a, b, owner, other, teamId } = twoDesktops();
    removeTeamMember(b, teamId, other);
    const res = pingPong(a, owner, b, other, exportClinicalOpsSnapshotForSala(b, SALA));
    console.log('baseline', res.log);
    assert.ok(res.pushes <= 2, res.log.join(' '));
  });

  it('phone rejoin under a server UUID for the owner handle', () => {
    const { a, b, owner, other, teamId } = twoDesktops();
    removeTeamMember(a, teamId, owner);
    let { room } = pingPong(a, owner, b, other, exportClinicalOpsSnapshotForSala(a, SALA), 2);
    // The phone's doc: same handle, server UUID, rejoin + membership under the UUID.
    const uuid = '5f3c1a2b-0000-4000-8000-00000000abcd';
    const later = new Date().toISOString();
    room = {
      ...room,
      clinical_users: [...room.clinical_users.filter((u) => u.username !== 'drowner'), { user_id: uuid, username: 'drowner', rank: 'R2', clinical_name: 'drowner', sala: SALA }],
      team_membership: [...room.team_membership, { team_id: teamId, user_id: uuid }],
      team_membership_rejoins: [...(room.team_membership_rejoins || []), { team_id: teamId, user_id: uuid, joined_at: later }],
    };
    const res = pingPong(a, owner, b, other, room);
    console.log('phone', res.log);
    const inB = !!b.prepare('SELECT 1 FROM team_membership tm JOIN users u ON u.user_id = tm.user_id WHERE tm.team_id = ? AND u.username = ?').get(teamId, 'drowner');
    const inA = !!a.prepare('SELECT 1 FROM team_membership WHERE team_id = ? AND user_id = ?').get(teamId, owner);
    console.log('owner in team: A', inA, 'B', inB);
    assert.ok(inA && inB, 'rejoin kept on both desktops');
    assert.ok(res.pushes <= 2, res.log.join(' '));
  });

  it('a patient moved to a team of another sala the peer does not hold', () => {
    const { a, b, owner, other, teamId } = twoDesktops();
    const elsewhere = createTeam(a, { name: 'Otra sala', service: 'Sala', onCallDayIndex: 0, sala: 'UX', createdBy: owner, rotationMonth: 'current' }, T0);
    assignPatientToTeam(a, { patientId: 'p-move', teamId, effectiveAt: '2026-12-10T10:00:00.000Z' });
    assignPatientToTeam(a, { patientId: 'p-move', teamId: elsewhere.team_id, effectiveAt: '2026-12-10T11:00:00.000Z' });
    const res = pingPong(a, owner, b, other, exportClinicalOpsSnapshotForSala(b, SALA));
    console.log('move', res.log);
    assert.ok(res.pushes <= 2, res.log.join(' '));
  });

  it('a team with no sala, made by a user whose sala differs per desktop', () => {
    const { a, b, owner, other } = twoDesktops();
    const noSala = createTeam(b, { name: 'Sin sala', service: 'Sala', onCallDayIndex: 0, sala: null, createdBy: other, rotationMonth: 'current' }, T0);
    addTeamMember(b, noSala.team_id, other);
    // A holds an older copy of the creator, still in another sala.
    const room0 = exportClinicalOpsSnapshotForSala(b, SALA);
    mergeClinicalOpsSnapshot(a, room0, null, owner);
    a.prepare('UPDATE users SET sala = ? WHERE user_id = ?').run('UX', other);
    const res = pingPong(a, owner, b, other, room0);
    console.log('nosala', res.log);
    assert.ok(res.pushes <= 2, res.log.join(' '));
  });

  // Rows from the phone's probe at rev 54891 (ids synthetic): a membership row, a leave
  // on 1 Dec 21:56:57 and an older rejoin on 1 Dec 12:35:36. The phone adds a rejoin now.
  it('probe rows: a rejoin stamped today survives the desktop merge and export', () => {
    const b = openDb();
    const other = user(b, 'drother');
    const uid = '0aa00000-0000-4000-8000-0000000000a1';
    b.prepare(`INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala)
      VALUES (?, 'drowner', '', 'R1', '', '', 'drowner', ?)`).run(uid, SALA);
    const t = createTeam(b, { name: 'Equipo 1', service: 'Sala', onCallDayIndex: 0, sala: SALA, createdBy: other, rotationMonth: 'current' }, T0);
    addTeamMember(b, t.team_id, other);
    b.prepare('INSERT INTO team_membership (team_id, user_id) VALUES (?, ?)').run(t.team_id, uid);
    persistMembershipRemovals(b, [{ team_id: t.team_id, user_id: uid, removed_at: '2026-12-01T21:56:57.000Z' }]);
    persistMembershipRejoins(b, [{ team_id: t.team_id, user_id: uid, joined_at: '2026-12-01T12:35:36.000Z' }]);

    const phone = exportClinicalOpsSnapshotForSala(b, SALA);
    const today = '2026-12-10T20:03:49.123Z';
    phone.team_membership_rejoins = phone.team_membership_rejoins.filter((r) => r.user_id !== uid)
      .concat([{ team_id: t.team_id, user_id: uid, joined_at: today }]);
    if (!phone.team_membership.some((r) => r.user_id === uid)) phone.team_membership.push({ team_id: t.team_id, user_id: uid });

    const stats = mergeClinicalOpsSnapshot(b, phone, null, other);
    const out = exportClinicalOpsSnapshotForSala(b, SALA);
    const mine = (rows) => (rows || []).filter((r) => r.user_id === uid);
    console.log('probe stats', JSON.stringify(stats.stats ?? stats));
    console.log('probe rej', JSON.stringify(mine(out.team_membership_rejoins)), 'rem', JSON.stringify(mine(out.team_membership_removals)), 'mem', mine(out.team_membership).length);
    console.log('probe db rej', JSON.stringify(mine(getMembershipRejoins(b))), 'db rem', JSON.stringify(mine(getMembershipRemovals(b))));
    assert.deepEqual(mine(out.team_membership_rejoins).map((r) => r.joined_at), [today]);
    assert.deepEqual(mine(out.team_membership_removals), []);
    assert.equal(mine(out.team_membership).length, 1);
  });

  // Desktop A knows the owner under its own local id; desktop B under the server-side id.
  // Same handle, two ids. B must still merge A's doc (and take the rejoin) without failing.
  it('same handle under two ids: B merges A and keeps a newer rejoin', () => {
    const a = openDb();
    const owner = user(a, 'drowner');
    const t = createTeam(a, { name: 'Equipo 1', service: 'Sala', onCallDayIndex: 0, sala: SALA, createdBy: owner, rotationMonth: 'current' }, T0);
    addTeamMember(a, t.team_id, owner);
    persistMembershipRejoins(a, [{ team_id: t.team_id, user_id: owner, joined_at: '2026-12-10T20:03:49.123Z' }]);
    const b = openDb();
    const other = user(b, 'drother');
    const uid = '0aa00000-0000-4000-8000-0000000000a1';
    b.prepare(`INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala)
      VALUES (?, 'drowner', '', 'R1', '', '', 'drowner', ?)`).run(uid, SALA);
    let threw = null;
    try {
      mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshotForSala(a, SALA), null, other);
    } catch (err) {
      threw = err;
    }
    console.log('twoids threw', threw && (threw.code || '') + ' ' + threw.message);
    const out = exportClinicalOpsSnapshotForSala(b, SALA);
    const ids = out.clinical_users.filter((u) => u.username === 'drowner').map((u) => u.user_id);
    console.log('twoids ids', JSON.stringify(ids), 'rej', JSON.stringify(out.team_membership_rejoins), 'mem', JSON.stringify(out.team_membership));
    assert.equal(threw, null);
  });

  // Unsealed room: the Worker merges each push into the stored doc (mergeClinicalOpsLww)
  // instead of replacing it. The owner left on 1 Dec, then rejoined today on desktop A.
  function workerPingPong(a, aSelf, b, bSelf, room, workerMerge, rounds = 6) {
    let pushes = 0;
    for (let r = 0; r < rounds; r += 1) {
      for (const [db, self] of [[a, aSelf], [b, bSelf]]) {
        mergeClinicalOpsSnapshot(db, room, null, self);
        const local = exportClinicalOpsSnapshotForSala(db, SALA);
        if (clinicalOpsHasRowsRoomLacks(local, room)) {
          room = workerMerge(room, local);
          pushes += 1;
        }
      }
    }
    return { pushes, room };
  }
  function leftThenRejoined() {
    const { a, b, owner, other, teamId } = twoDesktops();
    persistMembershipRemovals(a, [{ team_id: teamId, user_id: owner, removed_at: '2026-12-01T21:56:57.000Z' }]);
    persistMembershipRejoins(a, [{ team_id: teamId, user_id: owner, joined_at: '2026-12-01T12:35:36.000Z' }]);
    const room = exportClinicalOpsSnapshotForSala(a, SALA);
    persistMembershipRejoins(a, [{ team_id: teamId, user_id: owner, joined_at: '2026-12-10T20:03:45.123Z' }]);
    return { a, b, owner, other, room };
  }

  it('Worker merge with first-stamp-wins (before 2026-12-10): pushes every round', () => {
    const firstWins = (prev, next) => {
      const keep = (x, y) => [...new Map([...(y || []), ...(x || [])].map((r) => [`${r.team_id}\0${r.user_id}`, r])).values()];
      const out = mergeClinicalOpsLww(prev, next);
      out.team_membership_rejoins = keep(prev.team_membership_rejoins, next.team_membership_rejoins);
      out.team_membership_removals = keep(prev.team_membership_removals, next.team_membership_removals);
      return out;
    };
    const { a, b, owner, other, room } = leftThenRejoined();
    const res = workerPingPong(a, owner, b, other, room, firstWins);
    assert.equal(res.pushes, 12, 'both desktops push every round, for ever');
  });

  it('Worker merge with newest-stamp-wins: settles, owner IN on both desktops and in the room', () => {
    const { a, b, owner, other, room } = leftThenRejoined();
    const res = workerPingPong(a, owner, b, other, room, mergeClinicalOpsLww);
    assert.ok(res.pushes <= 2, `pushes ${res.pushes}`);
    // A desktop that re-adds the member row stamps its own rejoin (now): still after the leave.
    const [rejoin] = res.room.team_membership_rejoins.filter((r) => r.user_id === owner).map((r) => r.joined_at);
    assert.ok(rejoin >= '2026-12-10T20:03:45.123Z', rejoin);
    for (const db of [a, b]) {
      assert.ok(db.prepare('SELECT 1 FROM team_membership WHERE user_id = ?').get(owner), 'owner is a member');
    }
  });

  // v8.6.2 main pull: a desktop folds the PEER's raw pushed doc (one op per pull) and
  // compares its export with that, not with the Worker's merged doc. Each desktop prunes
  // a row the other holds, so each raw doc always "lacks" a row: before the Worker no-op
  // both re-pushed once a minute for ever (live log 2026-12-10 14:12-14:14).
  /**
   * One desktop's turn: pull the peer's new raw doc (merge, then prune its row), and
   * push its own export when that raw doc lacks a local row. Returns the doc it pushed.
   */
  function rawFoldTurn(sim, desk, minute) {
    const { lastRaw } = sim;
    // A desktop re-checks only after it pulled something new (the first push starts it).
    const fresh = lastRaw ? lastRaw.by !== desk.who && desk.seen !== lastRaw : desk.who === 'A';
    if (!fresh) return;
    if (lastRaw) {
      desk.seen = lastRaw;
      mergeClinicalOpsSnapshot(desk.db, lastRaw.doc, null, desk.self);
      desk.db.prepare('DELETE FROM patient_team_assignment WHERE patient_id = ?').run(desk.prunes);
    }
    const local = exportClinicalOpsSnapshotForSala(desk.db, SALA);
    if (lastRaw && !clinicalOpsHasRowsRoomLacks(local, lastRaw.doc)) return;
    sim.attempts += 1;
    const at = new Date(Date.UTC(2026, 11, 10, 20, minute, desk.who === 'A' ? 0 : 30)).toISOString();
    const res = applyOps(sim.state, [{ path: 'clinicalOps', value: local, updatedAt: at, actorId: desk.who }], desk.who);
    if (sim.workerNoop && !res.applied.length) return; // no-op: no revision, no broadcast, nothing to pull
    sim.applied += 1;
    if (res.applied.length) sim.state = res.state;
    sim.lastRaw = { by: desk.who, doc: local };
  }

  function runRawFold(workerNoop) {
    const { a, b, owner, other, teamId } = twoDesktops();
    assignPatientToTeam(a, { patientId: 'pa', teamId, effectiveAt: '2026-12-10T10:00:00.000Z' });
    assignPatientToTeam(b, { patientId: 'pb', teamId, effectiveAt: '2026-12-10T11:00:00.000Z' });
    // A desktop stamps created_at (1 s clock) when it first stores a user, so a copied
    // user's row differs between desktops in real life. Set it on purpose: the test
    // must not pass only when both desktops are built inside one second.
    b.prepare('UPDATE users SET created_at = ? WHERE user_id = ?').run('2026-12-10 09:00:01', owner);
    const desks = [
      { who: 'A', db: a, self: owner, prunes: 'pb', seen: null },
      { who: 'B', db: b, self: other, prunes: 'pa', seen: null },
    ];
    const sim = {
      workerNoop,
      state: { revision: 0, entries: [], entityVersions: {}, todos: {}, agenda: [], labSidecars: {}, tombstones: {}, clinicalOps: null },
      lastRaw: null,
      attempts: 0,
      applied: 0,
    };
    for (let minute = 0; minute < 6; minute += 1) {
      for (const desk of desks) rawFoldTurn(sim, desk, minute);
    }
    return sim;
  }

  it('raw-fold compare with a pruned row each: endless before the Worker no-op', () => {
    const res = runRawFold(false);
    assert.equal(res.attempts, 12, 'both desktops push every minute');
  });

  it('raw-fold compare with a pruned row each: the Worker no-op stops it after one round', () => {
    const { attempts, applied, state } = runRawFold(true);
    assert.ok(applied <= 3, `applied ${applied}`);
    assert.ok(attempts <= applied + 2, `attempts ${attempts}, applied ${applied}`);
    const pids = state.clinicalOps.patient_team_assignment.map((r) => r.patient_id).sort();
    assert.deepEqual(pids, ['pa', 'pb'], 'the room keeps both rows');
  });
});
