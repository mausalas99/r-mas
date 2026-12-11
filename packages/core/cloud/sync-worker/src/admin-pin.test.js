/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
// Admin PIN on the server (docs/core/33-server-admin-pin.md, Contract). Synthetic data only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleApiRoute } from './routes.js';
import { runScheduledPurge } from './cron-purge.mjs';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import { hashPassword } from './password.js';

const KEY = 'ab'.repeat(32);
const PIN = '482915';

async function setup() {
  const d1 = sqliteD1();
  const env = { DB: d1, WORKER_DATA_KEY: KEY };
  await seedUser(d1, { env, id: 'adm', token: 'tok-adm', role: 'admin' });
  await seedUser(d1, { env, id: 'mem', token: 'tok-mem' });
  return { d1, env };
}

async function call(ctx, method, path, { token, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const req = new Request(`https://x/api/sync/v1${path}`, {
    method,
    headers: h,
    body: body == null ? undefined : JSON.stringify(body),
  });
  const res = await handleApiRoute(req, ctx.env, {});
  return { status: res.status, json: await res.json(), headers: res.headers };
}

const setFirst = (ctx, pin = PIN, token = 'tok-adm') => call(ctx, 'POST', '/admin-pin/set-first', { token, body: { pin } });
const verify = (ctx, pin, token = 'tok-mem') => call(ctx, 'POST', '/admin-pin/verify', { token, body: { pin } });
const events = (ctx) => ctx.d1.sqlite.prepare('SELECT * FROM admin_pin_events ORDER BY id').all();

describe('admin PIN: status and first set', () => {
  it('status answers set:false before, set:true with version 1 after', async () => {
    const ctx = await setup();
    assert.deepEqual((await call(ctx, 'GET', '/admin-pin/status', { token: 'tok-mem' })).json, { set: false, version: null, updatedAt: null });
    assert.equal((await setFirst(ctx)).status, 200);
    const st = (await call(ctx, 'GET', '/admin-pin/status', { token: 'tok-mem' })).json;
    assert.equal(st.set, true);
    assert.equal(st.version, 1);
  });

  it('no session → 403 auth_required', async () => {
    const ctx = await setup();
    const r = await call(ctx, 'GET', '/admin-pin/status');
    assert.equal(r.status, 403);
    assert.equal(r.json.error, 'auth_required');
  });

  it('a member cannot set the first PIN (403); an admin can (200)', async () => {
    const ctx = await setup();
    const m = await setFirst(ctx, PIN, 'tok-mem');
    assert.equal(m.status, 403);
    assert.equal(m.json.error, 'forbidden');
    const a = await setFirst(ctx);
    assert.deepEqual(a.json, { ok: true, version: 1 });
  });

  it('two set-first calls at once: one 200, one 409', async () => {
    const ctx = await setup();
    const [a, b] = await Promise.all([setFirst(ctx, '111111'), setFirst(ctx, '222222')]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  });

  it('a PIN under 6 characters (after trim) → 400', async () => {
    const ctx = await setup();
    const r = await setFirst(ctx, '  12345  ');
    assert.equal(r.status, 400);
    assert.equal(r.json.error, 'invalid_request');
  });
});

describe('admin PIN: verify and change', () => {
  it('verify with no PIN row → 409', async () => {
    const ctx = await setup();
    const r = await verify(ctx, PIN);
    assert.equal(r.status, 409);
  });

  it('right PIN (with spaces) → ok:true; wrong → ok:false', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    assert.deepEqual((await verify(ctx, ` ${PIN} `)).json, { ok: true });
    assert.deepEqual((await verify(ctx, '000000')).json, { ok: false });
  });

  it('change needs the current PIN; the old PIN then fails', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    const bad = await call(ctx, 'POST', '/admin-pin/change', { token: 'tok-mem', body: { current: '000000', next: '765432' } });
    assert.equal(bad.status, 403);
    const good = await call(ctx, 'POST', '/admin-pin/change', { token: 'tok-mem', body: { current: PIN, next: '765432' } });
    assert.deepEqual(good.json, { ok: true, version: 2 });
    assert.deepEqual((await verify(ctx, PIN)).json, { ok: false });
    assert.deepEqual((await verify(ctx, '765432')).json, { ok: true });
  });

  it('two changes at once from version 1: one 200, one 409', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    const body = (next) => ({ token: 'tok-mem', body: { current: PIN, next } });
    const [a, b] = await Promise.all([
      call(ctx, 'POST', '/admin-pin/change', body('700001')),
      call(ctx, 'POST', '/admin-pin/change', body('700002')),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  });

  it('a disabled user and a not-approved user get 403 on verify and change', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    ctx.d1.sqlite.prepare("UPDATE users SET disabled = 1 WHERE id = 'mem'").run();
    assert.equal((await verify(ctx, PIN)).status, 403);
    assert.equal((await call(ctx, 'POST', '/admin-pin/change', { token: 'tok-mem', body: { current: PIN, next: '765432' } })).status, 403);
    ctx.d1.sqlite.prepare("UPDATE users SET disabled = 0, approval_status = 'pending' WHERE id = 'mem'").run();
    const p = await verify(ctx, PIN);
    assert.equal(p.status, 403);
    assert.equal(p.json.error, 'pending_approval');
  });
});

describe('admin PIN: lockout', () => {
  it('the 6th wrong try in 15 min → 429 with Retry-After; the right PIN is refused too', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    for (let i = 0; i < 5; i += 1) assert.equal((await verify(ctx, '000000')).status, 200);
    const locked = await verify(ctx, PIN);
    assert.equal(locked.status, 429);
    assert.equal(locked.json.error, 'rate_limited');
    assert.ok(Number(locked.headers.get('Retry-After')) > 0);
  });

  it('the lock lives in D1: a new module instance still answers 429', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    for (let i = 0; i < 5; i += 1) await verify(ctx, '000000');
    const fresh = await import(`./routes.js?fresh=${Date.now()}`);
    const req = new Request('https://x/api/sync/v1/admin-pin/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-mem', 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: PIN }),
    });
    assert.equal((await fresh.handleApiRoute(req, ctx.env, {})).status, 429);
  });

  it('6 parallel wrong tries: at most 5 get a non-429 answer', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    const res = await Promise.all(Array.from({ length: 6 }, () => verify(ctx, '000000')));
    assert.ok(res.filter((r) => r.status !== 429).length <= 5);
  });

  it("a member's 25 wrong tries do not lock out an admin", async () => {
    const ctx = await setup();
    await setFirst(ctx);
    for (let i = 0; i < 25; i += 1) await verify(ctx, '000000', 'tok-mem');
    assert.deepEqual((await verify(ctx, PIN, 'tok-adm')).json, { ok: true });
  });

  it('a good PIN resets the count', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    for (let i = 0; i < 4; i += 1) await verify(ctx, '000000');
    assert.deepEqual((await verify(ctx, PIN)).json, { ok: true });
    for (let i = 0; i < 4; i += 1) assert.equal((await verify(ctx, '000000')).status, 200);
  });

  it('wrong current PINs on change count toward the same lock', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    for (let i = 0; i < 5; i += 1) await call(ctx, 'POST', '/admin-pin/change', { token: 'tok-mem', body: { current: '000000', next: '765432' } });
    assert.equal((await verify(ctx, PIN)).status, 429);
  });
});

describe('admin PIN: service-config PUT', () => {
  const putConfig = (ctx, headers) =>
    call(ctx, 'PUT', '/admin/service-config', { token: 'tok-adm', headers, body: { config: { wards: [] } } });

  it('no PIN row: unchanged (no X-Admin-Pin needed)', async () => {
    const ctx = await setup();
    const r = await putConfig(ctx, {});
    assert.notEqual(r.status, 403);
  });

  it('with a PIN row: 403 without the header, 403 with a wrong one, passes with the right one', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    const none = await putConfig(ctx, {});
    assert.equal(none.status, 403);
    assert.equal((await putConfig(ctx, { 'X-Admin-Pin': '000000' })).status, 403);
    const ok = await putConfig(ctx, { 'X-Admin-Pin': PIN });
    assert.notEqual(ok.status, 403);
  });

  it('GET service-config needs no PIN', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    assert.equal((await call(ctx, 'GET', '/admin/service-config', { token: 'tok-adm' })).status, 200);
  });
});

describe('admin PIN: events', () => {
  it('event rows never hold the PIN, salt or hash', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    await verify(ctx, PIN);
    await verify(ctx, '000000');
    await call(ctx, 'POST', '/admin-pin/change', { token: 'tok-mem', body: { current: PIN, next: '765432' } });
    const row = ctx.d1.sqlite.prepare('SELECT salt, hash FROM admin_pin WHERE id = 1').get();
    const text = JSON.stringify(events(ctx));
    for (const secret of [PIN, '000000', '765432', row.salt, row.hash]) assert.ok(!text.includes(secret), secret);
    assert.ok(events(ctx).length >= 4);
  });

  it('the daily purge deletes events older than 30 days and keeps newer ones', async () => {
    const ctx = await setup();
    const ins = ctx.d1.sqlite.prepare("INSERT INTO admin_pin_events (at, user_id, action, ok) VALUES (?, 'mem', 'verify', 0)");
    ins.run(new Date(Date.now() - 31 * 864e5).toISOString());
    ins.run(new Date(Date.now() - 29 * 864e5).toISOString());
    const out = await runScheduledPurge(ctx.env);
    assert.equal(out.adminPinEventsDeleted, 1);
    assert.equal(events(ctx).length, 1);
  });
});

describe('admin PIN: review fixes', () => {
  it('set-first: only a key conflict is 409; any other D1 error is not hidden', async () => {
    const ctx = await setup();
    const real = ctx.env.DB;
    const broken = {
      ...real,
      prepare(sql) {
        if (/INSERT INTO admin_pin \(/.test(sql)) throw new Error('D1_ERROR: disk I/O');
        return real.prepare(sql);
      },
    };
    await assert.rejects(
      handleApiRoute(new Request('https://x/api/sync/v1/admin-pin/set-first', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-adm', 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: PIN }),
      }), { ...ctx.env, DB: broken }, {}),
      /disk I\/O/
    );
    await setFirst(ctx);
    const dup = await setFirst(ctx);
    assert.equal(dup.status, 409);
  });

  it('wrong X-Admin-Pin on service-config and wrong /verify share one counter', async () => {
    const ctx = await setup();
    await setFirst(ctx);
    for (let i = 0; i < 3; i += 1) await verify(ctx, '000000', 'tok-adm');
    for (let i = 0; i < 2; i += 1) {
      await call(ctx, 'PUT', '/admin/service-config', { token: 'tok-adm', headers: { 'X-Admin-Pin': '000000' }, body: { config: { wards: [] } } });
    }
    assert.equal((await verify(ctx, PIN, 'tok-adm')).status, 429);
    const put = await call(ctx, 'PUT', '/admin/service-config', { token: 'tok-adm', headers: { 'X-Admin-Pin': PIN }, body: { config: { wards: [] } } });
    assert.equal(put.status, 429);
  });

  it('verify uses the stored iteration count, not the default', async () => {
    const ctx = await setup();
    const { salt, hash, iterations } = await hashPassword(PIN, 1234);
    ctx.d1.sqlite
      .prepare("INSERT INTO admin_pin (id, salt, hash, iterations, version, set_by, updated_at) VALUES (1, ?, ?, ?, 1, 'adm', '2026-12-11T00:00:00.000Z')")
      .run(salt, hash, iterations);
    assert.deepEqual((await verify(ctx, PIN)).json, { ok: true });
  });

  it('a set_first event or blocked rows do not reset the lock', async () => {
    const ctx = await setup();
    await setFirst(ctx, PIN, 'tok-adm');
    for (let i = 0; i < 5; i += 1) await verify(ctx, '000000', 'tok-adm');
    ctx.d1.sqlite
      .prepare("INSERT INTO admin_pin_events (at, user_id, action, ok) VALUES (?, 'adm', 'set_first', 1)")
      .run(new Date().toISOString());
    assert.equal((await verify(ctx, PIN, 'tok-adm')).status, 429);
    assert.equal((await verify(ctx, PIN, 'tok-adm')).status, 429, 'a blocked (ok=2) row does not reset it either');
  });
});
