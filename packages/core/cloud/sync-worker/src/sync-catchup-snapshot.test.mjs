// Catch-up snapshot (client > PULL_REVISION_GAP behind, `patientsDelta=1`):
// only patients / lab sets written after `since`, plus those the client lacks.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { handleSync } from './sync.js';
import { PULL_REVISION_GAP } from './pull-strategy.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = 'ab'.repeat(32);
let seq = 0;
const auth = { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' };

async function setup() {
  const d1 = sqliteD1();
  const roomId = `room-cu-${++seq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY, PATIENT_SHARD_WRITE: '1' };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId });
  return { d1, roomId, env, rev: 0 };
}

let clock = Date.parse('2026-12-01T00:00:00.000Z');
const at = () => new Date((clock += 1000)).toISOString();

async function push(ctx, ops) {
  const body = { clientMutationId: `m${ctx.rev + 1}-${seq}`, baseRevision: ctx.rev, ops };
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, {
    method: 'POST',
    headers: auth,
    body: JSON.stringify(body),
  });
  const res = await (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
  assert.ok(res.revision, JSON.stringify(res));
  ctx.rev = res.revision;
}

const entryOp = (pid, note) => ({ path: `entries/${pid}`, value: { id: pid, note }, updatedAt: at(), actorId: 'u1' });
const noteOp = (pid, note) => ({ path: `entries/${pid}/note`, value: note, updatedAt: at(), actorId: 'u1' });
const labOp = (pid, setId) => ({
  path: `labSidecars/${pid}/${setId}`,
  value: { id: setId, fecha: '2026-12-01', resultados: [] },
  updatedAt: at(),
  actorId: 'u1',
});

async function pull(ctx, since, query) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/pull?since=${since}${query}`, { headers: auth });
  return (await handleSync(req, ctx.env, ctx.roomId, 'pull')).json();
}

describe('catch-up snapshot with patientsDelta=1', () => {
  it('sends only changed patients/labs plus the ones the client lacks', async () => {
    const ctx = await setup();
    await push(ctx, [entryOp('p1', 'a'), entryOp('p2', 'b'), entryOp('p3', 'c')]);
    await push(ctx, [labOp('p1', 's-old'), labOp('p2', 's-old2'), labOp('p3', 's-old3')]);
    const since = ctx.rev;
    for (let i = 0; i <= PULL_REVISION_GAP; i += 1) await push(ctx, [noteOp('p1', `n${i}`)]);
    await push(ctx, [labOp('p1', 's-new')]);

    // Holds p1 and p2, lacks p3.
    const res = await pull(ctx, since, '&labsHave=p1,p2&patientsDelta=1');
    assert.equal(res.needSnapshot, true);
    const ids = res.state.entries.map((e) => e.id).sort();
    assert.deepEqual(ids, ['p1', 'p3'], 'p2 unchanged and held: left out');
    assert.equal(res.state.entries.find((e) => e.id === 'p1').note, `n${PULL_REVISION_GAP}`);
    assert.deepEqual(Object.keys(res.state.labSidecars).sort(), ['p1', 'p3']);
    assert.deepEqual(Object.keys(res.state.labSidecars.p1), ['s-new']);
    assert.deepEqual(Object.keys(res.state.labSidecars.p3), ['s-old3']);
  });

  it('without the flag the snapshot is complete, as before', async () => {
    const ctx = await setup();
    await push(ctx, [entryOp('p1', 'a'), entryOp('p2', 'b')]);
    const since = ctx.rev;
    for (let i = 0; i <= PULL_REVISION_GAP; i += 1) await push(ctx, [noteOp('p1', `n${i}`)]);
    const res = await pull(ctx, since, '&labsHave=p1,p2');
    assert.deepEqual(res.state.entries.map((e) => e.id).sort(), ['p1', 'p2']);
  });

  it('a tombstone written after since reaches the client', async () => {
    const ctx = await setup();
    await push(ctx, [entryOp('p1', 'a'), entryOp('p2', 'b')]);
    const since = ctx.rev;
    for (let i = 0; i <= PULL_REVISION_GAP; i += 1) await push(ctx, [noteOp('p1', `n${i}`)]);
    await push(ctx, [{ path: 'tombstones/p2', value: { deletedAt: at(), actorId: 'u1' }, updatedAt: at(), actorId: 'u1' }]);
    const res = await pull(ctx, since, '&labsHave=p1,p2&patientsDelta=1');
    assert.ok(res.state.tombstones.p2, 'tombstone sent');
    assert.ok(!res.state.entries.some((e) => e.id === 'p2'));
  });
});

describe('rooms.storage_bytes matches the stored rows', () => {
  const sizes = (ctx) => {
    const n = (sql) => Number(ctx.d1.sqlite.prepare(sql).get().n || 0);
    const real = ['room_state', 'room_state_patients', 'room_state_labs', 'room_state_lab_sets'].reduce(
      (sum, table) => sum + n(`SELECT SUM(length(ciphertext)) AS n FROM ${table}`),
      0
    );
    return { real, counter: n('SELECT storage_bytes AS n FROM rooms') };
  };
  const tombOp = (pid) => {
    const updatedAt = at();
    return { path: `tombstones/${pid}`, value: { deletedAt: updatedAt }, updatedAt, actorId: 'u1' };
  };

  it('takes the lab bytes off when a push only deletes patients', async () => {
    const ctx = await setup();
    await push(ctx, [entryOp('p1', 'a'), entryOp('p2', 'b')]);
    await push(ctx, [labOp('p1', 's1'), labOp('p1', 's2'), labOp('p2', 's3')]);
    await push(ctx, [tombOp('p1')]);
    const { real, counter } = sizes(ctx);
    assert.equal(counter, real);
    await push(ctx, [noteOp('p2', 'c')]);
    const after = sizes(ctx);
    assert.equal(after.counter, after.real);
  });

  it('the recount script repairs a wrong total', async () => {
    const ctx = await setup();
    await push(ctx, [entryOp('p1', 'a'), labOp('p1', 's1')]);
    ctx.d1.sqlite.exec('UPDATE rooms SET storage_bytes = 52428800');
    ctx.d1.sqlite.exec(readFileSync(new URL('../maintenance/recount-storage-bytes.sql', import.meta.url), 'utf8'));
    const { real, counter } = sizes(ctx);
    assert.equal(counter, real);
  });
});
