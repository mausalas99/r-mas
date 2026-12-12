/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
/**
 * Room key (wrapped DEK) access, against the real schema on SQLite (test-sqlite-d1.mjs), not a
 * SQL-string fake: membership is a real query, so a wrong WHERE clause is caught here.
 * Each refusal asserts the exact error code AND that the stored key did not change.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRoomDek } from './room-dek.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const ROOM = 'room-1';
const env = { WORKER_DATA_KEY: 'cd'.repeat(32) };
const WRAP = { ct: 'CT', iv: 'IV', salt: 'SALT' };
const RESCUE = { ct: 'ACT', iv: 'AIV', ephemeralPubKey: 'PUB', keyId: 'admin-1' };

/**
 * room-1: `owner` (role owner) and `member`; `stranger` belongs to no room;
 * `outsider` belongs to room-2 only.
 */
async function setup() {
  const d1 = sqliteD1();
  await seedUser(d1, { env, id: 'owner', token: 'tok-owner', roomId: ROOM });
  d1.sqlite.prepare("UPDATE room_members SET role = 'owner' WHERE user_id = 'owner'").run();
  await seedUser(d1, { env, id: 'member', token: 'tok-member', roomId: ROOM });
  await seedUser(d1, { env, id: 'stranger', token: 'tok-stranger' });
  await seedUser(d1, { env, id: 'outsider', token: 'tok-outsider', roomId: 'room-2' });
  return d1;
}

/** @param {any} d1 @param {string|null} token @param {string} subpath @param {string} [method] @param {object} [body] */
function call(d1, token, subpath, method = 'GET', body) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const request = new Request(`https://x/rooms/${ROOM}/dek${subpath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleRoomDek(request, { DB: d1 }, ROOM, subpath);
}

/** @param {Promise<unknown>} promise @param {string} code */
function rejectsWith(promise, code) {
  return assert.rejects(promise, (err) => {
    assert.equal(/** @type {any} */ (err).code, code);
    return true;
  });
}

/** The key columns of room-1 as stored. */
function stored(d1) {
  return {
    ...d1.sqlite
      .prepare(
        `SELECT wrapped_dek_ct, wrapped_dek_iv, wrapped_dek_salt,
                admin_wrapped_dek_ct, admin_wrapped_dek_iv, admin_wrapped_ephemeral_pubkey, admin_key_id
         FROM rooms WHERE id = ?`
      )
      .get(ROOM),
  };
}

function setStoredWrap(d1, ct) {
  d1.sqlite.prepare('UPDATE rooms SET wrapped_dek_ct = ?, wrapped_dek_iv = ?, wrapped_dek_salt = ? WHERE id = ?').run(ct, ct + '-iv', ct + '-salt', ROOM);
}

/** A D1 where another writer lands between the handler's read and its UPDATE (two devices racing). */
function racingD1(d1, updatePrefix, racer) {
  return {
    ...d1,
    prepare(sql) {
      if (String(sql).trim().startsWith(updatePrefix)) racer();
      return d1.prepare(sql);
    },
  };
}

describe('GET /dek: only members of the room read its wrapped key', () => {
  it('a signed-out request is refused', async () => {
    const d1 = await setup();
    await rejectsWith(call(d1, null, ''), 'auth_required');
    await rejectsWith(call(d1, 'not-a-token', ''), 'auth_required');
  });

  it('a signed-in user who belongs to no room is refused', async () => {
    const d1 = await setup();
    setStoredWrap(d1, 'SECRET');
    await rejectsWith(call(d1, 'tok-stranger', ''), 'not_member');
  });

  it('a member of another room is refused', async () => {
    const d1 = await setup();
    setStoredWrap(d1, 'SECRET');
    await rejectsWith(call(d1, 'tok-outsider', ''), 'not_member');
  });

  it('a member gets null before any key is set, then exactly the stored wrap', async () => {
    const d1 = await setup();
    assert.deepEqual(await (await call(d1, 'tok-member', '')).json(), { dek: null });
    setStoredWrap(d1, 'SECRET');
    assert.deepEqual(await (await call(d1, 'tok-member', '')).json(), {
      dek: { ct: 'SECRET', iv: 'SECRET-iv', salt: 'SECRET-salt' },
    });
  });
});

describe('PUT /dek: the first key is planted once, by the owner only', () => {
  it('the owner plants it', async () => {
    const d1 = await setup();
    assert.deepEqual(await (await call(d1, 'tok-owner', '', 'PUT', WRAP)).json(), { ok: true });
    assert.equal(stored(d1).wrapped_dek_ct, 'CT');
    assert.equal(stored(d1).wrapped_dek_salt, 'SALT');
  });

  it('a plain member is refused and nothing is stored', async () => {
    const d1 = await setup();
    await rejectsWith(call(d1, 'tok-member', '', 'PUT', WRAP), 'forbidden');
    assert.equal(stored(d1).wrapped_dek_ct, null);
  });

  it('a stranger and a member of another room are refused', async () => {
    const d1 = await setup();
    await rejectsWith(call(d1, 'tok-stranger', '', 'PUT', WRAP), 'not_member');
    await rejectsWith(call(d1, 'tok-outsider', '', 'PUT', WRAP), 'not_member');
    assert.equal(stored(d1).wrapped_dek_ct, null);
  });

  it('a second PUT is a conflict and keeps the first key', async () => {
    const d1 = await setup();
    await call(d1, 'tok-owner', '', 'PUT', WRAP);
    await rejectsWith(call(d1, 'tok-owner', '', 'PUT', { ct: 'CT2', iv: 'IV2', salt: 'SALT2' }), 'conflict');
    assert.equal(stored(d1).wrapped_dek_ct, 'CT');
  });

  it('two owner devices racing: the second write is a conflict and does not replace the first', async () => {
    const d1 = await setup();
    const racy = racingD1(d1, 'UPDATE rooms SET wrapped_dek_ct', () => setStoredWrap(d1, 'OTHER-DEVICE'));
    await rejectsWith(call(racy, 'tok-owner', '', 'PUT', WRAP), 'conflict');
    assert.equal(stored(d1).wrapped_dek_ct, 'OTHER-DEVICE');
  });

  it('an incomplete wrap is refused and nothing is stored', async () => {
    const d1 = await setup();
    await rejectsWith(call(d1, 'tok-owner', '', 'PUT', { ct: 'CT', iv: 'IV' }), 'invalid_request');
    assert.equal(stored(d1).wrapped_dek_ct, null);
  });
});

describe('PUT /dek/rotate: re-wrap after the room code rotates (owner or app admin only)', () => {
  it('the owner replaces the wrap', async () => {
    const d1 = await setup();
    setStoredWrap(d1, 'OLD');
    const res = await call(d1, 'tok-owner', '/rotate', 'PUT', { ct: 'NEW', iv: 'NEW-iv', salt: 'NEW-salt' });
    assert.equal(res.status, 200);
    assert.equal(stored(d1).wrapped_dek_ct, 'NEW');
  });

  it('a signed-out user, a stranger and a member of another room are refused; the key stays', async () => {
    const d1 = await setup();
    setStoredWrap(d1, 'OLD');
    await rejectsWith(call(d1, null, '/rotate', 'PUT', WRAP), 'auth_required');
    await rejectsWith(call(d1, 'tok-stranger', '/rotate', 'PUT', WRAP), 'not_member');
    await rejectsWith(call(d1, 'tok-outsider', '/rotate', 'PUT', WRAP), 'not_member');
    assert.equal(stored(d1).wrapped_dek_ct, 'OLD');
  });

  it('a plain member is refused and the key stays: a member cannot swap the room key for one they chose', async () => {
    const d1 = await setup();
    setStoredWrap(d1, 'OLD');
    await rejectsWith(call(d1, 'tok-member', '/rotate', 'PUT', WRAP), 'forbidden');
    assert.deepEqual(
      [stored(d1).wrapped_dek_ct, stored(d1).wrapped_dek_iv, stored(d1).wrapped_dek_salt],
      ['OLD', 'OLD-iv', 'OLD-salt']
    );
  });

  it('an app admin who is a member (not the owner) re-locks after rotating the code', async () => {
    for (const role of ['admin', 'program_admin']) {
      const d1 = await setup();
      await seedUser(d1, { env, id: 'appadmin', role, token: 'tok-appadmin', roomId: ROOM });
      setStoredWrap(d1, 'OLD');
      const res = await call(d1, 'tok-appadmin', '/rotate', 'PUT', { ct: 'NEW', iv: 'NEW-iv', salt: 'NEW-salt' });
      assert.equal(res.status, 200, role);
      assert.equal(stored(d1).wrapped_dek_ct, 'NEW', role);
    }
  });

  it('an app admin outside the room is still refused here (membership comes first)', async () => {
    const d1 = await setup();
    await seedUser(d1, { env, id: 'appadmin', role: 'admin', token: 'tok-appadmin' });
    setStoredWrap(d1, 'OLD');
    await rejectsWith(call(d1, 'tok-appadmin', '/rotate', 'PUT', WRAP), 'not_member');
    assert.equal(stored(d1).wrapped_dek_ct, 'OLD');
  });
});

describe('/dek/admin: the admin rescue copy, created once by a member', () => {
  it('a member creates it once; a second PUT is a conflict and keeps the first', async () => {
    const d1 = await setup();
    assert.deepEqual(await (await call(d1, 'tok-member', '/admin')).json(), { dek: null });
    assert.equal((await call(d1, 'tok-member', '/admin', 'PUT', RESCUE)).status, 200);
    await rejectsWith(call(d1, 'tok-owner', '/admin', 'PUT', { ...RESCUE, ct: 'ACT2' }), 'conflict');
    assert.deepEqual(await (await call(d1, 'tok-owner', '/admin')).json(), {
      dek: { ct: 'ACT', iv: 'AIV', ephemeralPubKey: 'PUB', keyId: 'admin-1' },
    });
  });

  it('a stranger and a member of another room can neither read nor create it', async () => {
    const d1 = await setup();
    d1.sqlite.prepare("UPDATE rooms SET admin_wrapped_dek_ct = 'SECRET' WHERE id = ?").run(ROOM);
    await rejectsWith(call(d1, 'tok-stranger', '/admin'), 'not_member');
    await rejectsWith(call(d1, 'tok-outsider', '/admin'), 'not_member');
    await rejectsWith(call(d1, 'tok-outsider', '/admin', 'PUT', RESCUE), 'not_member');
    assert.equal(stored(d1).admin_wrapped_dek_ct, 'SECRET');
  });

  it('two members racing: the second write is a conflict and does not replace the first', async () => {
    const d1 = await setup();
    const racy = racingD1(d1, 'UPDATE rooms SET admin_wrapped_dek_ct', () =>
      d1.sqlite.prepare("UPDATE rooms SET admin_wrapped_dek_ct = 'OTHER-DEVICE' WHERE id = ?").run(ROOM)
    );
    await rejectsWith(call(racy, 'tok-member', '/admin', 'PUT', RESCUE), 'conflict');
    assert.equal(stored(d1).admin_wrapped_dek_ct, 'OTHER-DEVICE');
  });

  it('an incomplete rescue copy is refused', async () => {
    const d1 = await setup();
    await rejectsWith(call(d1, 'tok-member', '/admin', 'PUT', { ct: 'ACT', iv: 'AIV' }), 'invalid_request');
    assert.equal(stored(d1).admin_wrapped_dek_ct, null);
  });
});

describe('routing', () => {
  it('an unknown method or subpath is not_found', async () => {
    const d1 = await setup();
    await rejectsWith(call(d1, 'tok-owner', '', 'DELETE'), 'not_found');
    await rejectsWith(call(d1, 'tok-owner', '/rotate', 'GET'), 'not_found');
    await rejectsWith(call(d1, 'tok-owner', '/other'), 'not_found');
  });
});
