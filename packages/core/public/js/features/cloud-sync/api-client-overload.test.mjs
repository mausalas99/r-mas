import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSyncApi } from './api-client.mjs';
import { CLOUD_OVERLOAD_USER_MESSAGE, isCloudOverloadError } from './cloud-sync-timing.mjs';
import { humanizeCloudSyncErrorMessage } from './cloud-sync-error-text.mjs';

const RAW = 'D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.';

function overloadResponse(status = 503) {
  return new Response(JSON.stringify({ error: status === 503 ? 'overloaded' : 'internal_error', message: RAW }), {
    status,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '0' },
  });
}

function withFetch(impl, fn) {
  const prev = globalThis.fetch;
  globalThis.fetch = impl;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

const api = () => createCloudSyncApi({ getBaseUrl: () => 'https://nube.test', getToken: () => '' });

test('GET retries on D1 overload and then succeeds', async () => {
  let calls = 0;
  await withFetch(async () => {
    calls += 1;
    if (calls < 3) return overloadResponse();
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }, async () => {
    const res = await api().ping();
    assert.deepEqual(res, { ok: true });
    assert.equal(calls, 3);
  });
});

test('overload error never exposes raw D1 text', async () => {
  await withFetch(async () => overloadResponse(500), async () => {
    await assert.rejects(api().ping(), (err) => {
      assert.equal(err.message, CLOUD_OVERLOAD_USER_MESSAGE);
      assert.equal(err.data.message, CLOUD_OVERLOAD_USER_MESSAGE);
      assert.equal(err.data.rawMessage, RAW);
      assert.ok(isCloudOverloadError(err));
      return true;
    });
  });
});

test('humanizer maps raw D1 overload text', () => {
  assert.equal(humanizeCloudSyncErrorMessage(RAW), CLOUD_OVERLOAD_USER_MESSAGE);
});

test('pull with labsHave asks for a patient-delta catch-up snapshot', async () => {
  let url = '';
  await withFetch(async (u) => {
    url = String(u);
    return new Response(JSON.stringify({ revision: 5, ops: [] }), { status: 200 });
  }, async () => {
    await api().pull('room-1', 3, { labsHave: ['p1', 'p2'] });
  });
  const q = new URL(url).searchParams;
  assert.equal(q.get('labsHave'), 'p1,p2');
  assert.equal(q.get('patientsDelta'), '1');
});

// Server admin PIN (docs/core/33-server-admin-pin.md): the Servicio PUT carries the session bearer and X-Admin-Pin.
test('adminPutServiceConfig sends the session bearer and X-Admin-Pin', async () => {
  let seen;
  await withFetch(async (_url, init) => {
    seen = init.headers;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }, async () => {
    const authed = createCloudSyncApi({ getBaseUrl: () => 'https://nube.test', getToken: () => 'tok-demo' });
    await authed.adminPutServiceConfig({ wards: [] }, { adminPin: 'pin-demo-123' });
    assert.equal(seen.Authorization, 'Bearer tok-demo');
    assert.equal(seen['X-Admin-Pin'], 'pin-demo-123');
    assert.equal(seen['X-Sync-Admin-Key'], undefined);
    await authed.adminPutServiceConfig({ wards: [] });
    assert.equal(seen['X-Admin-Pin'], undefined);
  });
});
