// The light pull (`?scope=clinicalOps`) reads the core row; the full pull serves
// a snapshot plus ops. After every clinicalOps push both must show the same doc
// at the same revision, or a desktop merges a stale doc on a fresh base and the
// stale guard (docs/core/29-clinical-ops-stale-guard.md) cannot catch it.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleSync } from './sync.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = 'cd'.repeat(32);
const auth = { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' };
let seq = 0;

async function setup(extra) {
  const d1 = sqliteD1();
  const roomId = `room-lp-${++seq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY, ...extra };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId });
  return { d1, roomId, env };
}
const sealed = (tag) => ({ enc: 1, v: 1, iv: 'aa', ct: tag });
const op = (path, value, at) => ({ path, value, updatedAt: at, actorId: 'u1' });

async function push(ctx, body) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  return (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
}
async function pull(ctx, query) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/pull?${query}`, { headers: auth });
  return (await handleSync(req, ctx.env, ctx.roomId, 'pull')).json();
}
/** What a client holds after a pull: the snapshot's doc, then each clinicalOps op in order. */
function heldClinicalOps(res) {
  let value = res.state?.clinicalOps ?? null;
  for (const o of res.ops || []) if (o.path === 'clinicalOps') value = o.value;
  return value;
}

for (const [name, extra] of [
  ['legacy core', {}],
  ['sharded core', { PATIENT_SHARD_WRITE: '1' }],
  ['sharded core + stale guard', { PATIENT_SHARD_WRITE: '1', CLINICAL_OPS_STALE_GUARD: '1' }],
]) {
  describe(`light pull matches the full pull (${name})`, () => {
    it('same doc at the same revision after each clinicalOps push', async () => {
      const ctx = await setup(extra);
      let res = await push(ctx, {
        clientMutationId: 'm0',
        baseRevision: 0,
        ops: [op('entries/p1', { id: 'p1' }, '2026-12-10T19:40:00.000Z')],
      });
      let base = res.revision;
      if (extra.PATIENT_SHARD_WRITE) {
        const n = ctx.d1.sqlite.prepare('SELECT COUNT(*) AS n FROM room_state_patients WHERE room_id = ?').get(ctx.roomId).n;
        assert.equal(n, 1, 'room is sharded');
      }
      for (const [i, tag] of ['out', 'in', 'out-again', 'in-again'].entries()) {
        const at = `2026-12-10T19:4${i + 1}:00.000Z`;
        res = await push(ctx, { clientMutationId: `c${i}`, baseRevision: base, ops: [op('clinicalOps', sealed(tag), at), op('entries/p1/note', tag, at)] });
        assert.equal(res.applied.length, 2);
        base = res.revision;
        const light = await pull(ctx, 'scope=clinicalOps');
        assert.equal(light.revision, base);
        assert.deepEqual(light.state.clinicalOps, sealed(tag));
        assert.deepEqual(heldClinicalOps(await pull(ctx, 'since=0')), sealed(tag));
        assert.deepEqual(heldClinicalOps(await pull(ctx, `since=${base - 1}`)), sealed(tag));
      }
    });
  });
}
