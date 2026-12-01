// Full snapshot of a lab-heavy room: lab sets are read in pages under the
// D1 50 MB per-result cap instead of one SELECT of every row.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { loadRoomState } from './sync.js';
import { encodeRoomState } from './crypto-at-rest.js';
import { sqliteD1, seedUser } from './test-sqlite-d1.mjs';

const KEY = '9a'.repeat(32);

describe('lab sets read in pages', () => {
  it('splits a big room into several reads and still returns every set', async () => {
    const d1 = sqliteD1();
    const env = { DB: d1, WORKER_DATA_KEY: KEY };
    const roomId = 'room-page';
    await seedUser(d1, { env, id: 'u1', token: 't', roomId });
    // ~1.2 MB per set × 20 sets ≈ 24 MB raw: more than one 8 MB page.
    const big = 'x'.repeat(1_200_000);
    const ins = d1.sqlite.prepare(
      `INSERT INTO room_state_lab_sets (room_id, patient_id, set_id, ciphertext, iv, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, '2026-12-01', 1)`
    );
    for (let i = 0; i < 20; i += 1) {
      const { ciphertext, iv } = await encodeRoomState(env, { id: `s${i}`, blob: big });
      ins.run(roomId, `p${i % 4}`, `s${String(i).padStart(2, '0')}`, ciphertext, iv);
    }
    const reads = [];
    const orig = d1.prepare;
    d1.prepare = (sql) => {
      if (/FROM room_state_lab_sets/.test(sql) && /ciphertext, iv/.test(sql)) reads.push(sql);
      return orig(sql);
    };
    const { state } = await loadRoomState(env, d1, roomId);
    const sets = Object.values(state.labSidecars).reduce((n, p) => n + Object.keys(p).length, 0);
    assert.equal(sets, 20);
    assert.ok(reads.length >= 3, `expected several page reads, got ${reads.length}`);
    assert.equal(state.labSidecars.p1.s05.blob.length, big.length);
  });
});
