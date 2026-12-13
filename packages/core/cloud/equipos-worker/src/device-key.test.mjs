/* global Request */
/**
 * Per-phone key for Equipos queue spots and checkouts, through the real routes on the real
 * schema (SQLite). Names are typed by hand; the key is what stops a phone from leaving,
 * skipping or returning in someone else's name. Each refusal checks that nothing changed.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { rotateEquiposProgramToken } from './auth.js';
import { handleEquiposApi } from './routes.js';
import { resetEquiposRotaciones } from './constants.js';
import { hashDeviceKey, normalizeDeviceKey } from './actions.js';
import { sqliteD1 as sqliteD1For } from '../../sync-worker/src/test-sqlite-d1.mjs';

// The sync Worker's D1 test adapter, on this Worker's schema/*.sql.
const sqliteD1 = () => sqliteD1For(new URL('../schema/', import.meta.url));

afterEach(() => resetEquiposRotaciones());

const ADMIN_KEY = 'admin-key-0123456789abcdef';
const KEY_A = 'A'.repeat(43);
const KEY_B = 'B'.repeat(43);
const ANA = { reporterName: 'Ana', rotation: 'Sala 1' };
const LUIS = { reporterName: 'Luis', rotation: 'Sala 2' };
const DEV = 'ultrasound'; // no photo needed

async function setup() {
  const db = sqliteD1();
  const { access_token: token } = await rotateEquiposProgramToken(db, 'test');
  const call = async (subpath, body, { admin = false } = {}) => {
    const headers = { 'Content-Type': 'application/json', 'x-equipos-token': token };
    if (admin) headers['x-equipos-admin-key'] = ADMIN_KEY;
    const req = new Request(`https://x/api/equipos${subpath}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const res = await handleEquiposApi(req, { EQUIPOS_ADMIN_KEY: ADMIN_KEY, DB: db }, subpath);
    return { status: res.status, json: await res.json() };
  };
  return { db, call };
}

const queue = (db) =>
  db.sqlite.prepare('SELECT reporter_name FROM equipos_waitlist WHERE device_type = ? ORDER BY position').all(DEV).map((r) => r.reporter_name);
const device = (db) => ({ ...db.sqlite.prepare('SELECT status, holder_name FROM equipos_device WHERE device_type = ?').get(DEV) });
const keyRows = (db) => db.sqlite.prepare('SELECT kind, ref FROM equipos_device_keys ORDER BY kind, ref').all().map((r) => ({ ...r }));

describe('queue spot belongs to the phone that joined', () => {
  it('another phone typing the same name cannot leave or skip it; the same phone can', async () => {
    const { db, call } = await setup();
    assert.equal((await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A })).status, 200);
    assert.equal((await call('/waitlist/join', { ...LUIS, deviceType: DEV, deviceKey: KEY_B })).status, 200);

    for (const deviceKey of [KEY_B, undefined, 'too-short']) {
      for (const path of ['/waitlist/leave', '/waitlist/skip']) {
        const r = await call(path, { ...ANA, deviceType: DEV, deviceKey });
        assert.deepEqual([r.status, r.json.error], [403, 'device_key_mismatch'], `${path} key=${deviceKey}`);
      }
    }
    assert.deepEqual(queue(db), ['Ana', 'Luis']);

    assert.equal((await call('/waitlist/skip', { ...ANA, deviceType: DEV, deviceKey: KEY_A })).status, 200);
    assert.deepEqual(queue(db), ['Luis', 'Ana']);
    assert.equal((await call('/waitlist/leave', { ...ANA, deviceType: DEV, deviceKey: KEY_A })).status, 200);
    assert.deepEqual(queue(db), ['Luis']);
    assert.equal(keyRows(db).length, 1, "Ana's key went with her spot");
  });

  it('a spot made without a key (older page) keeps the name-only check', async () => {
    const { db, call } = await setup();
    await call('/waitlist/join', { ...ANA, deviceType: DEV });
    assert.deepEqual(keyRows(db), []);
    assert.equal((await call('/waitlist/leave', { ...ANA, deviceType: DEV })).status, 200);
    assert.deepEqual(queue(db), []);
  });

  it('adminForce works only with the admin key', async () => {
    const { db, call } = await setup();
    await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    await call('/waitlist/join', { ...LUIS, deviceType: DEV, deviceKey: KEY_B });
    const body = { ...ANA, deviceType: DEV, deviceKey: KEY_B, adminForce: true };
    assert.equal((await call('/waitlist/skip', body)).json.error, 'device_key_mismatch');
    assert.equal((await call('/waitlist/leave', body)).json.error, 'device_key_mismatch');
    assert.deepEqual(queue(db), ['Ana', 'Luis']);
    assert.equal((await call('/waitlist/skip', body, { admin: true })).status, 200);
    assert.deepEqual(queue(db), ['Luis', 'Ana']);
    assert.equal((await call('/waitlist/leave', body, { admin: true })).status, 200);
    assert.deepEqual(queue(db), ['Luis']);
  });

  it('checking out in the name of the head of the queue does not count as their turn', async () => {
    const { db, call } = await setup();
    await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    const r = await call('/checkout', { ...ANA, deviceType: DEV, deviceKey: KEY_B });
    assert.deepEqual([r.status, r.json.error], [409, 'not_in_queue']);
    assert.equal(device(db).status, 'available');

    // Taking it anyway is the visible out-of-turn path: the queue is told, Ana keeps her spot.
    const bypass = await call('/checkout', { ...ANA, deviceType: DEV, deviceKey: KEY_B, forceQueueBypass: true });
    assert.equal(bypass.json.queueBypassed, true);
    assert.deepEqual(queue(db), ['Ana']);
  });

  it('the real head of the queue takes it and leaves the queue', async () => {
    const { db, call } = await setup();
    await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    const r = await call('/checkout', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.queueBypassed, false);
    assert.deepEqual(queue(db), []);
    assert.deepEqual(keyRows(db), [{ kind: 'holder', ref: DEV }]);
  });
});

describe('a device taken can be returned only by the phone that took it', () => {
  it('same name from another phone is refused; the holder phone returns it', async () => {
    const { db, call } = await setup();
    assert.equal((await call('/checkout', { ...ANA, deviceType: DEV, deviceKey: KEY_A })).status, 200);
    for (const deviceKey of [KEY_B, undefined]) {
      const r = await call('/return', { ...ANA, deviceType: DEV, deviceKey });
      assert.deepEqual([r.status, r.json.error], [403, 'device_key_mismatch']);
    }
    assert.deepEqual(device(db), { status: 'in_use', holder_name: 'Ana' });
    assert.equal((await call('/return', { ...ANA, deviceType: DEV, deviceKey: KEY_A })).status, 200);
    assert.equal(device(db).status, 'available');
    assert.deepEqual(keyRows(db), []);
  });

  it('adminForce in the body alone does not return someone else\'s device', async () => {
    const { db, call } = await setup();
    await call('/checkout', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    const body = { ...LUIS, deviceType: DEV, deviceKey: KEY_B, adminForce: true };
    assert.deepEqual((await call('/return', body)).json.error, 'not_holder');
    assert.equal(device(db).status, 'in_use');
    assert.equal((await call('/return', body, { admin: true })).status, 200);
    const closed = db.sqlite.prepare('SELECT closed_reason FROM equipos_sessions').get();
    assert.equal(closed.closed_reason, 'admin_force_return');
  });

  it('a checkout made without a key keeps the name-only check', async () => {
    const { db, call } = await setup();
    await call('/checkout', { ...ANA, deviceType: DEV });
    assert.equal((await call('/return', { ...ANA, deviceType: DEV })).status, 200);
    assert.equal(device(db).status, 'available');
  });
});

describe('keys stay private and are cleaned up', () => {
  it('the board never carries a key or its hash', async () => {
    const { call } = await setup();
    await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    await call('/checkout', { ...LUIS, deviceType: 'ekg', deviceKey: KEY_B, photoBase64: null }).catch(() => {});
    const board = JSON.stringify((await call('/board')).json);
    assert.equal(board.includes(KEY_A), false);
    assert.equal(board.includes(await hashDeviceKey(KEY_A)), false);
  });

  it('only the SHA-256 is stored', async () => {
    const { db, call } = await setup();
    await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    const row = db.sqlite.prepare('SELECT key_hash FROM equipos_device_keys').get();
    assert.equal(row.key_hash, await hashDeviceKey(KEY_A));
    assert.notEqual(row.key_hash, KEY_A);
  });

  it('purging the queue drops the keys of the cleared spots and the holder', async () => {
    const { db, call } = await setup();
    await call('/checkout', { ...LUIS, deviceType: DEV, deviceKey: KEY_B });
    await call('/waitlist/join', { ...ANA, deviceType: DEV, deviceKey: KEY_A });
    assert.equal(keyRows(db).length, 2);
    assert.equal((await call('/admin/purge-queue', { deviceType: DEV }, { admin: true })).status, 200);
    assert.deepEqual(keyRows(db), []);
  });

  it('only well-formed keys are accepted', () => {
    assert.equal(normalizeDeviceKey(KEY_A), KEY_A);
    for (const bad of ['', 'short', 'x'.repeat(129), `${'a'.repeat(30)}/+=`, null]) {
      assert.equal(normalizeDeviceKey(bad), '', String(bad));
    }
  });
});
