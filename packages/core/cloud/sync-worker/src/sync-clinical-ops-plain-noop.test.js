// A plain (unsealed) clinicalOps push that changes nothing in the stored doc is a
// no-op: no new revision, no mutation row, so no peer pulls it and re-pushes.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleSync } from './sync.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = 'cd'.repeat(32);
const auth = { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' };
const T = 'team-1';
const U = 'user-1';
let seq = 0;

async function setup() {
  const d1 = sqliteD1();
  const roomId = `room-noop-${++seq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId });
  return { d1, roomId, env };
}
async function push(ctx, id, base, value, at) {
  const body = { clientMutationId: id, baseRevision: base, ops: [{ path: 'clinicalOps', value, updatedAt: at, actorId: 'u1' }] };
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  return (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
}
const mutationCount = (ctx) => ctx.d1.sqlite.prepare('SELECT COUNT(*) AS n FROM mutations WHERE room_id = ?').get(ctx.roomId).n;
const doc = (joinedAt, extra = {}) => ({
  teams: [{ team_id: T, name: 'Equipo' }],
  team_membership: [{ team_id: T, user_id: U }],
  team_membership_rejoins: [{ team_id: T, user_id: U, joined_at: joinedAt }],
  ...extra,
});

describe('plain clinicalOps no-op', () => {
  it('the same doc again (even with a fresh exportedAt order) makes no revision; a new exportedAt is not a change', async () => {
    const ctx = await setup();
    const first = await push(ctx, 'a1', 0, doc('2026-12-10T20:03:45.123Z', { exportedAt: '2026-12-10T20:04:00.000Z' }), '2026-12-10T20:04:00.000Z');
    assert.equal(first.applied.length, 1);
    // Same rows, keys in another order: still nothing new.
    const again = await push(ctx, 'a2', first.revision, { team_membership_rejoins: doc('2026-12-10T20:03:45.123Z').team_membership_rejoins, teams: [{ name: 'Equipo', team_id: T }], team_membership: [{ team_id: T, user_id: U }], exportedAt: '2026-12-10T20:05:00.000Z' }, '2026-12-10T20:05:00.000Z');
    assert.deepEqual(again, { revision: first.revision, applied: [], rejected: [], needPull: false, noop: true });
    assert.equal(mutationCount(ctx), 1);
  });

  it('an older stamp, a subset of rows, or both: still a no-op', async () => {
    const ctx = await setup();
    const first = await push(ctx, 'b1', 0, doc('2026-12-10T20:03:45.123Z'), '2026-12-10T20:04:00.000Z');
    const older = await push(ctx, 'b2', first.revision, { team_membership_rejoins: [{ team_id: T, user_id: U, joined_at: '2026-12-01T12:35:36.000Z' }] }, '2026-12-10T20:05:00.000Z');
    assert.equal(older.noop, true);
    assert.equal(mutationCount(ctx), 1);
  });

  it('a newer stamp or a new row is applied and makes a revision', async () => {
    const ctx = await setup();
    const first = await push(ctx, 'c1', 0, doc('2026-12-01T12:35:36.000Z'), '2026-12-10T20:04:00.000Z');
    const newer = await push(ctx, 'c2', first.revision, doc('2026-12-10T20:03:45.123Z'), '2026-12-10T20:05:00.000Z');
    assert.equal(newer.applied.length, 1);
    assert.equal(newer.revision, first.revision + 1);
    const leave = { team_membership_removals: [{ team_id: T, user_id: U, removed_at: '2026-12-10T21:00:00.000Z' }] };
    const added = await push(ctx, 'c3', newer.revision, leave, '2026-12-10T21:00:00.000Z');
    assert.equal(added.revision, newer.revision + 1);
  });

  it('a sealed doc is always applied (the Worker cannot compare it)', async () => {
    const ctx = await setup();
    const sealed = { enc: 1, v: 1, iv: 'aa', ct: 'same' };
    const first = await push(ctx, 'd1', 0, sealed, '2026-12-10T20:04:00.000Z');
    const again = await push(ctx, 'd2', first.revision, sealed, '2026-12-10T20:05:00.000Z');
    assert.equal(again.revision, first.revision + 1);
  });

  it('the same rows in another list order (a peer union order) is a no-op', async () => {
    const ctx = await setup();
    const rows = [{ team_id: 'team-2', archived_at: '2026-12-01T00:00:00.000Z' }, { team_id: 'team-3', archived_at: '2026-12-02T00:00:00.000Z' }];
    const first = await push(ctx, 'e1', 0, doc('2026-12-10T20:03:45.123Z', { teams_archived: rows, clinical_users_deleted: ['x', 'y'] }), '2026-12-10T20:04:00.000Z');
    const again = await push(ctx, 'e2', first.revision, doc('2026-12-10T20:03:45.123Z', { teams_archived: [rows[1], rows[0]], clinical_users_deleted: ['y', 'x'] }), '2026-12-10T20:05:00.000Z');
    assert.equal(again.noop, true);
    assert.equal(mutationCount(ctx), 1);
  });

  it('a whole list that really differs (an archive mark) is applied', async () => {
    const ctx = await setup();
    const first = await push(ctx, 'f1', 0, doc('2026-12-10T20:03:45.123Z', { teams_archived: [] }), '2026-12-10T20:04:00.000Z');
    const archived = await push(ctx, 'f2', first.revision, doc('2026-12-10T20:03:45.123Z', { teams_archived: [{ team_id: 'team-2', archived_at: '2026-12-10T21:00:00.000Z' }] }), '2026-12-10T21:00:00.000Z');
    assert.equal(archived.revision, first.revision + 1);
  });

  it('a no-op clinicalOps op does not block a real op in the same push', async () => {
    const ctx = await setup();
    const first = await push(ctx, 'g1', 0, doc('2026-12-10T20:03:45.123Z'), '2026-12-10T20:04:00.000Z');
    const body = {
      clientMutationId: 'g2',
      baseRevision: first.revision,
      ops: [
        { path: 'clinicalOps', value: doc('2026-12-10T20:03:45.123Z'), updatedAt: '2026-12-10T20:05:00.000Z', actorId: 'u1' },
        { path: 'entries/p1/note', value: 'nota', updatedAt: '2026-12-10T20:05:00.000Z', actorId: 'u1' },
      ],
    };
    const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
    const res = await (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
    assert.deepEqual(res.applied.map((op) => op.path), ['entries/p1/note']);
    assert.equal(res.revision, first.revision + 1);
  });

  it('two desktops that each lack a row of the other stop after one round', async () => {
    const ctx = await setup();
    const shared = { team_id: T, user_id: U, joined_at: '2026-12-10T20:03:45.123Z' };
    const docA = { team_membership_rejoins: [shared], patient_team_assignment: [{ patient_id: 'pa', team_id: T, effective_at: '2026-12-10T10:00:00.000Z' }], exportedAt: 'A' };
    const docB = { team_membership_rejoins: [shared], patient_team_assignment: [{ patient_id: 'pb', team_id: T, effective_at: '2026-12-10T11:00:00.000Z' }], exportedAt: 'B' };
    let base = 0;
    const revisions = [];
    for (let minute = 0; minute < 5; minute += 1) {
      for (const [who, value] of [['A', docA], ['B', docB]]) {
        const res = await push(ctx, `${who}${minute}`, base, { ...value, exportedAt: `${who}-${minute}` }, `2026-12-10T20:1${minute}:00.000Z`);
        if (!res.noop) revisions.push(res.revision);
        base = res.revision;
      }
    }
    assert.deepEqual(revisions, [1, 2], 'each desktop lands once, then every repeat is a no-op');
  });

  // Each desktop stamps created_at when it first stores a user (its own clock), so two
  // desktops export the same user with two created_at values. That alone is no change.
  it('a user row that differs only in created_at is a no-op; any other field is a change', async () => {
    const J = '2026-12-10T20:03:45.123Z';
    const user = (extra = {}) => ({ user_id: U, username: 'drother', rank: 'R2', created_at: '2026-12-11 19:06:19', ...extra });
    const ctx = await setup();
    const first = await push(ctx, 'h1', 0, doc(J, { clinical_users: [user()] }), '2026-12-10T20:04:00.000Z');
    const copy = await push(ctx, 'h2', first.revision, doc(J, { clinical_users: [user({ created_at: '2026-12-11 19:06:20' })] }), '2026-12-10T20:05:00.000Z');
    assert.deepEqual(copy, { revision: first.revision, applied: [], rejected: [], needPull: false, noop: true });
    assert.equal(mutationCount(ctx), 1);
    const ranked = await push(ctx, 'h3', first.revision, doc(J, { clinical_users: [user({ created_at: '2026-12-11 19:06:20', rank: 'R3' })] }), '2026-12-10T20:06:00.000Z');
    assert.equal(ranked.applied.length, 1);
    assert.equal(ranked.revision, first.revision + 1);
  });
});
