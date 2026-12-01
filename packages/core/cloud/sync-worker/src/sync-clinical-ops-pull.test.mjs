// `?scope=clinicalOps`: the team directory without patient rows or lab shards.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleSync } from './sync.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = 'ef'.repeat(32);
let seq = 0;
const auth = { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' };

async function setup() {
  const d1 = sqliteD1();
  const roomId = `room-co-${++seq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId });
  return { d1, roomId, env };
}

async function push(ctx, body) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify(body),
  });
  return (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
}

async function pullScoped(ctx, headers = auth) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/pull?since=0&scope=clinicalOps`, { headers });
  return handleSync(req, ctx.env, ctx.roomId, 'pull');
}

describe('pull ?scope=clinicalOps', () => {
  it('returns only clinicalOps at the room revision, in one D1 round trip', async () => {
    const ctx = await setup();
    const at = '2026-12-01T10:00:00.000Z';
    const clinicalOps = { teams: [{ team_id: 't1', name: 'Equipo A' }] };
    await push(ctx, {
      clientMutationId: 'm1',
      baseRevision: 0,
      ops: [
        { path: 'entries/p1/note', value: 'nota', updatedAt: at, actorId: 'u1' },
        { path: 'clinicalOps', value: clinicalOps, updatedAt: at, actorId: 'u1' },
      ],
    });
    ctx.d1.calls = 0;
    const res = await (await pullScoped(ctx)).json();
    assert.equal(ctx.d1.calls, 1);
    assert.equal(res.scope, 'clinicalOps');
    assert.equal(res.revision, 1);
    assert.deepEqual(Object.keys(res.state), ['clinicalOps']);
    assert.equal(res.state.clinicalOps.teams[0].team_id, 't1');
  });

  it('still requires a valid session', async () => {
    const ctx = await setup();
    await assert.rejects(pullScoped(ctx, { Authorization: 'Bearer nope' }), (err) => err.code === 'auth_required');
  });
});
