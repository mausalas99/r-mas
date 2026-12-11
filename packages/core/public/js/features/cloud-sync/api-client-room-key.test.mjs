import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSyncApi } from './api-client.mjs';
import { generateDek } from './crypto.mjs';

const KEY_REQUIRED = {
  error: 'room_key_required',
  message: 'La sala ahora está protegida. Reinicia R+ para enviar tus cambios. Si sigue, vuelve a entrar a la sala con el código nuevo.',
};

function withFetch(impl, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = impl;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const teamOp = { path: 'clinicalOps', value: { teams: [{ team_id: 't-synth-1' }] }, updatedAt: '2026-12-11T12:00:00.000Z' };

test('a push refused with room_key_required loads the key, then rethrows: no blind sealed resend', async () => {
  const dek = await generateDek();
  let held = null;
  let loads = 0;
  const bodies = [];
  const api = createCloudSyncApi({
    getBaseUrl: () => 'https://nube.test',
    getToken: () => '',
    getRoomDek: () => held,
    loadRoomKey: async () => {
      loads += 1;
      held = dek;
      return true;
    },
  });
  await withFetch(async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return json(409, KEY_REQUIRED);
  }, async () => {
    await assert.rejects(api.push('room-synth', { clientMutationId: 'm1', baseRevision: 1, ops: [teamOp] }), (err) => {
      assert.equal(err.data.error, 'room_key_required');
      return true;
    });
  });
  assert.equal(loads, 1);
  assert.equal(bodies.length, 1, 'the ops were built without the sealed rows: the caller pulls first');
  assert.ok(held, 'the key is cached for the next push');
});

test('no key to load: the 409 is thrown as is, so the outbox keeps the ops', async () => {
  let calls = 0;
  const api = createCloudSyncApi({
    getBaseUrl: () => 'https://nube.test',
    getToken: () => '',
    getRoomDek: () => null,
    loadRoomKey: async () => false,
  });
  await withFetch(async () => {
    calls += 1;
    return json(409, KEY_REQUIRED);
  }, async () => {
    await assert.rejects(api.push('room-synth', { clientMutationId: 'm1', baseRevision: 1, ops: [teamOp] }), (err) => {
      assert.equal(err.status, 409);
      assert.equal(err.data.error, 'room_key_required');
      assert.equal(err.message, KEY_REQUIRED.message);
      return true;
    });
  });
  assert.equal(calls, 1, 'no blind retry');
});

test('another 409 never triggers a key load', async () => {
  let loads = 0;
  const api = createCloudSyncApi({
    getBaseUrl: () => 'https://nube.test',
    getToken: () => '',
    getRoomDek: () => null,
    loadRoomKey: async () => {
      loads += 1;
      return true;
    },
  });
  await withFetch(async () => json(409, { error: 'revision_stale', message: 'x' }), async () => {
    await assert.rejects(api.push('room-synth', { clientMutationId: 'm1', baseRevision: 1, ops: [teamOp] }));
  });
  assert.equal(loads, 0);
});
