// Unsealed clinicalOps (a room with no room key: the phone writes plain rows). The
// Worker merges each push into the core row. The real rows of 2026-12-10: a member
// row with no joined_at, a 1 Dec leave, an older 1 Dec rejoin; then a rejoin today.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleSync } from './sync.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = 'cd'.repeat(32);
const auth = { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' };
const T = 'team-synth-rejoin';
const U = 'user-synth-owner';

async function push(ctx, body) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  return (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
}
async function pull(ctx, query) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/pull?${query}`, { headers: auth });
  return (await handleSync(req, ctx.env, ctx.roomId, 'pull')).json();
}
const doc = (rejoinAt) => ({
  teams: [{ team_id: T, name: 'Equipo', sala: 'Torre HU' }],
  clinical_users: [{ user_id: U, username: 'drowner' }],
  team_membership: [{ team_id: T, user_id: U }],
  team_membership_removals: [{ team_id: T, user_id: U, removed_at: '2026-12-01T21:56:57.000Z' }],
  team_membership_rejoins: [{ team_id: T, user_id: U, joined_at: rejoinAt }],
});

for (const [name, extra] of [['legacy core', {}], ['sharded core + guard', { PATIENT_SHARD_WRITE: '1', CLINICAL_OPS_STALE_GUARD: '1' }]]) {
  describe(`plain clinicalOps rejoin (${name})`, () => {
    it('d: a rejoin pushed today is what the light pull and the full read both hold', async () => {
      const d1 = sqliteD1();
      const ctx = { d1, roomId: `room-plain-${name.length}`, env: { DB: d1, WORKER_DATA_KEY: KEY, ...extra } };
      await seedUser(d1, { env: ctx.env, id: 'u1', token: 'tok-u1', roomId: ctx.roomId });
      let res = await push(ctx, { clientMutationId: 'old', baseRevision: 0, ops: [{ path: 'clinicalOps', value: doc('2026-12-01T12:35:36.000Z'), updatedAt: '2026-12-01T21:57:00.000Z', actorId: 'u1' }] });
      res = await push(ctx, { clientMutationId: 'phone', baseRevision: res.revision, ops: [{ path: 'clinicalOps', value: doc('2026-12-10T20:03:45.123Z'), updatedAt: '2026-12-10T20:03:45.123Z', actorId: 'u1' }] });
      assert.equal(res.applied.length, 1);
      const light = await pull(ctx, 'scope=clinicalOps');
      const rejoins = (v) => v.team_membership_rejoins.map((r) => r.joined_at);
      assert.deepEqual(rejoins(light.state.clinicalOps), ['2026-12-10T20:03:45.123Z']);
      assert.deepEqual(light.state.clinicalOps.team_membership_removals.map((r) => r.removed_at), ['2026-12-01T21:56:57.000Z']);
      const full = await pull(ctx, 'since=0');
      assert.deepEqual(rejoins(full.state?.clinicalOps ?? full.ops.at(-1).value), ['2026-12-10T20:03:45.123Z']);
    });
  });
}
