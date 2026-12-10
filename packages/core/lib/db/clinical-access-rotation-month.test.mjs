import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import {
  ensureClinicalUser,
  claimUsername,
  createTeam,
  updateTeam,
  addTeamMember,
  getMembershipRemovals,
  getArchivedTeamsMeta,
  assignPatientToTeam,
  fetchActivePatientTeamId,
  upsertActiveGuardia,
  listTeamsForRenderer,
} from './clinical-access-db.mjs';
import {
  promoteDueStagedTeams,
  switchUserToNextRotation,
  runRotationMonthTick,
} from './clinical-access-rotation-month.mjs';
import { exportClinicalOpsSnapshot, mergeClinicalOpsSnapshot } from './clinical-ops-sync.mjs';
import { listTeamsBySala, resolveTeamByInviteCode } from './clinical-access-teams-query.mjs';
import {
  currentRotationMonth,
  nextRotationMonth,
  daysLeftInRotationMonth,
  defaultCreateRotationChoice,
  rotationMonthNameEs,
} from './rotation-month.mjs';

// Mexico City is UTC-6 all year (no DST since 2022).
const DEC_10 = new Date('2026-12-10T18:00:00.000Z');
const DEC_28 = new Date('2026-12-28T18:00:00.000Z');
const DEC_31_LATE = new Date('2027-01-01T05:30:00.000Z'); // 23:30 on Dec 31 in CDMX
const JAN_1 = new Date('2027-01-01T06:05:00.000Z'); // 00:05 on Jan 1 in CDMX

function openDb() {
  const db = new Database(':memory:');
  applyMigrations(db);
  return db;
}

function makeUser(db, handle, rank = 'R1', sala = 'Sala 1') {
  const user = ensureClinicalUser(db, { clientId: handle, rank, sala });
  claimUsername(db, { userId: user.userId, username: handle });
  return user.userId;
}

function team(db, name, createdBy, rotationMonth, now, extra = {}) {
  return createTeam(
    db,
    { name, service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy, rotationMonth, ...extra },
    now
  );
}

const row = (db, teamId) => db.prepare('SELECT * FROM teams WHERE team_id = ?').get(teamId);
const isMember = (db, teamId, userId) =>
  !!db.prepare('SELECT 1 FROM team_membership WHERE team_id = ? AND user_id = ?').get(teamId, userId);

describe('rotation month helper (Mexico City)', () => {
  it('uses Mexico City, not UTC, at the month edge', () => {
    assert.equal(currentRotationMonth(DEC_31_LATE), '2026-12');
    assert.equal(currentRotationMonth(JAN_1), '2027-01');
    assert.equal(nextRotationMonth(DEC_31_LATE), '2027-01');
    assert.equal(rotationMonthNameEs('2027-01'), 'enero');
  });

  it('defaults to next month only in the last 5 days', () => {
    assert.equal(daysLeftInRotationMonth(DEC_31_LATE), 0);
    assert.equal(defaultCreateRotationChoice(new Date('2026-12-26T18:00:00Z')), 'current'); // 5 left
    assert.equal(defaultCreateRotationChoice(new Date('2026-12-27T18:00:00Z')), 'next'); // 4 left
    assert.equal(defaultCreateRotationChoice(DEC_31_LATE), 'next');
    assert.equal(defaultCreateRotationChoice(JAN_1), 'current');
    // 30-day month: Nov 26 has 4 days left.
    assert.equal(defaultCreateRotationChoice(new Date('2026-11-26T18:00:00Z')), 'next');
    assert.equal(defaultCreateRotationChoice(new Date('2026-11-25T18:00:00Z')), 'current');
  });
});

describe('createTeam rotation month', () => {
  it('«Este mes» is active now, «Próximo mes» is staged for next month', () => {
    const db = openDb();
    const u = makeUser(db, 'dr_crea');
    const now = team(db, 'Ahora', u, 'current', DEC_28);
    const next = team(db, 'Enero', u, 'next', DEC_28);
    assert.equal(row(db, now.team_id).rotation_active, 1);
    assert.equal(row(db, now.team_id).rotation_month, '2026-12');
    assert.equal(row(db, next.team_id).rotation_active, 0);
    assert.equal(row(db, next.team_id).rotation_month, '2027-01');
    assert.equal(row(db, next.team_id).created_at, DEC_28.toISOString());
    assert.equal(row(db, next.team_id).updated_at, DEC_28.toISOString());
    // Legacy callers (no rotationMonth): active this month.
    const legacy = createTeam(db, { name: 'L', service: 'Sala', onCallDayIndex: 0, createdBy: u }, DEC_28);
    assert.equal(row(db, legacy.team_id).rotation_month, '2026-12');
    assert.throws(() => team(db, 'X', u, '2026-11', DEC_28), /mes que ya pasó/);
    db.close();
  });

  it('a manual move back to «próxima rotación» stamps next month', () => {
    const db = openDb();
    const r4 = makeUser(db, 'dr_r4', 'R4');
    const t = team(db, 'A', r4, 'current');
    updateTeam(db, t.team_id, { rotationActive: 0, callerUserId: r4 });
    assert.equal(row(db, t.team_id).rotation_month, nextRotationMonth());
    promoteDueStagedTeams(db);
    assert.equal(row(db, t.team_id).rotation_active, 0, 'not re-promoted at once');
    db.close();
  });
});

describe('promoteDueStagedTeams', () => {
  it('activates a staged team on its month’s day 1 without bumping updated_at', () => {
    const db = openDb();
    const u = makeUser(db, 'dr_prom');
    const next = team(db, 'Enero', u, 'next', DEC_28);
    const legacy = createTeam(db, { name: 'Legacy', service: 'Sala', onCallDayIndex: 0, createdBy: u, rotationActive: 0 });
    db.prepare('UPDATE teams SET rotation_month = NULL WHERE team_id = ?').run(legacy.team_id);
    const before = row(db, next.team_id).updated_at;

    assert.deepEqual(promoteDueStagedTeams(db, DEC_31_LATE).promoted, []);
    assert.deepEqual(promoteDueStagedTeams(db, JAN_1).promoted, [next.team_id]);
    assert.equal(row(db, next.team_id).rotation_active, 1);
    assert.equal(row(db, next.team_id).updated_at, before);
    assert.equal(row(db, legacy.team_id).rotation_active, 0, 'NULL month keeps the old behaviour');
    assert.deepEqual(promoteDueStagedTeams(db, JAN_1).promoted, []);
    db.close();
  });
});

describe('switchUserToNextRotation', () => {
  function setup() {
    const db = openDb();
    const me = makeUser(db, 'dr_yo');
    const other = makeUser(db, 'dr_otro');
    const oldLinked = team(db, 'Dic A', me, 'current', DEC_10);
    const oldAlone = team(db, 'Dic B', me, 'current', DEC_10);
    const oldShared = team(db, 'Dic C', me, 'current', DEC_10);
    const next = team(db, 'Ene A', me, 'next', DEC_28);
    db.prepare('UPDATE teams SET succeeds_team_id = ? WHERE team_id = ?').run(oldLinked.team_id, next.team_id);
    for (const t of [oldLinked, oldAlone, oldShared, next]) addTeamMember(db, t.team_id, me);
    addTeamMember(db, oldShared.team_id, other);
    assignPatientToTeam(db, { patientId: 'p-linked', teamId: oldLinked.team_id, effectiveAt: '2026-12-10T00:00:00.000Z' });
    assignPatientToTeam(db, { patientId: 'p-alone', teamId: oldAlone.team_id, effectiveAt: '2026-12-10T00:00:00.000Z' });
    assignPatientToTeam(db, { patientId: 'p-shared', teamId: oldShared.team_id, effectiveAt: '2026-12-10T00:00:00.000Z' });
    return { db, me, other, oldLinked, oldAlone, oldShared, next };
  }

  it('does nothing before the new month', () => {
    const { db, me, oldLinked } = setup();
    const res = runRotationMonthTick(db, me, DEC_31_LATE);
    assert.equal(res.changed, false);
    assert.ok(isMember(db, oldLinked.team_id, me));
    db.close();
  });

  it('on day 1 leaves old teams (as synced leaves), archives empty ones, keeps every patient', () => {
    const { db, me, other, oldLinked, oldAlone, oldShared, next } = setup();
    upsertActiveGuardia(db, { patientId: 'p-shared', coveringUserId: me, sourceTeamId: oldShared.team_id });
    const nowIso = JAN_1.toISOString();

    const res = runRotationMonthTick(db, me, JAN_1);
    assert.equal(res.moved, true);
    assert.deepEqual(res.promoted, [next.team_id]);
    assert.deepEqual(res.teams.map((t) => t.name), ['Ene A']);
    assert.deepEqual(res.left.map((t) => t.team_id).sort(), [oldLinked.team_id, oldAlone.team_id, oldShared.team_id].sort());

    // Leaves recorded as tombstones (the sync path for membership removal).
    const removals = getMembershipRemovals(db).filter((r) => r.user_id === me).map((r) => r.team_id).sort();
    assert.deepEqual(removals, [oldLinked.team_id, oldAlone.team_id, oldShared.team_id].sort());
    assert.ok(isMember(db, next.team_id, me));

    // Emptied old teams archived; the one someone still works in is not.
    assert.deepEqual(res.archived.sort(), [oldLinked.team_id, oldAlone.team_id].sort());
    assert.ok(row(db, oldLinked.team_id).archived_at);
    assert.ok(row(db, oldAlone.team_id).archived_at);
    assert.equal(row(db, oldShared.team_id).archived_at, null);
    assert.ok(isMember(db, oldShared.team_id, other));
    assert.ok(getArchivedTeamsMeta(db).some((r) => r.team_id === oldAlone.team_id));

    // Patients: carried to the successor, released (no team), or untouched.
    assert.equal(res.migratedPatients, 1);
    assert.equal(fetchActivePatientTeamId(db, 'p-linked', nowIso), next.team_id);
    assert.equal(fetchActivePatientTeamId(db, 'p-alone', nowIso), null);
    assert.equal(fetchActivePatientTeamId(db, 'p-shared', nowIso), oldShared.team_id);
    // The automatic switch runs at midnight: it does not resolve the night's handoffs.
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM active_guardias WHERE status = 'Active'").get().n, 1);

    // Idempotent.
    const again = runRotationMonthTick(db, me, JAN_1);
    assert.equal(again.changed, false);
    assert.equal(again.moved, false);
    db.close();
  });

  it('the leave and the archive reach a peer through the clinicalOps merge', () => {
    const { db: a, me, oldAlone, oldShared, next } = setup();
    const b = openDb();
    mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshot(a));
    promoteDueStagedTeams(b, JAN_1);
    assert.ok(isMember(b, oldShared.team_id, me));

    runRotationMonthTick(a, me, JAN_1);
    mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshot(a));

    assert.equal(isMember(b, oldShared.team_id, me), false, 'leave tombstone applied on the peer');
    assert.ok(isMember(b, next.team_id, me));
    assert.ok(row(b, oldAlone.team_id).archived_at);
    assert.equal(fetchActivePatientTeamId(b, 'p-alone', JAN_1.toISOString()), null);
    a.close();
    b.close();
  });

  it('joining a team made mid-month for «este mes» does not pull the user out of the others', () => {
    const db = openDb();
    const me = makeUser(db, 'dr_mid');
    const legacy = team(db, 'Legacy', me, 'current', DEC_10);
    db.prepare('UPDATE teams SET rotation_month = NULL, created_at = NULL WHERE team_id = ?').run(legacy.team_id);
    const mid = team(db, 'Nuevo', me, 'current', DEC_10);
    addTeamMember(db, legacy.team_id, me);
    addTeamMember(db, mid.team_id, me);
    const res = switchUserToNextRotation(db, me, DEC_28);
    assert.equal(res.moved, false);
    assert.ok(isMember(db, legacy.team_id, me));
    db.close();
  });
});

describe('late rotationNuevaAt', () => {
  it('a peer applying an older press does not archive a team created after it', () => {
    const db = openDb();
    const u = makeUser(db, 'dr_tarde');
    const stamp = '2027-01-01T03:00:00.000Z';
    const before = team(db, 'Diciembre', u, 'current', DEC_28);
    const after = team(db, 'Enero', u, 'current', JAN_1);
    const legacy = team(db, 'Legacy', u, 'current', DEC_10);
    db.prepare('UPDATE teams SET created_at = NULL WHERE team_id = ?').run(legacy.team_id);

    // The pressing peer's snapshot: only the stamp (its own team rows are not needed here).
    const local = exportClinicalOpsSnapshot(db);
    const res = mergeClinicalOpsSnapshot(db, { ...local, teams: [], rotationNuevaAt: stamp });
    assert.equal(res.stats.rotationNuevaApplied, 1);
    assert.ok(row(db, before.team_id).archived_at);
    assert.ok(row(db, legacy.team_id).archived_at, 'no created_at: old behaviour');
    assert.equal(row(db, after.team_id).archived_at, null);
    assert.equal(row(db, after.team_id).rotation_active, 1);
    db.close();
  });
});

describe('merge carries rotation_month / created_at', () => {
  it('copies them to a peer and keeps them when an older peer omits them', () => {
    const a = openDb();
    const u = makeUser(a, 'dr_merge');
    const next = team(a, 'Enero', u, 'next', DEC_28);
    const b = openDb();
    mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshot(a));
    assert.equal(row(b, next.team_id).rotation_month, '2027-01');
    assert.equal(row(b, next.team_id).created_at, DEC_28.toISOString());

    // A pre-v33 peer renames the team: its newer row has neither column.
    const snap = exportClinicalOpsSnapshot(b);
    const oldPeerTeams = snap.teams.map((t) => {
      const rest = { ...t, name: 'Enero (renombrado)', updated_at: '2027-01-15T00:00:00.000Z' };
      delete rest.rotation_month;
      delete rest.created_at;
      return rest;
    });
    mergeClinicalOpsSnapshot(b, { ...snap, teams: oldPeerTeams });
    assert.equal(row(b, next.team_id).name, 'Enero (renombrado)');
    assert.equal(row(b, next.team_id).rotation_month, '2027-01');
    assert.equal(row(b, next.team_id).created_at, DEC_28.toISOString());
    a.close();
    b.close();
  });

  it('a staged team with a set month is not promoted early as an «orphan» in an empty sala', () => {
    const a = openDb();
    const u = makeUser(a, 'dr_orphan');
    const next = team(a, 'Próximo', u, '2099-01', DEC_28);
    const b = openDb();
    mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshot(a));
    assert.equal(row(b, next.team_id).rotation_active, 0);
    a.close();
    b.close();
  });
});

describe('next-month teams in the join directory', () => {
  it('everyone in the sala sees and may join a next-month team; renderer lists it only for members', () => {
    const db = openDb();
    const creator = makeUser(db, 'dr_lider');
    const resident = makeUser(db, 'dr_res');
    const current = team(db, 'Actual', creator, 'current');
    const next = team(db, 'Siguiente', creator, 'next');
    addTeamMember(db, current.team_id, resident);

    const dir = listTeamsBySala(db, { sala: 'Sala 1', forUserId: resident });
    const listed = dir.find((t) => t.team_id === next.team_id);
    assert.ok(listed, 'staged next-month team is in the directory');
    assert.equal(listed.rotation_month, nextRotationMonth());
    assert.equal(listed.joinEligible, true);

    // Its invite code resolves too (join by code ahead of day 1); a legacy staged team's does not.
    assert.equal(resolveTeamByInviteCode(db, next.team_id.slice(0, 8))?.team_id, next.team_id);
    const legacy = createTeam(db, { name: 'Legacy', service: 'Sala', onCallDayIndex: 0, sala: 'Sala 1', createdBy: creator, rotationActive: 0 });
    db.prepare('UPDATE teams SET rotation_month = NULL WHERE team_id = ?').run(legacy.team_id);
    assert.equal(resolveTeamByInviteCode(db, legacy.team_id.slice(0, 8)), null);

    // Patient pickers / census read listTeamsForRenderer: not a member → not listed.
    assert.equal(listTeamsForRenderer(db, resident).some((t) => t.team_id === next.team_id), false);
    addTeamMember(db, next.team_id, resident);
    assert.ok(isMember(db, current.team_id, resident), 'joining next month keeps the current team');
    const mine = listTeamsForRenderer(db, resident).find((t) => t.team_id === next.team_id);
    assert.equal(mine.rotation_active, 0);
    assert.equal(mine.rotation_month, nextRotationMonth());
    db.close();
  });
});

// iOS and v8.6.2 desktops create teams with no rotation_month (and iOS with no
// created_at). Such a team made in January must not count as an «old» team on
// day 1 or later in January: it would be left or archived all month.
describe('January: a team with no rotation_month made this month is not old', () => {
  const JAN_5 = new Date('2027-01-05T18:00:00.000Z');

  function legacyShape(db, teamId, createdAt) {
    db.prepare('UPDATE teams SET rotation_month = NULL, created_at = ? WHERE team_id = ?').run(createdAt, teamId);
  }

  it('a: the user is not pulled out of a no-month team made in January', () => {
    const db = openDb();
    const me = makeUser(db, 'dr_ene_a');
    const next = team(db, 'Ene staged', me, 'next', DEC_28);
    const ios = team(db, 'Ene iOS', me, 'current', JAN_5);
    legacyShape(db, ios.team_id, JAN_5.toISOString());
    addTeamMember(db, next.team_id, me);
    addTeamMember(db, ios.team_id, me);
    const res = runRotationMonthTick(db, me, JAN_5);
    assert.deepEqual(res.left, []);
    assert.ok(isMember(db, ios.team_id, me));
    db.close();
  });

  it('b (guard): a no-month team made in December is still left on day 1', () => {
    const db = openDb();
    const me = makeUser(db, 'dr_ene_b');
    const next = team(db, 'Ene staged', me, 'next', DEC_28);
    const dec = team(db, 'Dic legacy', me, 'current', DEC_10);
    legacyShape(db, dec.team_id, DEC_10.toISOString());
    addTeamMember(db, next.team_id, me);
    addTeamMember(db, dec.team_id, me);
    const res = runRotationMonthTick(db, me, JAN_1);
    assert.deepEqual(res.left.map((t) => t.team_id), [dec.team_id]);
    assert.ok(row(db, dec.team_id).archived_at);
    db.close();
  });

  it('c: an emptied no-month team made in January is not archived in January', () => {
    const db = openDb();
    const me = makeUser(db, 'dr_ene_c');
    const other = makeUser(db, 'dr_ene_c2');
    const ios = team(db, 'Ene iOS', me, 'current', JAN_5);
    legacyShape(db, ios.team_id, JAN_5.toISOString());
    addTeamMember(db, ios.team_id, other);
    db.prepare('DELETE FROM team_membership WHERE team_id = ?').run(ios.team_id);
    // A leave tombstone makes a no-month team an archive candidate.
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('lan_team_membership_removals', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
      .run(JSON.stringify([{ team_id: ios.team_id, user_id: other, removed_at: JAN_5.toISOString() }]));
    assert.ok(getMembershipRemovals(db).some((r) => r.team_id === ios.team_id));
    const res = runRotationMonthTick(db, me, JAN_5);
    assert.deepEqual(res.archived, []);
    assert.equal(row(db, ios.team_id).archived_at, null);
    db.close();
  });

  it('d: a team that arrives by merge with neither field gets created_at stamped, so January keeps it', () => {
    const a = openDb();
    const b = openDb();
    const me = makeUser(b, 'dr_ene_d');
    const next = team(b, 'Ene staged', me, 'next', DEC_28);
    addTeamMember(b, next.team_id, me);
    const phoneUser = makeUser(a, 'dr_ene_d');
    const ios = team(a, 'Ene iOS', phoneUser, 'current', JAN_5);
    addTeamMember(a, ios.team_id, phoneUser);
    const snap = exportClinicalOpsSnapshot(a);
    snap.teams = snap.teams.map((t) => {
      const rest = { ...t };
      delete rest.rotation_month;
      delete rest.created_at;
      return rest;
    });
    mock.timers.enable({ apis: ['Date'], now: JAN_5 });
    try {
      mergeClinicalOpsSnapshot(b, snap);
    } finally {
      mock.timers.reset();
    }
    assert.equal(row(b, ios.team_id).created_at, JAN_5.toISOString());
    const res = runRotationMonthTick(b, me, JAN_5);
    assert.ok(isMember(b, ios.team_id, me), 'still in the phone-made team');
    assert.equal(res.left.length, 0);
    a.close();
    b.close();
  });

  it('e (guard): a merge keeps a sent created_at, and never stamps a row that already exists', () => {
    const a = openDb();
    const u = makeUser(a, 'dr_ene_e');
    const sent = team(a, 'Dic', u, 'current', DEC_10);
    const b = openDb();
    mergeClinicalOpsSnapshot(b, exportClinicalOpsSnapshot(a));
    assert.equal(row(b, sent.team_id).created_at, DEC_10.toISOString());

    // A legacy row already on this device keeps created_at NULL (still old).
    legacyShape(b, sent.team_id, null);
    const snap = exportClinicalOpsSnapshot(a);
    snap.teams = snap.teams.map((t) => ({ ...t, created_at: null, rotation_month: null }));
    mergeClinicalOpsSnapshot(b, snap);
    assert.equal(row(b, sent.team_id).created_at, null);
    a.close();
    b.close();
  });
});
