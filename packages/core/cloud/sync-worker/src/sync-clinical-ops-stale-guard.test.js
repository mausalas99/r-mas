// Stale clinicalOps copy guard (docs/core/29-clinical-ops-stale-guard.md): an
// encrypted clinicalOps push built on a pull older than the last clinicalOps
// write is refused, so it cannot erase newer team rows.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleSync, loadRoomState } from './sync.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import { encodeRoomState } from './crypto-at-rest.js';
import { emptyRoomState } from './rooms.js';

const KEY = 'ab'.repeat(32);
let roomSeq = 0;

async function setup(guard = '1') {
  const d1 = sqliteD1();
  const roomId = `room-cosg-${++roomSeq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY, CLINICAL_OPS_STALE_GUARD: guard };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId });
  return { d1, roomId, env };
}

const auth = { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' };
let clock = 0;
const at = () => new Date(Date.UTC(2026, 11, 10, 12, 0, clock++)).toISOString();
const sealed = (ct) => ({ enc: 1, iv: 'iv', ct });
const coOp = (value) => ({ path: 'clinicalOps', value, updatedAt: at(), actorId: 'u1' });
const noteOp = (value) => ({ path: 'entries/p1/note', value, updatedAt: at(), actorId: 'u1' });
let mid = 0;

async function push(ctx, baseRevision, ops) {
  const body = { clientMutationId: `m${++mid}`, baseRevision, ops };
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, { method: 'POST', headers: auth, body: JSON.stringify(body) });
  return (await handleSync(req, ctx.env, ctx.roomId, 'mutations')).json();
}
async function lightPull(ctx) {
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/pull?since=0&scope=clinicalOps`, { headers: auth });
  return (await handleSync(req, ctx.env, ctx.roomId, 'pull')).json();
}
const roomCopy = async (ctx) => (await loadRoomState(ctx.env, ctx.d1, ctx.roomId)).state.clinicalOps;

describe('stale clinicalOps guard', () => {
  it('rejects an encrypted copy on a base older than the last clinicalOps write; newer copy stays', async () => {
    const ctx = await setup();
    const a = await push(ctx, 0, [coOp(sealed('A'))]);
    assert.equal(a.applied.length, 1);
    const b = await push(ctx, 0, [coOp(sealed('B-old'))]);
    assert.deepEqual(b.applied, []);
    assert.equal(b.rejected.length, 1);
    assert.equal(b.rejected[0].reason, 'stale_clinicalOps');
    assert.equal(b.needPull, true);
    assert.equal(b.revision, 1, 'nothing committed');
    assert.deepEqual(await roomCopy(ctx), sealed('A'));
  });

  it('applies a copy whose base is at or past the last clinicalOps write', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    await push(ctx, 1, [noteOp('n')]); // revision 2, not a clinicalOps write
    const b = await push(ctx, 1, [coOp(sealed('B'))]);
    assert.equal(b.applied.length, 1);
    assert.deepEqual(b.rejected, []);
    assert.deepEqual(await roomCopy(ctx), sealed('B'));
  });

  it('other ops in the same push still apply', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const b = await push(ctx, 0, [noteOp('kept'), coOp(sealed('B-old'))]);
    assert.deepEqual(b.applied.map((op) => op.path), ['entries/p1/note']);
    assert.deepEqual(b.rejected.map((r) => r.reason), ['stale_clinicalOps']);
    assert.equal(b.revision, 2);
    assert.equal(b.needPull, true);
    const { state } = await loadRoomState(ctx.env, ctx.d1, ctx.roomId);
    assert.equal(state.entries.find((e) => e.id === 'p1')?.note, 'kept');
    assert.deepEqual(state.clinicalOps, sealed('A'));
  });

  it('a room with no clinicalOps write yet accepts the first copy at any base', async () => {
    const ctx = await setup();
    await push(ctx, 0, [noteOp('n')]);
    const b = await push(ctx, 0, [coOp(sealed('first'))]);
    assert.equal(b.applied.length, 1);
  });

  it('plaintext clinicalOps (Worker-merged) is not guarded', async () => {
    const ctx = await setup();
    // Plain room copy at clinicalOpsRevision 5 (a sealed write once set it), room at 5.
    const state = { ...emptyRoomState(), clinicalOps: { teams: [{ team_id: 't-synth-a' }] }, clinicalOpsRevision: 5 };
    const { ciphertext, iv } = await encodeRoomState(ctx.env, state);
    ctx.d1.sqlite.prepare('UPDATE room_state SET ciphertext = ?, iv = ? WHERE room_id = ?').run(ciphertext, iv, ctx.roomId);
    ctx.d1.sqlite.prepare('UPDATE rooms SET revision = 5 WHERE id = ?').run(ctx.roomId);
    // Base 0 < 5: a sealed copy would be refused as stale; a plain one is merged.
    const b = await push(ctx, 0, [coOp({ teams: [{ team_id: 't-synth-b' }] })]);
    assert.deepEqual(b.rejected.filter((r) => r.reason === 'stale_clinicalOps'), []);
    assert.equal(b.applied.length, 1);
    assert.deepEqual((await roomCopy(ctx)).teams.map((t) => t.team_id).sort(), ['t-synth-a', 't-synth-b']);
  });

  it('kill switch: CLINICAL_OPS_STALE_GUARD other than "1" applies the stale copy, still records the revision', async () => {
    const ctx = await setup('0');
    await push(ctx, 0, [coOp(sealed('A'))]);
    const b = await push(ctx, 0, [coOp(sealed('B-old'))]);
    assert.equal(b.applied.length, 1);
    assert.deepEqual(await roomCopy(ctx), sealed('B-old'));
    assert.equal((await loadRoomState(ctx.env, ctx.d1, ctx.roomId)).state.clinicalOpsRevision, 2);
    ctx.env.CLINICAL_OPS_STALE_GUARD = '1';
    const c = await push(ctx, 1, [coOp(sealed('C-old'))]);
    assert.equal(c.rejected[0]?.reason, 'stale_clinicalOps');
  });

  it('retry: light pull revision is a base the guard accepts', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    await push(ctx, 1, [noteOp('n')]);
    const b = await push(ctx, 0, [coOp(sealed('B-old'))]);
    assert.equal(b.rejected[0]?.reason, 'stale_clinicalOps');
    const pulled = await lightPull(ctx);
    assert.equal(pulled.revision, 2);
    assert.deepEqual(pulled.state.clinicalOps, sealed('A'));
    const retry = await push(ctx, pulled.revision, [coOp(sealed('A+B'))]);
    assert.equal(retry.applied.length, 1);
    assert.deepEqual(await roomCopy(ctx), sealed('A+B'));
  });

  it('two clients: B pushes on the base both pulled after A wrote; A rows stay', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('v1'))]);
    const base = (await lightPull(ctx)).revision; // A and B both pull here
    const a = await push(ctx, base, [coOp(sealed('v1+A'))]);
    assert.equal(a.applied.length, 1);
    const b = await push(ctx, base, [coOp(sealed('v1+B'))]);
    assert.equal(b.rejected[0]?.reason, 'stale_clinicalOps');
    assert.deepEqual(await roomCopy(ctx), sealed('v1+A'));
  });
});
