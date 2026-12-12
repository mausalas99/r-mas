/* global Response, Blob -- Node has the Fetch API. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { equiposAdminFetch, equiposAdminPhotoUrl, fetchEquiposPhotoObjectUrl, setEquiposAdminKey, verifyEquiposAdminKey } =
  await import('./equipos-admin-api.mjs');

const API = 'https://lista.example';
const KEY = 'admin-key-0123456789';
const TOKEN = 'a'.repeat(64);

function recordingFetch(body = {}, init = {}) {
  const calls = [];
  const impl = async (url, opts) => {
    calls.push({ url: String(url), headers: opts?.headers || {} });
    return init.blob
      ? new Response(new Blob(['jpeg-bytes'], { type: 'image/jpeg' }), { status: init.status || 200 })
      : new Response(JSON.stringify(body), { status: init.status || 200 });
  };
  return { calls, impl };
}

describe('Equipos admin secrets stay out of URLs', () => {
  it('a photo is fetched with the token and admin key in headers, never in the URL', async () => {
    setEquiposAdminKey(KEY);
    const { calls, impl } = recordingFetch({}, { blob: true });
    const src = await fetchEquiposPhotoObjectUrl(API, TOKEN, 'ph 1', impl);
    assert.match(src, /^blob:/);
    assert.equal(calls[0].url, `${API}/api/equipos/v1/photos/ph%201`);
    assert.equal(calls[0].url.includes(KEY) || calls[0].url.includes(TOKEN), false);
    assert.deepEqual(calls[0].headers, { 'X-Equipos-Token': TOKEN, 'X-Equipos-Admin-Key': KEY });
    assert.equal(equiposAdminPhotoUrl(API, 'x').includes('?'), false);
  });

  it('a refused photo gives no URL rather than a broken one', async () => {
    const { impl } = recordingFetch({ error: 'invalid_token' }, { status: 403 });
    assert.equal(await fetchEquiposPhotoObjectUrl(API, TOKEN, 'ph1', impl), '');
  });

  it('admin API calls and key verification carry no secret in the URL', async () => {
    setEquiposAdminKey(KEY);
    const prev = globalThis.fetch;
    const { calls, impl } = recordingFetch({ ok: true });
    globalThis.fetch = impl;
    try {
      await equiposAdminFetch(API, TOKEN, '/admin/sessions', { query: { limit: 25, offset: 0 } });
      await verifyEquiposAdminKey(API, TOKEN, KEY);
    } finally {
      globalThis.fetch = prev;
    }
    assert.equal(calls[0].url, `${API}/api/equipos/v1/admin/sessions?limit=25&offset=0`);
    assert.equal(calls[1].url, `${API}/api/equipos/v1/admin/verify`);
    for (const c of calls) {
      assert.equal(c.url.includes(KEY) || c.url.includes(TOKEN), false, c.url);
      assert.equal(c.headers['X-Equipos-Admin-Key'], KEY);
    }
  });
});
