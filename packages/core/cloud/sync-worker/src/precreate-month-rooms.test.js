// Day 1 cron: this month's sala rooms exist before anyone opens R+.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';
import { precreateMonthRooms, previousTurnKey } from './precreate-month-rooms.js';
import { handleApiRoute } from './routes.js';
import { encodeRoomState } from './crypto-at-rest.js';
import { emptyRoomState } from './rooms.js';

const env = () => ({ DB: sqliteD1(), WORKER_DATA_KEY: 'a'.repeat(64) });
// 2027-01-01 06:00 UTC = 00:00 in Mexico City.
const DAY1 = new Date('2027-01-01T06:00:30Z');

function room(d1, { id, sala, turnKey, owner, revision }) {
  d1.sqlite
    .prepare(`INSERT INTO rooms (id, code, name, sala, turn_key, owner_user_id, revision, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-01', '2026-12-01')`)
    .run(id, id.toUpperCase(), id, sala, turnKey, owner, revision);
}
function member(d1, roomId, userId, role, joinedAt) {
  d1.sqlite.prepare('INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').run(roomId, userId, role, joinedAt);
}

describe('previousTurnKey', () => {
  it('wraps the year', () => {
    assert.equal(previousTurnKey('2027-01'), '2026-12');
    assert.equal(previousTurnKey('2026-10'), '2026-09');
    assert.equal(previousTurnKey('x'), '');
  });
});

describe('precreateMonthRooms', () => {
  it('creates the month room of every sala used last month, owned by last month owner, once', async () => {
    const e = env();
    for (const id of ['ana', 'luis', 'eva']) await seedUser(e.DB, { env: e, id, token: 't' + id });
    room(e.DB, { id: 's1dec', sala: 'Sala 1', turnKey: '2026-12', owner: 'ana', revision: 40 });
    member(e.DB, 's1dec', 'ana', 'owner', '2026-12-01');
    member(e.DB, 's1dec', 'luis', 'member', '2026-12-02');
    room(e.DB, { id: 's2dec', sala: 'Sala 2', turnKey: '2026-12', owner: 'eva', revision: 0 }); // unused
    member(e.DB, 's2dec', 'eva', 'owner', '2026-12-01');

    const r = await precreateMonthRooms(e, DAY1);
    assert.equal(r.turnKey, '2027-01');
    assert.deepEqual(r.created, ['Sala 1']);
    const jan = e.DB.sqlite.prepare("SELECT * FROM rooms WHERE turn_key = '2027-01'").all();
    assert.equal(jan.length, 1);
    assert.equal(jan[0].owner_user_id, 'ana');
    assert.equal(jan[0].sala, 'Sala 1');

    const again = await precreateMonthRooms(e, new Date('2027-01-02T06:00:00Z'));
    assert.deepEqual(again.created, []);

    // Luis opens R+ on day 1: joins the existing room as member.
    const res = await handleApiRoute(
      new Request('https://x.test/api/sync/v1/rooms/ensure-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tluis' },
        body: JSON.stringify({ sala: 'Sala 1', turnKey: '2027-01' }),
      }),
      e
    );
    const json = await res.json();
    assert.equal(json.room.id, jan[0].id);
    assert.equal(json.room.role, 'member');
  });

  it('a disabled owner hands the room to the longest-standing active member', async () => {
    const e = env();
    for (const id of ['ana', 'luis', 'eva']) await seedUser(e.DB, { env: e, id, token: 't' + id });
    e.DB.sqlite.prepare("UPDATE users SET disabled = 1 WHERE id = 'ana'").run();
    room(e.DB, { id: 's1dec', sala: 'Sala 1', turnKey: '2026-12', owner: 'ana', revision: 5 });
    member(e.DB, 's1dec', 'ana', 'owner', '2026-12-01');
    member(e.DB, 's1dec', 'eva', 'member', '2026-12-09');
    member(e.DB, 's1dec', 'luis', 'member', '2026-12-03');
    await precreateMonthRooms(e, DAY1);
    const jan = e.DB.sqlite.prepare("SELECT owner_user_id FROM rooms WHERE turn_key = '2027-01'").get();
    assert.equal(jan.owner_user_id, 'luis');
  });

  it('does nothing after day 3', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    room(e.DB, { id: 's1dec', sala: 'Sala 1', turnKey: '2026-12', owner: 'ana', revision: 5 });
    member(e.DB, 's1dec', 'ana', 'owner', '2026-12-01');
    const r = await precreateMonthRooms(e, new Date('2027-01-10T06:00:00Z'));
    assert.equal(r.skipped, 'not_month_start');
    assert.equal(e.DB.sqlite.prepare("SELECT COUNT(*) AS n FROM rooms WHERE turn_key = '2027-01'").get().n, 0);
  });

  it('the new room keeps last month deletions: a device that missed a delete cannot bring the patient back', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    room(e.DB, { id: 's1dec', sala: 'Sala 1', turnKey: '2026-12', owner: 'ana', revision: 7 });
    member(e.DB, 's1dec', 'ana', 'owner', '2026-12-01');
    await decRoomState(e, 's1dec', {
      p1: { deletedAt: '2026-12-20T10:00:00.000Z', actorId: 'ana' }, // deleted last month
      pOld: { deletedAt: '2026-09-01T10:00:00.000Z', actorId: 'ana' }, // long gone: not carried
    });

    await precreateMonthRooms(e, DAY1);
    const jan = e.DB.sqlite.prepare("SELECT id FROM rooms WHERE turn_key = '2027-01'").get();
    const res = await pushOps(e, jan.id, 'ta', [patientOp('p1'), patientOp('pOld')]);
    assert.deepEqual(res.rejected.map((r) => [r.op.path, r.reason]), [['entries/p1', 'tombstoned']]);
  });

  it('a month room made by a device (ensure-turn) keeps last month deletions too', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    room(e.DB, { id: 's1nov', sala: 'Sala 1', turnKey: '2026-11', owner: 'ana', revision: 3 });
    room(e.DB, { id: 's1dec', sala: 'Sala 1', turnKey: '2026-12', owner: 'ana', revision: 7 });
    for (const id of ['s1nov', 's1dec']) member(e.DB, id, 'ana', 'owner', '2026-11-01');
    await decRoomState(e, 's1nov', {});
    await decRoomState(e, 's1dec', { p1: { deletedAt: '2026-12-20T10:00:00.000Z', actorId: 'ana' } });
    const res = await handleApiRoute(
      new Request('https://x.test/api/sync/v1/rooms/ensure-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ta' },
        body: JSON.stringify({ sala: 'Sala 1', turnKey: '2027-01' }),
      }),
      e
    );
    const { room: jan } = await res.json();
    const pushed = await pushOps(e, jan.id, 'ta', [patientOp('p1'), patientOp('p2')]);
    assert.deepEqual(pushed.rejected.map((r) => [r.op.path, r.reason]), [['entries/p1', 'tombstoned']]);
  });

  it('an unreadable old room still gets its month room (empty, as before)', async () => {
    const e = env();
    await seedUser(e.DB, { env: e, id: 'ana', token: 'ta' });
    room(e.DB, { id: 's1dec', sala: 'Sala 1', turnKey: '2026-12', owner: 'ana', revision: 7 }); // no room_state row
    member(e.DB, 's1dec', 'ana', 'owner', '2026-12-01');
    const r = await precreateMonthRooms(e, DAY1);
    assert.deepEqual(r.created, ['Sala 1']);
  });
});

/** Stores a room state that holds these tombstones. */
async function decRoomState(e, roomId, tombstones) {
  const state = { ...emptyRoomState(), tombstones, entityVersions: {} };
  for (const [pid, meta] of Object.entries(tombstones)) {
    state.entityVersions[`tombstones/${pid}`] = { updatedAt: meta.deletedAt, actorId: meta.actorId };
  }
  const { ciphertext, iv } = await encodeRoomState(e, state);
  e.DB.sqlite
    .prepare('INSERT INTO room_state (room_id, ciphertext, iv, updated_at) VALUES (?, ?, ?, ?)')
    .run(roomId, ciphertext, iv, '2026-12-20');
}

/** A stale device seeding the new room from its local copy. */
const patientOp = (pid) => ({
  path: `entries/${pid}`,
  value: { id: pid, nombre: 'Paciente Sintetico' },
  updatedAt: '2027-01-01T06:05:00.000Z',
  actorId: 'ana',
});

async function pushOps(e, roomId, token, ops) {
  const res = await handleApiRoute(
    new Request(`https://x.test/api/sync/v1/rooms/${roomId}/mutations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ clientMutationId: 'seed-1', baseRevision: 0, ops }),
    }),
    e
  );
  const json = await res.json();
  assert.equal(res.status, 200, JSON.stringify(json));
  return json;
}
