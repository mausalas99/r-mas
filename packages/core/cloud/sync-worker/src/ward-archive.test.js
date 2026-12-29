import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import { handleApiRoute } from './routes.js';
import { KEEP_MS, purgeWardArchive } from './ward-archive.js';

async function setup() {
  const env = { DB: sqliteD1(), WORKER_DATA_KEY: 'a'.repeat(64), SYNC_ADMIN_KEY: 'adm' };
  await seedUser(env.DB, { env, id: 'ana', token: 'ta', roomId: 'r1' });
  await seedUser(env.DB, { env, id: 'beto', token: 'tb', roomId: 'r2' });
  await seedUser(env.DB, { env, id: 'jefe', token: 'tj', roomId: 'r1', role: 'admin' });
  const call = async (token, method, path, body) => {
    const res = await handleApiRoute(new Request('https://x.test/api/sync/v1' + path, {
      method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: body ? JSON.stringify(body) : undefined,
    }), env);
    return { status: res.status, json: await res.json() };
  };
  return { env, call };
}
const stay = (leftAt = Date.now()) => ({ keyId: 'k1', leftAt, summary: 'S', chart: 'C' });
const path = (id) => '/archive/stay/' + encodeURIComponent(id);

describe('ward archive', () => {
  it('shares a stay with every room, once, and gives its chart alone', async () => {
    const { call } = await setup();
    assert.equal((await call('ta', 'PUT', path('p1:10'), stay())).status, 200);
    assert.equal((await call('ta', 'PUT', path('p1:10'), { ...stay(), summary: 'otra' })).status, 200);
    const list = (await call('tb', 'GET', '/archive?since=0')).json;
    assert.deepEqual(list.rows.map((r) => [r.id, r.seq, r.summary, r.deleted]), [['p1:10', 1, 'S', false]]);
    assert.equal(list.rows[0].chart, undefined);
    assert.equal((await call('tb', 'GET', path('p1:10'))).json.chart, 'C');
    assert.deepEqual((await call('tb', 'GET', '/archive?since=1')).json.rows, []);
  });

  it('needs a session and an approved account', async () => {
    const { env, call } = await setup();
    assert.equal((await call('', 'GET', '/archive')).json.error, 'auth_required');
    env.DB.sqlite.exec("UPDATE users SET approval_status = 'pending' WHERE id = 'ana'");
    assert.equal((await call('ta', 'GET', '/archive')).status, 403);
    assert.equal((await call('ta', 'PUT', path('x:1'), stay())).status, 403);
  });

  it('refuses a stay that is too big, empty or in the future', async () => {
    const { call } = await setup();
    assert.equal((await call('ta', 'PUT', path('a:1'), { ...stay(), chart: 'x'.repeat(1_800_001) })).status, 413);
    assert.equal((await call('ta', 'PUT', path('a:1'), { ...stay(), chart: '' })).status, 400);
    assert.equal((await call('ta', 'PUT', path('a:1'), stay(Date.now() + 5 * 864e5))).status, 400);
  });

  it('only the author undoes a stay; the mark reaches the others and it does not come back', async () => {
    const { env, call } = await setup();
    await call('ta', 'PUT', path('p1:10'), stay());
    await call('ta', 'PUT', path('p2:11'), stay());
    assert.equal((await call('tb', 'DELETE', path('p1:10'))).status, 403);
    assert.equal((await call('ta', 'DELETE', path('p1:10'))).status, 200);
    assert.equal((await call('ta', 'DELETE', path('no:1'))).status, 200);
    await call('ta', 'PUT', path('p1:10'), stay());
    const rows = (await call('tb', 'GET', '/archive?since=2')).json.rows;
    assert.deepEqual(rows.map((r) => [r.id, r.seq, r.summary, r.deleted]), [['p1:10', 3, null, true]]);
    assert.equal((await call('tb', 'GET', path('p1:10'))).status, 404);
    assert.equal(env.DB.sqlite.prepare("SELECT chart FROM ward_archive WHERE id = 'p1:10'").get().chart, null);
  });

  it('gives each member only the keys of their rooms, and the first copy stays', async () => {
    const { call } = await setup();
    const key = (roomId, ct) => ({ keyId: 'k1', roomId, ct, iv: 'iv' });
    assert.equal((await call('ta', 'PUT', '/archive/keys', key('r1', 'uno'))).status, 200);
    assert.equal((await call('ta', 'PUT', '/archive/keys', key('r1', 'dos'))).status, 200);
    assert.equal((await call('ta', 'PUT', '/archive/keys', key('r2', 'x'))).status, 403);
    assert.deepEqual((await call('tj', 'GET', '/archive/keys')).json.keys, [{ keyId: 'k1', roomId: 'r1', ct: 'uno', iv: 'iv' }]);
    assert.deepEqual((await call('tb', 'GET', '/archive/keys')).json.keys, []);
  });

  it('erases only after an admin backup, from 1 April, and only what the backup holds', async () => {
    const { env, call } = await setup();
    const old = Date.now() - KEEP_MS - 10 * 864e5;
    await call('ta', 'PUT', path('viejo:1'), stay(old));
    await call('ta', 'PUT', path('nuevo:2'), stay());
    const far = Date.now() + 366 * 864e5;
    assert.equal(await purgeWardArchive(env.DB, far), 0);

    const before = Date.now() - KEEP_MS;
    assert.equal((await call('ta', 'POST', '/admin/archive-backup', { before, seq: 2 })).status, 403);
    assert.equal((await call('tj', 'POST', '/admin/archive-backup', { before: Date.now(), seq: 2 })).status, 400);
    const ok = await call('tj', 'POST', '/admin/archive-backup', { before, seq: 2 });
    assert.equal(ok.status, 200);
    assert.equal(new Date(ok.json.purgeAt).getUTCMonth(), 3);
    await call('ta', 'PUT', path('tarde:3'), stay(old)); // sent after the backup: it is not in the file
    assert.equal(await purgeWardArchive(env.DB, ok.json.purgeAt - 1), 0);
    assert.equal(await purgeWardArchive(env.DB, far), 1);
    assert.equal(await purgeWardArchive(env.DB, far), 0);
    const left = env.DB.sqlite.prepare('SELECT id FROM ward_archive WHERE deleted = 0 ORDER BY id').all().map((r) => r.id);
    assert.deepEqual(left, ['nuevo:2', 'tarde:3']);
    assert.ok((await call('tb', 'GET', '/archive?since=3')).json.rows.some((r) => r.id === 'viejo:1' && r.deleted));
  });
});
