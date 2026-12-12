/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
/**
 * ensure-turn finds a ward's month room by name. Before this rule any account could name
 * any ward and become a member of its room. Each case runs the real route on the real
 * schema (SQLite) and checks both the answer and that no membership or room was written.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, seedUser, approveSala } from './test-sqlite-d1.mjs';
import { handleApiRoute } from './routes.js';
import { defaultTurnKey } from './turn-key.js';

const BASE = 'https://x.test/api/sync/v1';
const TURN = defaultTurnKey(new Date());

async function setup() {
  const e = { DB: sqliteD1(), WORKER_DATA_KEY: 'a'.repeat(64), SYNC_ADMIN_KEY: 'adm' };
  await seedUser(e.DB, { env: e, id: 'owner', token: 'to' });
  await seedUser(e.DB, { env: e, id: 'eve', token: 'te' });
  e.DB.sqlite
    .prepare(`INSERT INTO rooms (id, code, name, sala, turn_key, owner_user_id, revision, created_at, updated_at)
              VALUES ('uci', 'UCI1', 'UCI', 'UCI', ?, 'owner', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`)
    .run(TURN);
  e.DB.sqlite.prepare("INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ('uci', 'owner', 'owner', '2026-01-01')").run();
  return e;
}

async function ensureTurn(e, token, body) {
  const res = await handleApiRoute(
    new Request(`${BASE}/rooms/ensure-turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
    e
  );
  return { status: res.status, json: await res.json() };
}

const memberships = (e, user) =>
  e.DB.sqlite.prepare('SELECT room_id FROM room_members WHERE user_id = ? ORDER BY room_id').all(user).map((r) => r.room_id);
const roomCount = (e) => e.DB.sqlite.prepare('SELECT count(*) AS n FROM rooms').get().n;

describe('ensure-turn only for wards the user is approved for', () => {
  it('an approved account with no request for the ward cannot join its room', async () => {
    const e = await setup();
    for (const body of [{ sala: 'UCI' }, { sala: 'UCI', createIfMissing: false, setActive: false }]) {
      const r = await ensureTurn(e, 'te', body);
      assert.deepEqual([r.status, r.json.error], [403, 'sala_not_approved'], JSON.stringify(body));
      assert.equal(JSON.stringify(r.json).includes('UCI1'), false, 'the room code is not given out');
    }
    assert.deepEqual(memberships(e, 'eve'), []);
  });

  it('it cannot create a ward room either', async () => {
    const e = await setup();
    const r = await ensureTurn(e, 'te', { sala: 'Sala 2' });
    assert.deepEqual([r.status, r.json.error], [403, 'sala_not_approved']);
    assert.equal(roomCount(e), 1);
  });

  it('an approved request lets the user join that ward and no other', async () => {
    const e = await setup();
    approveSala(e.DB, 'eve', 'UCI');
    const ok = await ensureTurn(e, 'te', { sala: 'UCI' });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.deepEqual([ok.json.room.id, ok.json.room.role], ['uci', 'member']);
    const other = await ensureTurn(e, 'te', { sala: 'Sala 2' });
    assert.equal(other.json.error, 'sala_not_approved');
  });

  it('the assigned ward wins over the one asked for', async () => {
    const e = await setup();
    approveSala(e.DB, 'eve', 'Sala 2', { assigned: 'UCI' });
    assert.equal((await ensureTurn(e, 'te', { sala: 'Sala 2' })).json.error, 'sala_not_approved');
    assert.equal((await ensureTurn(e, 'te', { sala: 'UCI' })).status, 200);
  });

  it('a pending or rejected request does not count', async () => {
    for (const status of ['pending', 'rejected']) {
      const e = await setup();
      approveSala(e.DB, 'eve', 'UCI', { status });
      assert.equal((await ensureTurn(e, 'te', { sala: 'UCI' })).json.error, 'sala_not_approved', status);
      assert.deepEqual(memberships(e, 'eve'), []);
    }
  });

  it('a member of a past month room of the ward moves to this month (rollover)', async () => {
    const e = await setup();
    e.DB.sqlite
      .prepare(`INSERT INTO rooms (id, code, name, sala, turn_key, owner_user_id, created_at, updated_at)
                VALUES ('uci-old', 'OLD1', 'UCI', 'UCI', '2020-01', 'owner', '2020-01-01', '2020-01-01')`)
      .run();
    e.DB.sqlite.prepare("INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES ('uci-old', 'eve', 'member', '2020-01-01')").run();
    const r = await ensureTurn(e, 'te', { sala: 'UCI' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.room.id, 'uci');
  });

  it('membership in another ward does not open this one', async () => {
    const e = await setup();
    approveSala(e.DB, 'eve', 'Sala 2');
    assert.equal((await ensureTurn(e, 'te', { sala: 'Sala 2' })).status, 200);
    assert.equal((await ensureTurn(e, 'te', { sala: 'UCI' })).json.error, 'sala_not_approved');
    assert.equal(memberships(e, 'eve').includes('uci'), false);
  });

  for (const role of ['admin', 'program_admin']) {
    it(`${role} may join any ward`, async () => {
      const e = await setup();
      await seedUser(e.DB, { env: e, id: 'boss', token: 'tb', role });
      const r = await ensureTurn(e, 'tb', { sala: 'UCI', createIfMissing: false, setActive: false });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.room.id, 'uci');
    });
  }
});
