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
