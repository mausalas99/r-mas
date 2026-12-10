// POST /rooms against real SQLite + the real schema: setActive default and opt-out.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleRooms } from './rooms.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = 'ef'.repeat(32);
let seq = 0;

async function setup() {
  const d1 = sqliteD1();
  const existingRoomId = `room-existing-${++seq}`;
  const env = { DB: d1, WORKER_DATA_KEY: KEY };
  await seedUser(d1, { env, id: 'u1', token: 'tok-u1', roomId: existingRoomId });
  d1.sqlite.prepare('UPDATE users SET active_room_id = ? WHERE id = ?').run(existingRoomId, 'u1');
  return { d1, env, existingRoomId };
}

function createReq(body) {
  return new Request('https://x/api/sync/v1/rooms', {
    method: 'POST',
    headers: { Authorization: 'Bearer tok-u1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

const activeRoomOf = (ctx) =>
  ctx.d1.sqlite.prepare('SELECT active_room_id FROM users WHERE id = ?').get('u1').active_room_id;

describe('POST /rooms setActive', () => {
  it('no setActive in body: new room becomes the active room', async () => {
    const ctx = await setup();
    const res = await handleRooms(createReq({ name: 'Sala nueva', sala: 'Sala 1' }), ctx.env, '', {});
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.ok(out.room?.id);
    assert.equal(activeRoomOf(ctx), out.room.id);
    assert.equal(out.activeUnchanged, false);
  });

  it('setActive: false: active room does not change', async () => {
    const ctx = await setup();
    const res = await handleRooms(createReq({ name: 'Sala extra', sala: 'Sala 1', setActive: false }), ctx.env, '', {});
    assert.equal(res.status, 200);
    const out = await res.json();
    assert.ok(out.room?.id);
    assert.equal(out.activeUnchanged, true);
    assert.equal(activeRoomOf(ctx), ctx.existingRoomId);
  });
});
