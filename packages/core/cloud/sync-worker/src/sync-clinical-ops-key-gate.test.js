// Team-doc key gate (docs/core/29-clinical-ops-stale-guard.md, "Mixed versions"):
// a PLAIN clinicalOps push is refused while the stored team doc is sealed, so a
// client without the room key cannot hide its rows beside the envelope.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRoute } from './routes.js';
import { loadRoomState } from './sync.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import { MIN_IOS_BUILD_SEALED_TEAM_DOC } from './sync.js';

const KEY = 'ab'.repeat(32);
let roomSeq = 0;

async function setup({ keyed = true } = {}) {
  const d1 = sqliteD1();
  const roomId = `room-kg-${++roomSeq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId });
  if (keyed) d1.sqlite.prepare("UPDATE rooms SET wrapped_dek_ct = 'CT', wrapped_dek_iv = 'IV', wrapped_dek_salt = 'S' WHERE id = ?").run(roomId);
  return { d1, roomId, env };
}

let clock = 0;
const at = () => new Date(Date.UTC(2026, 11, 11, 12, 0, clock++)).toISOString();
const sealed = (ct) => ({ enc: 1, iv: 'iv', ct });
const plainDoc = (teamId) => ({ teams: [{ team_id: teamId, name: 'Equipo sintético' }], clinical_users: [] });
const coOp = (value) => ({ path: 'clinicalOps', value, updatedAt: at(), actorId: 'u1' });
const noteOp = (value) => ({ path: 'entries/p1/note', value, updatedAt: at(), actorId: 'u1' });
let mid = 0;

async function push(ctx, baseRevision, ops, headers = {}) {
  const body = { clientMutationId: `kg${++mid}`, baseRevision, ops };
  const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/mutations`, {
    method: 'POST',
    headers: { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  const res = await handleApiRoute(req, ctx.env);
  return { status: res.status, headers: res.headers, json: await res.json() };
}
async function roomNow(ctx) {
  const { state } = await loadRoomState(ctx.env, ctx.d1, ctx.roomId);
  const { revision } = ctx.d1.sqlite.prepare('SELECT revision FROM rooms WHERE id = ?').get(ctx.roomId);
  const mutations = ctx.d1.sqlite.prepare('SELECT COUNT(*) AS n FROM mutations WHERE room_id = ?').get(ctx.roomId).n;
  return { state, revision, mutations };
}

describe('team-doc key gate', () => {
  it('refuses a plain team doc over a sealed one: 409 room_key_required, Spanish message, nothing written', async () => {
    const ctx = await setup();
    assert.equal((await push(ctx, 0, [coOp(sealed('A'))])).status, 200);
    const before = await roomNow(ctx);
    const r = await push(ctx, 1, [coOp(plainDoc('t-synth-1'))]);
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'room_key_required');
    assert.match(r.json.message, /^La sala ahora está protegida\. Reinicia R\+/);
    const after = await roomNow(ctx);
    assert.equal(after.revision, before.revision);
    assert.equal(after.mutations, before.mutations);
    assert.deepEqual(after.state.clinicalOps, sealed('A'));
  });

  it('the message never reads as a rate limit to v8.6.2 (cloud-sync-timing.mjs rate check)', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const r = await push(ctx, 1, [coOp(plainDoc('t-synth-1'))]);
    assert.doesNotMatch(r.json.message, /rate.?limit|too many|429|demasiados intentos/i);
    assert.equal(r.headers.get('Retry-After'), null);
  });

  it('refuses a plain null too: a keyless delete must not wipe the sealed doc', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const r = await push(ctx, 1, [coOp(null)]);
    assert.equal(r.status, 409);
    assert.deepEqual((await roomNow(ctx)).state.clinicalOps, sealed('A'));
  });

  it('a mixed batch (patient op + plain team doc) is refused whole', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const before = await roomNow(ctx);
    const r = await push(ctx, 1, [noteOp('nota sintética'), coOp(plainDoc('t-synth-1'))]);
    assert.equal(r.status, 409);
    const after = await roomNow(ctx);
    assert.equal(after.revision, before.revision);
    assert.equal(after.state.entries?.find((e) => e.id === 'p1')?.note, undefined);
  });

  it('a sealed team doc over a sealed one applies', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const r = await push(ctx, 1, [coOp(sealed('B'))]);
    assert.equal(r.status, 200);
    assert.equal(r.json.applied.length, 1);
    assert.deepEqual((await roomNow(ctx)).state.clinicalOps, sealed('B'));
  });

  it('a plain team doc over a plain one merges as before, even in a keyed room', async () => {
    const ctx = await setup({ keyed: true });
    await push(ctx, 0, [coOp(plainDoc('t-synth-1'))]);
    const r = await push(ctx, 1, [coOp(plainDoc('t-synth-2'))]);
    assert.equal(r.status, 200);
    const ids = (await roomNow(ctx)).state.clinicalOps.teams.map((t) => t.team_id).sort();
    assert.deepEqual(ids, ['t-synth-1', 't-synth-2']);
  });

  it('a plain team doc in a room with no key and no doc applies', async () => {
    const ctx = await setup({ keyed: false });
    const r = await push(ctx, 0, [coOp(plainDoc('t-synth-1'))]);
    assert.equal(r.status, 200);
  });

  it('patient ops pass while the team doc is sealed', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const r = await push(ctx, 1, [noteOp('nota sintética')]);
    assert.equal(r.status, 200);
  });

  it(`an iPhone below build ${MIN_IOS_BUILD_SEALED_TEAM_DOC} gets 426 with an update message, never 429/503`, async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    for (const build of [String(MIN_IOS_BUILD_SEALED_TEAM_DOC - 1), '', 'x']) {
      const r = await push(ctx, 1, [coOp(plainDoc('t-synth-1'))], { 'X-Client-Kind': 'ios', 'X-iOS-Build': build });
      assert.equal(r.status, 426, `build "${build}"`);
      assert.equal(r.json.error, 'update_required');
      assert.equal(r.json.message, 'Actualiza R+ para editar equipos. Tus pacientes y signos se siguen enviando.');
    }
    assert.deepEqual((await roomNow(ctx)).state.clinicalOps, sealed('A'));
  });

  it('a fixed iPhone build gets the 409 like a desktop', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const r = await push(ctx, 1, [coOp(plainDoc('t-synth-1'))], {
      'X-Client-Kind': 'ios',
      'X-iOS-Build': String(MIN_IOS_BUILD_SEALED_TEAM_DOC),
    });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'room_key_required');
  });

  it('a pull is never answered 426, even for an old iPhone', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(sealed('A'))]);
    const req = new Request(`https://x/api/sync/v1/rooms/${ctx.roomId}/pull?since=0`, {
      headers: { Authorization: 'Bearer tok-u1', 'X-Client-Kind': 'ios', 'X-iOS-Build': '1' },
    });
    assert.equal((await handleApiRoute(req, ctx.env)).status, 200);
  });

  it('a refused push writes no internoAccessUpsert sidecar row', async () => {
    const ctx = await setup();
    ctx.d1.sqlite.prepare("UPDATE rooms SET sala = 'Sala 1' WHERE id = ?").run(ctx.roomId);
    await push(ctx, 0, [coOp(sealed('A'))]);
    const sidecar = { type: 'internoAccessUpsert', sala: 'Sala 1', accessToken: 'tok-interno-synth' };
    const r = await push(ctx, 1, [sidecar, coOp(plainDoc('t-synth-1'))]);
    assert.equal(r.status, 409);
    assert.equal(ctx.d1.sqlite.prepare('SELECT COUNT(*) AS n FROM sala_interno_access').get().n, 0);
  });

  it('the team doc turns sealed between commit attempts: the retry sees it and refuses', async () => {
    const ctx = await setup();
    await push(ctx, 0, [coOp(plainDoc('t-synth-0'))]);
    // A sealed push lands while our first commit is in flight (after our state read).
    const prepare = ctx.d1.prepare;
    const batch = ctx.d1.batch;
    let commitPending = false;
    let armed = true;
    let raced = false;
    ctx.d1.prepare = (sql) => {
      if (/INSERT INTO mutations/.test(sql)) commitPending = true;
      return prepare(sql);
    };
    ctx.d1.batch = async (stmts) => {
      if (armed && commitPending) {
        armed = false;
        commitPending = false;
        const rival = await push(ctx, 1, [coOp(sealed('RIVAL'))]);
        raced = rival.status === 200;
      }
      commitPending = false;
      return batch(stmts);
    };
    const r = await push(ctx, 1, [coOp(plainDoc('t-synth-1'))]);
    ctx.d1.prepare = prepare;
    ctx.d1.batch = batch;
    assert.ok(raced, 'the rival sealed push committed first');
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'room_key_required');
    const now = await roomNow(ctx);
    assert.deepEqual(now.state.clinicalOps, sealed('RIVAL'));
    assert.equal(now.revision, 2);
  });
});
