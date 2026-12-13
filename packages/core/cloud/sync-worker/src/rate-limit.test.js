/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
/**
 * Failed-attempt limiting on the real schema (auth_failures in D1) through the real handlers.
 * Counts live in the database, not in one isolate's memory. There is no IP-wide count: many
 * people share one hospital address, so other users' failures never block a user
 * incremented. Each refusal asserts the exact code and that a correct secret is refused too
 * while limited (otherwise the limit only hides the error message).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleAuth } from './auth.js';
import { handleRecover, mintRecoveryForUser } from './auth-recovery.js';
import { handleJoinRoom } from './rooms.js';
import { handleAdmin } from './admin.js';
import { runScheduledPurge } from './cron-purge.mjs';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import {
  RATE_LIMIT_MAX,
  RATE_LIMIT_USER_MAX,
  rateLimitKeys,
} from './rate-limit.mjs';

const env = { WORKER_DATA_KEY: 'cd'.repeat(32) };
const PASSWORD = 'correct-horse-9';

function post(path, body, ip, headers = {}) {
  return new Request(`https://x/api/sync/v1${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip, ...headers },
    body: JSON.stringify(body),
  });
}

async function code(promise) {
  try {
    await promise;
    return 'ok';
  } catch (err) {
    return err.code;
  }
}

const login = (d1, username, password, ip) =>
  handleAuth(post('/auth/login', { username, password }, ip), { DB: d1 }, '/login');

async function registered(d1, username = 'dra.gomez') {
  await handleAuth(post('/auth/register', { username, password: PASSWORD }, '10.0.0.1'), { DB: d1 }, '/register');
  return username;
}

const failures = (d1) => d1.sqlite.prepare('SELECT key FROM auth_failures ORDER BY id').all().map((r) => r.key);

describe('login', () => {
  it(`after ${RATE_LIMIT_MAX} wrong passwords from one IP, even the right password is refused there`, async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) {
      assert.equal(await code(login(d1, user, 'wrong', '1.1.1.1')), 'invalid_credentials', `try ${i + 1}`);
    }
    assert.equal(await code(login(d1, user, PASSWORD, '1.1.1.1')), 'rate_limited');
    assert.equal(await code(login(d1, user, PASSWORD, '2.2.2.2')), 'ok', 'another IP is not blocked by this one');
  });

  it('failures are stored in D1 under the user+IP and any-IP keys only (no IP-wide key, no password stored)', async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    await code(login(d1, user, 'wrong-secret', '1.1.1.1'));
    assert.deepEqual(failures(d1).sort(), ['login|dra.gomez', 'login|dra.gomez|1.1.1.1']);
    assert.equal(JSON.stringify(d1.sqlite.prepare('SELECT * FROM auth_failures').all()).includes('wrong-secret'), false);
  });

  it('a success clears only this user+IP count, not the any-IP count', async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    await code(login(d1, user, 'wrong', '1.1.1.1'));
    await code(login(d1, user, PASSWORD, '1.1.1.1'));
    assert.deepEqual(failures(d1).sort(), ['login|dra.gomez']);
  });

  it('60 failures by other user names on one IP (one hospital address) do not block another user there', async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    for (let i = 0; i < 60; i += 1) {
      assert.equal(await code(login(d1, `nobody-${i}`, 'x', '3.3.3.3')), 'invalid_credentials', `try ${i + 1}`);
    }
    assert.equal(await code(login(d1, user, PASSWORD, '3.3.3.3')), 'ok');
    // The per-user caps still hold on that same address.
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) await code(login(d1, user, 'wrong', '3.3.3.3'));
    assert.equal(await code(login(d1, user, PASSWORD, '3.3.3.3')), 'rate_limited');
  });

  it(`guessing one account from many IPs is stopped after ${RATE_LIMIT_USER_MAX} failures`, async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    for (let i = 0; i < RATE_LIMIT_USER_MAX; i += 1) {
      assert.equal(await code(login(d1, user, 'wrong', `4.4.4.${i}`)), 'invalid_credentials');
    }
    assert.equal(await code(login(d1, user, PASSWORD, '4.4.5.1')), 'rate_limited');
  });

  it('failures older than the 15-minute window do not count', async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    const old = new Date(Date.now() - 16 * 60 * 1000).toISOString();
    for (const { key } of rateLimitKeys('login', '1.1.1.1', user)) {
      for (let i = 0; i < 60; i += 1) d1.sqlite.prepare('INSERT INTO auth_failures (key, at) VALUES (?, ?)').run(key, old);
    }
    assert.equal(await code(login(d1, user, PASSWORD, '1.1.1.1')), 'ok');
  });

  it('the daily purge removes failures older than a day and keeps recent ones', async () => {
    const d1 = sqliteD1();
    d1.sqlite.prepare('INSERT INTO auth_failures (key, at) VALUES (?, ?)').run('login|old', new Date(Date.now() - 2 * 864e5).toISOString());
    d1.sqlite.prepare('INSERT INTO auth_failures (key, at) VALUES (?, ?)').run('login|new', new Date().toISOString());
    const out = await runScheduledPurge({ DB: d1 });
    assert.equal(out.authFailuresDeleted, 1);
    assert.deepEqual(failures(d1), ['login|new']);
  });
});

describe('register and recovery share the limiter', () => {
  it('signing up again over an existing username counts as a failure', async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) {
      const r = await code(handleAuth(post('/auth/register', { username: user, password: PASSWORD }, '5.5.5.5'), { DB: d1 }, '/register'));
      assert.equal(r, 'conflict');
    }
    const r = await code(handleAuth(post('/auth/register', { username: user, password: PASSWORD }, '5.5.5.5'), { DB: d1 }, '/register'));
    assert.equal(r, 'rate_limited');
  });

  it(`after ${RATE_LIMIT_MAX} wrong recovery codes, the right code is refused too`, async () => {
    const d1 = sqliteD1();
    const user = await registered(d1);
    const { id } = d1.sqlite.prepare('SELECT id FROM users WHERE username = ?').get(user);
    const good = await mintRecoveryForUser(d1, id);
    const recover = (recoveryCode) =>
      handleRecover(d1, post('/auth/recover', { username: user, recoveryCode, newPassword: 'nueva-clave-99' }, '6.6.6.6'), '6.6.6.6');
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) {
      assert.equal(await code(recover('AAAA-BBBB-CCCC')), 'invalid_credentials');
    }
    assert.equal(await code(recover(good)), 'rate_limited');
  });
});

describe('room join code', () => {
  it(`after ${RATE_LIMIT_MAX} wrong codes a user is refused, even with the right code`, async () => {
    const d1 = sqliteD1();
    await seedUser(d1, { env, id: 'owner', token: 'tok-owner', roomId: 'ROOM42' });
    await seedUser(d1, { env, id: 'guesser', token: 'tok-guesser' });
    const join = (c) =>
      handleJoinRoom(d1, post('/rooms/join', { code: c }, '7.7.7.7', { Authorization: 'Bearer tok-guesser' }));
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) {
      assert.equal(await code(join(`WRONG${i}`)), 'not_found');
    }
    assert.equal(await code(join('ROOM42')), 'rate_limited');
    assert.equal(d1.sqlite.prepare("SELECT COUNT(*) AS n FROM room_members WHERE user_id = 'guesser'").get().n, 0);
  });

  it('a right code does not count as a failure', async () => {
    const d1 = sqliteD1();
    await seedUser(d1, { env, id: 'owner', token: 'tok-owner', roomId: 'ROOM42' });
    await seedUser(d1, { env, id: 'joiner', token: 'tok-joiner' });
    const res = await handleJoinRoom(d1, post('/rooms/join', { code: 'room42' }, '7.7.7.8', { Authorization: 'Bearer tok-joiner' }));
    assert.equal(res.status, 200);
    assert.deepEqual(failures(d1), []);
  });
});

describe('sync admin key', () => {
  const adminEnv = (d1) => ({ ...env, DB: d1, SYNC_ADMIN_KEY: 'k'.repeat(40) });
  const overview = (d1, key, ip) =>
    handleAdmin(new Request('https://x/api/sync/v1/admin/overview', { headers: { 'X-Sync-Admin-Key': key, 'CF-Connecting-IP': ip } }), adminEnv(d1), '/overview');

  it(`after ${RATE_LIMIT_MAX} wrong keys from one IP, the right key is refused there`, async () => {
    const d1 = sqliteD1();
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) {
      assert.equal(await code(overview(d1, `guess-${i}`, '8.8.8.8')), 'forbidden');
    }
    assert.equal(await code(overview(d1, 'k'.repeat(40), '8.8.8.8')), 'rate_limited');
    assert.equal(await code(overview(d1, 'k'.repeat(40), '9.9.9.9')), 'ok');
  });

  it('the right key records no failure, and the promote route is limited too', async () => {
    const d1 = sqliteD1();
    await code(overview(d1, 'k'.repeat(40), '8.8.8.9'));
    assert.deepEqual(failures(d1), []);
    await seedUser(d1, { env, id: 'target', token: 'tok-target' });
    const promote = (key) =>
      handleAdmin(
        new Request('https://x/api/sync/v1/admin/users/target/promote', {
          method: 'POST',
          headers: { 'X-Sync-Admin-Key': key, 'CF-Connecting-IP': '8.8.8.10', 'Content-Type': 'application/json' },
          body: '{}',
        }),
        adminEnv(d1),
        '/users/target/promote'
      );
    for (let i = 0; i < RATE_LIMIT_MAX; i += 1) assert.equal(await code(promote(`guess-${i}`)), 'forbidden');
    assert.equal(await code(promote('k'.repeat(40))), 'rate_limited');
    assert.equal(d1.sqlite.prepare("SELECT role FROM users WHERE id = 'target'").get().role, 'member');
  });
});
