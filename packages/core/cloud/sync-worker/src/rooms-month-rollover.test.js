// Day-1 (month rollover) behaviour of turn rooms: ensure-turn race, per-month room
// quota and which room counts as the user's active one.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, seedUser, approveSala } from './test-sqlite-d1.mjs';
import { handleApiRoute } from './routes.js';
import { countOwnedRooms, pickActiveRoom } from './rooms.js';
import { defaultTurnKey } from './turn-key.js';

const BASE = 'https://x.test/api/sync/v1';
const env = () => ({ DB: sqliteD1(), WORKER_DATA_KEY: 'a'.repeat(64), SYNC_ADMIN_KEY: 'adm' });

async function call(e, method, path, { body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await handleApiRoute(
    new Request(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined }),
    e
  );
  return { status: res.status, json: await res.json() };
}

function insertRoom(d1, { id, owner, sala = 'Sala 1', turnKey = null, revision = 0, createdAt = '2026-01-01T00:00:00.000Z' }) {
  d1.sqlite
    .prepare(`INSERT INTO rooms (id, code, name, sala, turn_key, owner_user_id, revision, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, id.toUpperCase(), id, sala, turnKey, owner, revision, createdAt, createdAt);
}

describe('ensure-turn on day 1', () => {
  it('two devices creating the same month room at once both end up in one room (no 500)', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    await seedUser(e.DB, { env: e, id: 'luis', token: 'tl' });
    approveSala(e.DB, 'ana', 'Sala 1');
    approveSala(e.DB, 'luis', 'Sala 1');
    // Count UNIQUE failures so the test proves the race path really ran.
    const batch = e.DB.batch;
    let uniqueHits = 0;
    e.DB.batch = async (stmts) => {
      try {
        return await batch(stmts);
      } catch (err) {
        if (/UNIQUE/.test(String(err?.message))) uniqueHits += 1;
        throw err;
      }
    };
    const body = { sala: 'Sala 1', turnKey: '2027-01' };
    const [a, b] = await Promise.all([
      call(e, 'POST', '/rooms/ensure-turn', { token: 'ta', body }),
      call(e, 'POST', '/rooms/ensure-turn', { token: 'tl', body }),
    ]);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal(b.status, 200, JSON.stringify(b.json));
    assert.equal(a.json.room.id, b.json.room.id);
    assert.equal(uniqueHits, 1, 'the second device hit UNIQUE(sala, turn_key) and recovered');
    const roles = [a.json.room.role, b.json.room.role].sort();
    assert.deepEqual(roles, ['member', 'owner']);
    const n = e.DB.sqlite.prepare('SELECT COUNT(*) AS n FROM room_members WHERE room_id = ?').get(a.json.room.id).n;
    assert.equal(n, 2);
  });
});

describe('room quota counts only the current month', () => {
  it('old turn rooms and old manual rooms do not count', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    const now = new Date('2026-12-01T12:00:00Z');
    for (let m = 1; m <= 11; m++) {
      insertRoom(e.DB, { id: `old${m}`, owner: 'ana', turnKey: `2026-${String(m).padStart(2, '0')}` });
    }
    insertRoom(e.DB, { id: 'manualold', owner: 'ana', createdAt: '2026-06-01T00:00:00.000Z' });
    insertRoom(e.DB, { id: 'manualnew', owner: 'ana', createdAt: '2026-11-25T00:00:00.000Z' });
    insertRoom(e.DB, { id: 'cur', owner: 'ana', sala: 'Sala 2', turnKey: defaultTurnKey(now) });
    assert.equal(await countOwnedRooms(e.DB, 'ana', now), 2);
  });

  it('a user who created ten past months can still create this month', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    approveSala(e.DB, 'ana', 'Sala 1');
    for (let m = 1; m <= 10; m++) {
      insertRoom(e.DB, { id: `past${m}`, owner: 'ana', turnKey: `2020-${String(m).padStart(2, '0')}` });
    }
    const res = await call(e, 'POST', '/rooms/ensure-turn', { token: 'ta', body: { sala: 'Sala 1' } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.room.role, 'owner');
  });
});

describe('active room never goes back a month', () => {
  const old = { id: 'nov', turn_key: '2026-11', revision: 900 };
  const fresh = { id: 'dec', turn_key: '2026-12', revision: 0 };
  const manual = { id: 'man', turn_key: null, revision: 50 };

  it('prefers the empty new month over last month full room', () => {
    assert.equal(pickActiveRoom([old, fresh], null).id, 'dec');
    assert.equal(pickActiveRoom([old, fresh], 'nov').id, 'dec');
  });

  it('keeps an explicitly active current-month room even at revision 0', () => {
    assert.equal(pickActiveRoom([old, fresh], 'dec').id, 'dec');
  });

  it('keeps an active manual room with data', () => {
    assert.equal(pickActiveRoom([old, manual, fresh], 'man').id, 'man');
  });

  it('only manual rooms: busiest one', () => {
    assert.equal(pickActiveRoom([manual, { id: 'm2', turn_key: null, revision: 1 }], null).id, 'man');
  });

  it('GET /rooms/active returns the new month after day 1', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    insertRoom(e.DB, { id: 'nov', owner: 'ana', turnKey: '2026-11', revision: 900 });
    insertRoom(e.DB, { id: 'dec', owner: 'ana', turnKey: '2026-12', revision: 0 });
    for (const r of ['nov', 'dec']) {
      e.DB.sqlite.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(r, 'ana', '2026-12-01');
    }
    e.DB.sqlite.prepare('UPDATE users SET active_room_id = ? WHERE id = ?').run('nov', 'ana');
    const res = await call(e, 'GET', '/rooms/active', { token: 'ta' });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.room.id, 'dec');
    assert.equal(res.json.room.turnKey, '2026-12');
  });
});

describe('last month room points to this month', () => {
  it('pull from an old turn room carries movedTo; the current room does not', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    const cur = defaultTurnKey(new Date());
    insertRoom(e.DB, { id: 'old', owner: 'ana', turnKey: '2020-01' });
    insertRoom(e.DB, { id: 'new', owner: 'ana', turnKey: cur });
    for (const r of ['old', 'new']) {
      e.DB.sqlite.prepare('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)').run(r, 'ana', '2026-12-01');
    }
    const oldPull = await call(e, 'GET', '/rooms/old/pull?since=0', { token: 'ta' });
    assert.equal(oldPull.status, 200, JSON.stringify(oldPull.json));
    assert.deepEqual(oldPull.json.movedTo, { roomId: 'new', code: 'NEW', turnKey: cur });
    const newPull = await call(e, 'GET', '/rooms/new/pull?since=0', { token: 'ta' });
    assert.equal(newPull.status, 200, JSON.stringify(newPull.json));
    assert.equal(newPull.json.movedTo, undefined);
  });

  it('no hint for an old room when this month has no room yet, or for manual rooms', async () => {
    const { newerTurnRoom } = await import('./sync.js');
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    insertRoom(e.DB, { id: 'old', owner: 'ana', turnKey: '2020-01' });
    assert.equal(await newerTurnRoom(e.DB, { sala: 'Sala 1', turn_key: '2020-01' }), null);
    assert.equal(await newerTurnRoom(e.DB, { sala: 'Sala 1', turn_key: null }), null);
  });
});

describe('another sala room: join only, active room untouched', () => {
  it('createIfMissing:false does not create the room; setActive:false keeps the active room', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    approveSala(e.DB, 'ana', 'Sala 1');
    approveSala(e.DB, 'ana', 'Sala 2');
    const home = await call(e, 'POST', '/rooms/ensure-turn', { token: 'ta', body: { sala: 'Sala 1' } });
    assert.equal(home.status, 200, JSON.stringify(home.json));

    const none = await call(e, 'POST', '/rooms/ensure-turn', {
      token: 'ta',
      body: { sala: 'Sala 2', createIfMissing: false, setActive: false },
    });
    assert.equal(none.status, 404, JSON.stringify(none.json));
    assert.equal(e.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM rooms WHERE sala = 'Sala 2'").get().n, 0);

    await seedUser(e.DB, { env: e, id: 'luis', token: 'tl' });
    insertRoom(e.DB, { id: 's2', owner: 'luis', sala: 'Sala 2', turnKey: defaultTurnKey(new Date()) });
    const joined = await call(e, 'POST', '/rooms/ensure-turn', {
      token: 'ta',
      body: { sala: 'Sala 2', createIfMissing: false, setActive: false },
    });
    assert.equal(joined.status, 200, JSON.stringify(joined.json));
    assert.equal(joined.json.room.id, 's2');
    assert.equal(joined.json.room.role, 'member');
    assert.equal(joined.json.activeUnchanged, true);
    const active = e.DB.sqlite.prepare("SELECT active_room_id FROM users WHERE id = 'ana'").get().active_room_id;
    assert.equal(active, home.json.room.id);
  });
});
