/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
// Program-token and admin-key access for the Equipos worker, against the real
// D1 schema (seed row: empty token, inactive). Every refusal pins its exact code.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1 } from './test-sqlite-d1.mjs';
import {
  assertAdminAuth,
  assertEquiposAuth,
  extractAuth,
  rotateEquiposProgramToken,
  setEquiposProgramActive,
  verifyAdminKey,
  verifyEquiposToken,
} from './auth.js';
import { handleEquiposApi } from './routes.js';
import { resetEquiposRotaciones } from './constants.js';

const ADMIN_KEY = 'admin-key-0123456789abcdef';
const ENV = { EQUIPOS_ADMIN_KEY: ADMIN_KEY };

afterEach(() => resetEquiposRotaciones());

/** Flips one character so the value keeps its length (exercises the XOR loop, not the length check). */
const flip = (s, i) => s.slice(0, i) + (s[i] === 'a' ? 'b' : 'a') + s.slice(i + 1);

async function rejectsWith(promise, code) {
  await assert.rejects(promise, (err) => {
    assert.equal(err.code, code);
    return true;
  });
}

function throwsWith(fn, code) {
  assert.throws(fn, (err) => {
    assert.equal(err.code, code);
    return true;
  });
}

async function activeDb() {
  const db = sqliteD1();
  const row = await rotateEquiposProgramToken(db, 'test');
  return { db, token: row.access_token };
}

describe('verifyEquiposToken', () => {
  it('a fresh database (empty seed token, inactive) accepts nothing, not even an empty token', async () => {
    const db = sqliteD1();
    assert.equal(await verifyEquiposToken(db, ''), false);
    assert.equal(await verifyEquiposToken(db, 'anything'), false);
    // Even if someone activates the program without rotating, the empty token must not match.
    await setEquiposProgramActive(db, true);
    assert.equal(await verifyEquiposToken(db, ''), false);
    assert.equal(await verifyEquiposToken(db, '   '), false);
  });

  it('rotation issues a 64-hex token that is accepted and activates the program', async () => {
    const { db, token } = await activeDb();
    assert.match(token, /^[0-9a-f]{64}$/);
    assert.equal(await verifyEquiposToken(db, token), true);
    assert.equal(await verifyEquiposToken(db, `  ${token}\n`), true, 'surrounding whitespace is ignored');
  });

  it('rejects a token differing in its first, middle or last character, or in length', async () => {
    const { db, token } = await activeDb();
    for (const i of [0, 31, 63]) {
      assert.equal(await verifyEquiposToken(db, flip(token, i)), false, `char ${i}`);
    }
    assert.equal(await verifyEquiposToken(db, token.slice(0, -1)), false);
    assert.equal(await verifyEquiposToken(db, `${token}0`), false);
    assert.equal(await verifyEquiposToken(db, token.toUpperCase()), false);
  });

  it('a deactivated program refuses its own correct token, and reactivating restores it', async () => {
    const { db, token } = await activeDb();
    await setEquiposProgramActive(db, false);
    assert.equal(await verifyEquiposToken(db, token), false);
    await setEquiposProgramActive(db, true);
    assert.equal(await verifyEquiposToken(db, token), true);
  });

  it('rotating again revokes the previous token', async () => {
    const { db, token: old } = await activeDb();
    const { access_token: fresh } = await rotateEquiposProgramToken(db, 'test');
    assert.notEqual(fresh, old);
    assert.equal(await verifyEquiposToken(db, old), false);
    assert.equal(await verifyEquiposToken(db, fresh), true);
  });
});

describe('assertEquiposAuth', () => {
  it('maps each missing or bad credential to its own code', async () => {
    const { db, token } = await activeDb();
    await rejectsWith(assertEquiposAuth(db, { token: '', adminKey: '', isAdmin: false }), 'auth_required');
    await rejectsWith(assertEquiposAuth(db, { token: flip(token, 0), adminKey: '', isAdmin: false }), 'invalid_token');
    // A wrong admin key is refused even when a valid program token rides along.
    await rejectsWith(assertEquiposAuth(db, { token, adminKey: 'wrong', isAdmin: false }), 'admin_invalid');
    await assertEquiposAuth(db, { token, adminKey: '', isAdmin: false });
    await assertEquiposAuth(db, { token: '', adminKey: ADMIN_KEY, isAdmin: true });
  });

  it('refuses the right token once the program is deactivated', async () => {
    const { db, token } = await activeDb();
    await setEquiposProgramActive(db, false);
    await rejectsWith(assertEquiposAuth(db, { token, adminKey: '', isAdmin: false }), 'invalid_token');
  });
});

describe('admin key', () => {
  it('verifyAdminKey accepts only the configured key', () => {
    assert.equal(verifyAdminKey(ENV, ADMIN_KEY), true);
    for (const i of [0, 12, ADMIN_KEY.length - 1]) {
      assert.equal(verifyAdminKey(ENV, flip(ADMIN_KEY, i)), false, `char ${i}`);
    }
    assert.equal(verifyAdminKey(ENV, ADMIN_KEY.slice(0, -1)), false);
    assert.equal(verifyAdminKey(ENV, `${ADMIN_KEY}x`), false);
    assert.equal(verifyAdminKey(ENV, ''), false);
    assert.equal(verifyAdminKey(ENV, undefined), false);
  });

  it('an unconfigured (or blank) server key never matches, even an empty or blank key', () => {
    for (const env of [{}, { EQUIPOS_ADMIN_KEY: '' }, { EQUIPOS_ADMIN_KEY: ' \u200B ' }]) {
      assert.equal(verifyAdminKey(env, ''), false);
      assert.equal(verifyAdminKey(env, ' \u200B '), false);
      assert.equal(verifyAdminKey(env, ADMIN_KEY), false);
    }
  });

  it('a key pasted with a BOM, zero-width space or whitespace still matches', () => {
    assert.equal(verifyAdminKey(ENV, `\uFEFF${ADMIN_KEY}`), true);
    assert.equal(verifyAdminKey(ENV, `${ADMIN_KEY}\u200B`), true);
    assert.equal(verifyAdminKey(ENV, ` ${ADMIN_KEY}\n`), true);
    assert.equal(verifyAdminKey({ EQUIPOS_ADMIN_KEY: `${ADMIN_KEY}\n` }, ADMIN_KEY), true);
  });

  it('assertAdminAuth distinguishes not configured, wrong and missing', () => {
    throwsWith(() => assertAdminAuth({}, { adminKey: ADMIN_KEY, isAdmin: false }), 'admin_not_configured');
    throwsWith(() => assertAdminAuth(ENV, { adminKey: 'wrong', isAdmin: false }), 'admin_invalid');
    throwsWith(() => assertAdminAuth(ENV, { adminKey: '', isAdmin: false }), 'admin_required');
    assertAdminAuth(ENV, { adminKey: ADMIN_KEY, isAdmin: true });
  });

  it('extractAuth reads the header or the query string and decides isAdmin itself', () => {
    const viaHeader = extractAuth(new Request('https://x/api/equipos/admin/ping', {
      headers: { 'x-equipos-admin-key': ADMIN_KEY, 'x-equipos-token': ' tok ' },
    }), ENV);
    assert.deepEqual(viaHeader, { token: 'tok', adminKey: ADMIN_KEY, isAdmin: true });
    const viaQuery = extractAuth(new Request(`https://x/api/equipos/admin/ping?ak=${ADMIN_KEY}&t=tok`), ENV);
    assert.deepEqual(viaQuery, { token: 'tok', adminKey: ADMIN_KEY, isAdmin: true });
    const wrong = extractAuth(new Request('https://x/', { headers: { 'x-equipos-admin-key': flip(ADMIN_KEY, 0) } }), ENV);
    assert.equal(wrong.isAdmin, false);
  });
});

describe('end to end through handleEquiposApi', () => {
  async function call(db, subpath, { method = 'GET', headers = {}, body, env = ENV } = {}) {
    const req = new Request(`https://x/api/equipos${subpath}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const res = await handleEquiposApi(req, { ...env, DB: db }, subpath);
    return { status: res.status, json: await res.json() };
  }

  it('the board needs the current program token; refusals are 403 with the exact code', async () => {
    const { db, token } = await activeDb();
    let r = await call(db, '/board/stamp');
    assert.deepEqual([r.status, r.json.error], [403, 'auth_required']);
    r = await call(db, '/board/stamp', { headers: { 'x-equipos-token': flip(token, 63) } });
    assert.deepEqual([r.status, r.json.error], [403, 'invalid_token']);
    r = await call(db, '/board/stamp', { headers: { 'x-equipos-token': token } });
    assert.equal(r.status, 200);
    assert.equal(r.json.ok, true);
  });

  it('admin rotate and deactivate take effect for program-token holders', async () => {
    const { db, token: old } = await activeDb();
    const admin = { 'x-equipos-admin-key': ADMIN_KEY };

    let r = await call(db, '/admin/access/rotate', { method: 'POST', headers: { 'x-equipos-token': old }, body: {} });
    assert.deepEqual([r.status, r.json.error], [403, 'admin_required'], 'a program token is not an admin key');
    r = await call(db, '/admin/access/rotate', { method: 'POST', headers: { 'x-equipos-admin-key': 'wrong' }, body: {} });
    assert.deepEqual([r.status, r.json.error], [403, 'admin_invalid']);
    assert.equal((await call(db, '/board/stamp', { headers: { 'x-equipos-token': old } })).status, 200, 'refused rotate changed nothing');

    r = await call(db, '/admin/access/rotate', { method: 'POST', headers: admin, body: {} });
    assert.equal(r.status, 200);
    const fresh = r.json.row.access_token;
    assert.equal((await call(db, '/board/stamp', { headers: { 'x-equipos-token': old } })).json.error, 'invalid_token');
    assert.equal((await call(db, '/board/stamp', { headers: { 'x-equipos-token': fresh } })).status, 200);

    r = await call(db, '/admin/access/set-active', { method: 'POST', headers: admin, body: { active: false } });
    assert.equal(r.status, 200);
    assert.equal((await call(db, '/board/stamp', { headers: { 'x-equipos-token': fresh } })).json.error, 'invalid_token');
    r = await call(db, '/access/invite');
    assert.deepEqual([r.status, r.json.error], [400, 'access_inactive'], 'the public invite link stops handing out the token');
  });

  it('the public invite link is refused before the first rotation, then returns the live token', async () => {
    const db = sqliteD1();
    let r = await call(db, '/access/invite');
    assert.equal(r.json.error, 'access_inactive');
    await setEquiposProgramActive(db, true);
    r = await call(db, '/access/invite');
    assert.equal(r.json.error, 'access_not_ready', 'active but no token yet');
    const { access_token: token } = await rotateEquiposProgramToken(db, 'test');
    r = await call(db, '/access/invite');
    assert.deepEqual(r.json, { ok: true, token });
  });

  it('purge-queue (frees every device, empties its queue) needs the admin key, not the program token', async () => {
    const { db, token } = await activeDb();
    db.sqlite.prepare("UPDATE equipos_device SET status = 'in_use', holder_name = 'Dra. A' WHERE device_type = 'lumify'").run();
    let r = await call(db, '/admin/purge-queue', { method: 'POST', headers: { 'x-equipos-token': token }, body: { deviceType: 'all' } });
    assert.deepEqual([r.status, r.json.error], [403, 'admin_required']);
    assert.equal(db.sqlite.prepare("SELECT status FROM equipos_device WHERE device_type = 'lumify'").get().status, 'in_use');
    r = await call(db, '/admin/purge-queue', { method: 'POST', headers: { 'x-equipos-admin-key': ADMIN_KEY }, body: { deviceType: 'all' } });
    assert.equal(r.status, 200);
    assert.equal(db.sqlite.prepare("SELECT status FROM equipos_device WHERE device_type = 'lumify'").get().status, 'available');
  });

  it('an admin key works on admin routes only when the server has one configured', async () => {
    const db = sqliteD1();
    let r = await call(db, '/admin/ping', { headers: { 'x-equipos-admin-key': ADMIN_KEY }, env: {} });
    assert.deepEqual([r.status, r.json.error], [403, 'admin_not_configured']);
    r = await call(db, '/admin/ping', { headers: { 'x-equipos-admin-key': ADMIN_KEY } });
    assert.deepEqual([r.status, r.json], [200, { ok: true, admin: true }]);
    r = await call(db, '/admin/verify', { method: 'POST', body: { adminKey: ADMIN_KEY } });
    assert.equal(r.status, 200, 'the key may come in the body for /admin/verify');
    r = await call(db, '/admin/verify', { method: 'POST', body: { adminKey: flip(ADMIN_KEY, 5) } });
    assert.deepEqual([r.status, r.json.error], [403, 'admin_invalid']);
  });
});
