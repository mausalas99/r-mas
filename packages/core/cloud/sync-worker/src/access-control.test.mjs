/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
/**
 * Who may join a room, act as admin, and keep a session — against the real schema on SQLite
 * (test-sqlite-d1.mjs) through the real handlers. Each refusal asserts the exact error code and
 * that nothing was written. A disabled user is not re-checked per request: removing their
 * sessions IS the lock-out, so that effect is asserted on the database, not on SQL text.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import { handleJoinRoom } from './rooms.js';
import { handleAdmin, timingSafeEqual, assertAdmin } from './admin.js';
import { requireMember } from './sync.js';

const env = { WORKER_DATA_KEY: 'cd'.repeat(32) };
const ROOM = 'room-1';

/** room-1 (join code «room-1») owned by `owner`; `admin` has the admin role; `newcomer` is in no room. */
async function setup() {
  const d1 = sqliteD1();
  await seedUser(d1, { env, id: 'owner', token: 'tok-owner', roomId: ROOM });
  d1.sqlite.prepare("UPDATE room_members SET role = 'owner' WHERE user_id = 'owner'").run();
  await seedUser(d1, { env, id: 'admin', token: 'tok-admin', role: 'admin' });
  await seedUser(d1, { env, id: 'newcomer', token: 'tok-newcomer' });
  return d1;
}

/** @param {Promise<unknown>} promise @param {string} code */
function rejectsWith(promise, code) {
  return assert.rejects(promise, (err) => {
    assert.equal(/** @type {any} */ (err).code, code);
    return true;
  });
}

const isMember = (d1, userId, roomId = ROOM) =>
  !!d1.sqlite.prepare('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, userId);
const sessionCount = (d1, userId) => d1.sqlite.prepare('SELECT count(*) AS n FROM sessions WHERE user_id = ?').get(userId).n;

function joinRequest(token, code) {
  return new Request('https://x/rooms/join', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
}

/** @param {string|null} token @param {string} method @param {string} subpath @param {object} [extra] */
function adminCall(d1, token, method, subpath, { headers = {}, body, envExtra = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  const request = new Request(`https://x/admin${subpath}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return handleAdmin(request, { ...env, ...envExtra, DB: d1 }, subpath);
}

describe('joining a room with its code', () => {
  it('an approved user joins with the right code (any letter case) as a plain member', async () => {
    const d1 = await setup();
    const body = await (await handleJoinRoom(d1, joinRequest('tok-newcomer', 'ROOM-1'))).json();
    assert.equal(body.room.id, ROOM);
    assert.equal(body.room.role, 'member');
    assert.equal(isMember(d1, 'newcomer'), true);
    assert.equal(d1.sqlite.prepare("SELECT role FROM room_members WHERE user_id = 'newcomer'").get().role, 'member');
  });

  it('a user whose access is pending approval cannot join, even with the right code', async () => {
    const d1 = await setup();
    d1.sqlite.prepare("UPDATE users SET approval_status = 'pending' WHERE id = 'newcomer'").run();
    await rejectsWith(handleJoinRoom(d1, joinRequest('tok-newcomer', ROOM)), 'pending_approval');
    assert.equal(isMember(d1, 'newcomer'), false);
  });

  it('a rejected user cannot join either', async () => {
    const d1 = await setup();
    d1.sqlite.prepare("UPDATE users SET approval_status = 'rejected' WHERE id = 'newcomer'").run();
    await rejectsWith(handleJoinRoom(d1, joinRequest('tok-newcomer', ROOM)), 'pending_approval');
    assert.equal(isMember(d1, 'newcomer'), false);
  });

  it('a wrong or empty code joins nothing', async () => {
    const d1 = await setup();
    await rejectsWith(handleJoinRoom(d1, joinRequest('tok-newcomer', 'ROOM-2')), 'not_found');
    await rejectsWith(handleJoinRoom(d1, joinRequest('tok-newcomer', '')), 'invalid_request');
    assert.equal(d1.sqlite.prepare("SELECT count(*) AS n FROM room_members WHERE user_id = 'newcomer'").get().n, 0);
  });

  it('a signed-out request joins nothing', async () => {
    const d1 = await setup();
    await rejectsWith(handleJoinRoom(d1, joinRequest('not-a-token', ROOM)), 'auth_required');
  });

  it('after an admin rotates the code, the old code no longer opens the room', async () => {
    const d1 = await setup();
    const rotated = await (await adminCall(d1, 'tok-admin', 'POST', `/rooms/${ROOM}/rotate-code`)).json();
    const newCode = d1.sqlite.prepare('SELECT code FROM rooms WHERE id = ?').get(ROOM).code;
    assert.notEqual(newCode.toUpperCase(), 'ROOM-1', JSON.stringify(rotated));
    await rejectsWith(handleJoinRoom(d1, joinRequest('tok-newcomer', ROOM)), 'not_found');
    assert.equal(isMember(d1, 'newcomer'), false);
    await handleJoinRoom(d1, joinRequest('tok-newcomer', newCode));
    assert.equal(isMember(d1, 'newcomer'), true);
  });

  it('only an admin may rotate the code', async () => {
    const d1 = await setup();
    await rejectsWith(adminCall(d1, 'tok-owner', 'POST', `/rooms/${ROOM}/rotate-code`), 'forbidden');
    assert.equal(d1.sqlite.prepare('SELECT code FROM rooms WHERE id = ?').get(ROOM).code, ROOM);
  });
});

describe('disabling and deleting a user', () => {
  it('disable: the user is marked disabled, every session is gone, and the old token no longer works', async () => {
    const d1 = await setup();
    await seedUser(d1, { env, id: 'leaver', token: 'tok-leaver', roomId: ROOM });
    d1.sqlite.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ('second-device', 'leaver', '2026-01-01', '2999-01-01')").run();
    assert.equal(sessionCount(d1, 'leaver'), 2);

    assert.equal((await adminCall(d1, 'tok-admin', 'POST', '/users/leaver/disable')).status, 200);

    assert.equal(d1.sqlite.prepare("SELECT disabled FROM users WHERE id = 'leaver'").get().disabled, 1);
    assert.equal(sessionCount(d1, 'leaver'), 0);
    const roomRequest = new Request(`https://x/rooms/${ROOM}/pull`, { headers: { Authorization: 'Bearer tok-leaver' } });
    await rejectsWith(requireMember(d1, roomRequest, ROOM), 'auth_required');
    assert.equal(sessionCount(d1, 'owner'), 1, 'other users keep their sessions');
  });

  it('disable: a non-admin is refused and the target keeps working', async () => {
    const d1 = await setup();
    await seedUser(d1, { env, id: 'leaver', token: 'tok-leaver', roomId: ROOM });
    await rejectsWith(adminCall(d1, 'tok-owner', 'POST', '/users/leaver/disable'), 'forbidden');
    await rejectsWith(adminCall(d1, null, 'POST', '/users/leaver/disable'), 'forbidden');
    assert.equal(d1.sqlite.prepare("SELECT disabled FROM users WHERE id = 'leaver'").get().disabled, 0);
    assert.equal(sessionCount(d1, 'leaver'), 1);
  });

  it('delete: sessions, memberships and the user are gone; an owned room passes to another member', async () => {
    const d1 = await setup();
    await seedUser(d1, { env, id: 'heir', token: 'tok-heir', roomId: ROOM });
    assert.equal((await adminCall(d1, 'tok-admin', 'DELETE', '/users/owner')).status, 200);
    assert.equal(d1.sqlite.prepare("SELECT count(*) AS n FROM users WHERE id = 'owner'").get().n, 0);
    assert.equal(sessionCount(d1, 'owner'), 0);
    assert.equal(isMember(d1, 'owner'), false);
    assert.equal(d1.sqlite.prepare('SELECT owner_user_id FROM rooms WHERE id = ?').get(ROOM).owner_user_id, 'heir');
    assert.equal(sessionCount(d1, 'heir'), 1, 'the heir keeps working');
  });
});

describe('admin key and admin role', () => {
  it('timingSafeEqual: equal only when every character matches', () => {
    assert.equal(timingSafeEqual('abc', 'abc'), true);
    assert.equal(timingSafeEqual('xbc', 'abc'), false, 'first character differs');
    assert.equal(timingSafeEqual('axc', 'abc'), false, 'middle character differs');
    assert.equal(timingSafeEqual('abx', 'abc'), false, 'last character differs');
    assert.equal(timingSafeEqual('ab', 'abc'), false);
    assert.equal(timingSafeEqual('', ''), true);
    assert.equal(timingSafeEqual(undefined, 'abc'), false);
  });

  function check(headerKey, configuredKey, role) {
    const request = new Request('https://x/admin', { headers: headerKey == null ? {} : { 'X-Sync-Admin-Key': headerKey } });
    return () => assertAdmin(request, { SYNC_ADMIN_KEY: configuredKey }, role ? { role } : null);
  }

  it('the configured admin key is accepted; any other key is refused', () => {
    const key = 'k'.repeat(31) + 'Z';
    assert.doesNotThrow(check(key, key));
    for (const wrong of ['X' + key.slice(1), key.slice(0, -1) + 'Y', key.slice(0, -1), key + 'Z', '']) {
      assert.throws(check(wrong, key), (e) => e.code === 'forbidden', `key ${JSON.stringify(wrong)}`);
    }
  });

  it('with no admin key configured, an empty header is not a match', () => {
    assert.throws(check('', undefined), (e) => e.code === 'forbidden');
    assert.throws(check('', ''), (e) => e.code === 'forbidden');
  });

  it('admin and program_admin roles pass; member, owner-of-a-room and no user do not', () => {
    assert.doesNotThrow(check(null, 'secret', 'admin'));
    assert.doesNotThrow(check(null, 'secret', 'program_admin'));
    assert.throws(check(null, 'secret', 'member'), (e) => e.code === 'forbidden');
    assert.throws(check(null, 'secret', 'owner'), (e) => e.code === 'forbidden');
    assert.throws(check(null, 'secret', null), (e) => e.code === 'forbidden');
  });

  it('end to end: the admin key header opens an admin route without an admin account', async () => {
    const d1 = await setup();
    const key = 'admin-key-0123456789';
    const ok = await adminCall(d1, null, 'GET', '/overview', { headers: { 'X-Sync-Admin-Key': key }, envExtra: { SYNC_ADMIN_KEY: key } });
    assert.equal(ok.status, 200);
    await rejectsWith(
      adminCall(d1, null, 'GET', '/overview', { headers: { 'X-Sync-Admin-Key': 'X' + key.slice(1) }, envExtra: { SYNC_ADMIN_KEY: key } }),
      'forbidden'
    );
  });
});
