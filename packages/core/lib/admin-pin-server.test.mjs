import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './db/schema.mjs';
import { getAppMeta } from './db/db-manager-app-meta.mjs';
import { setAdminAccessCode } from './admin-access-code.mjs';
import { DEFAULT_CLOUD_SYNC_URL as RENDERER_DEFAULT_URL } from '../public/js/features/cloud-sync/settings.mjs';
import {
  DEFAULT_CLOUD_SYNC_URL,
  adminPinServerBase,
  adminPinStatus,
  checkAdminPin,
  setAdminPin,
} from './admin-pin-server.mjs';

// Server admin PIN (docs/core/33-server-admin-pin.md, "Contract"). Synthetic PINs only.
const TOKEN = 'tok-demo';
const PIN = 'pin-demo-123';

function setup(routes = {}, { flag = false, env = {} } = {}) {
  const db = new Database(':memory:');
  applyMigrations(db);
  if (flag) db.prepare(`INSERT INTO app_meta (key, value) VALUES ('admin_pin_server', '1')`).run();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : undefined });
    const route = routes[`${init.method} ${new URL(url).pathname}`];
    if (!route) throw new TypeError('fetch failed');
    const [status, data] = typeof route === 'function' ? route(JSON.parse(init.body || '{}')) : route;
    return { status, json: async () => data };
  };
  const ctx = (nube) => ({ withDb: async (fn) => fn(db), nube, fetchImpl, env });
  return { db, calls, ctx, flagSet: () => getAppMeta(db, 'admin_pin_server') === '1' };
}
const P = '/api/sync/v1/admin-pin';
const ON = { on: true, token: TOKEN };

describe('admin-pin-server: base URL', () => {
  it('main default equals the renderer default', () => {
    assert.equal(DEFAULT_CLOUD_SYNC_URL, RENDERER_DEFAULT_URL);
  });
  it('only the env var overrides it', () => {
    assert.equal(adminPinServerBase({}), DEFAULT_CLOUD_SYNC_URL);
    assert.equal(adminPinServerBase({ R_PLUS_CLOUD_SYNC_URL: 'http://127.0.0.1:8787/' }), 'http://127.0.0.1:8787');
  });
  it('a URL in the payload is ignored', async () => {
    const t = setup({ [`GET ${P}/status`]: [200, { set: true }] });
    await adminPinStatus(t.ctx({ ...ON, url: 'https://evil.example', baseUrl: 'https://evil.example' }));
    assert.ok(t.calls[0].url.startsWith(DEFAULT_CLOUD_SYNC_URL + P));
    assert.equal(t.calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  });
});

describe('admin-pin-server: mode', () => {
  it('Nube off and no server flag → local PIN, no network', async () => {
    const t = setup();
    setAdminAccessCode(t.db, { userId: 'u1', newCode: PIN });
    assert.deepEqual(await adminPinStatus(t.ctx({ on: false })), { isSet: true, server: false });
    assert.deepEqual(await checkAdminPin(t.ctx({ on: false }), PIN), { mode: 'local' });
    assert.equal(t.calls.length, 0);
  });
  it('Nube on but signed out → refused', async () => {
    const t = setup();
    await assert.rejects(checkAdminPin(t.ctx({ on: true }), PIN), /Inicia sesión en Nube/);
  });
  it('the first set:true writes the one-way flag; after it a "local" payload still goes to the server', async () => {
    const t = setup({ [`GET ${P}/status`]: [200, { set: true, version: 1 }], [`POST ${P}/verify`]: [200, { ok: true }] });
    assert.deepEqual(await adminPinStatus(t.ctx(ON)), { isSet: true, server: true });
    assert.ok(t.flagSet());
    await assert.rejects(checkAdminPin(t.ctx({ on: false }), PIN), /Inicia sesión en Nube/);
    assert.deepEqual(await checkAdminPin(t.ctx({ on: false, token: TOKEN }), PIN), { mode: 'server', valid: true });
  });
  it('set:false does not write the flag; admin checks refuse until the PIN exists', async () => {
    const t = setup({ [`GET ${P}/status`]: [200, { set: false, version: null }] });
    assert.deepEqual(await adminPinStatus(t.ctx(ON)), { isSet: false, server: true });
    assert.equal(t.flagSet(), false);
    await assert.rejects(checkAdminPin(t.ctx(ON), PIN), /Falta crear el PIN del servicio/);
  });
  it('offline → refused with the Nube text', async () => {
    const t = setup({}, { flag: true });
    await assert.rejects(checkAdminPin(t.ctx(ON), PIN), /Sin conexión: el PIN se verifica en Nube\./);
    await assert.rejects(adminPinStatus(t.ctx(ON)), /Sin conexión/);
  });
});

describe('admin-pin-server: verify', () => {
  const st = [200, { set: true, version: 2 }];
  it('only ok === true passes; ok:false is a wrong PIN', async () => {
    const t = setup({ [`GET ${P}/status`]: st, [`POST ${P}/verify`]: (b) => [200, { ok: b.pin === PIN }] });
    assert.deepEqual(await checkAdminPin(t.ctx(ON), `  ${PIN} `), { mode: 'server', valid: true });
    assert.equal(t.calls.at(-1).body.pin, PIN, 'trimmed before sending');
    assert.deepEqual(await checkAdminPin(t.ctx(ON), 'wrong-pin'), { mode: 'server', valid: false });
  });
  it('any other shape or status is a refusal, never a pass', async () => {
    for (const answer of [[200, { ok: 'true' }], [200, {}], [500, { ok: true }], [302, null]]) {
      const t = setup({ [`GET ${P}/status`]: st, [`POST ${P}/verify`]: answer });
      await assert.rejects(checkAdminPin(t.ctx(ON), PIN), Error, JSON.stringify(answer));
    }
  });
  it('a redirect is a refusal, never followed', async () => {
    const t = setup({ [`GET ${P}/status`]: st, [`POST ${P}/verify`]: [200, { ok: true }] });
    const ctx = t.ctx(ON);
    const inner = ctx.fetchImpl;
    const modes = [];
    ctx.fetchImpl = async (url, init) => {
      modes.push(init.redirect);
      // What fetch does with redirect: 'error' when the server answers 3xx.
      if (url.endsWith('/verify')) throw new TypeError('fetch failed: unexpected redirect');
      return inner(url, init);
    };
    await assert.rejects(checkAdminPin(ctx, PIN), /Sin conexión/);
    assert.deepEqual(modes, ['error', 'error']);
  });

  it('server messages pass through (429, 403)', async () => {
    const t = setup({
      [`GET ${P}/status`]: st,
      [`POST ${P}/verify`]: [429, { error: 'rate_limited', message: 'Demasiados intentos. Espera 15 minutos.' }],
    });
    await assert.rejects(checkAdminPin(t.ctx(ON), PIN), /Demasiados intentos/);
  });
  it('an empty PIN is wrong without a network call', async () => {
    const t = setup({ [`GET ${P}/status`]: st }, { flag: true });
    assert.deepEqual(await checkAdminPin(t.ctx(ON), '  '), { mode: 'server', valid: false });
    assert.ok(!t.calls.some((c) => c.url.endsWith('/verify')));
  });
});

describe('admin-pin-server: set and change', () => {
  it('no server PIN → set-first, then the flag is on', async () => {
    const t = setup({ [`GET ${P}/status`]: [200, { set: false }], [`POST ${P}/set-first`]: [200, { ok: true, version: 1 }] });
    assert.deepEqual(await setAdminPin(t.ctx(ON), { newCode: PIN }), { mode: 'server' });
    assert.deepEqual(t.calls.at(-1).body, { pin: PIN });
    assert.ok(t.flagSet());
  });
  it('server PIN set → change with current and next; errors pass through', async () => {
    const t = setup({
      [`GET ${P}/status`]: [200, { set: true }],
      [`POST ${P}/change`]: (b) => (b.current === PIN ? [200, { ok: true, version: 3 }] : [403, { error: 'forbidden', message: 'PIN actual incorrecto.' }]),
    });
    assert.deepEqual(await setAdminPin(t.ctx(ON), { currentCode: PIN, newCode: 'pin-demo-456' }), { mode: 'server' });
    assert.deepEqual(t.calls.at(-1).body, { current: PIN, next: 'pin-demo-456' });
    await assert.rejects(setAdminPin(t.ctx(ON), { currentCode: 'nope-nope', newCode: 'pin-demo-789' }), /PIN actual incorrecto/);
  });
  it('a non-admin Nube account cannot create the first PIN', async () => {
    const t = setup({
      [`GET ${P}/status`]: [200, { set: false }],
      [`POST ${P}/set-first`]: [403, { error: 'forbidden', message: 'Solo una cuenta Nube con rol admin puede crear el PIN.' }],
    });
    await assert.rejects(setAdminPin(t.ctx(ON), { newCode: PIN }), /rol admin/);
    assert.equal(t.flagSet(), false);
  });
  it('local mode → the caller keeps the local path', async () => {
    const t = setup();
    assert.deepEqual(await setAdminPin(t.ctx({ on: false }), { newCode: PIN }), { mode: 'local' });
    assert.equal(t.calls.length, 0);
  });
});
