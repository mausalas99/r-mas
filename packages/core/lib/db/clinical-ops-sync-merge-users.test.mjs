import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import { mergeClinicalUsers } from './clinical-ops-sync-merge-users.mjs';

// Server admin PIN plan (docs/core/33-server-admin-pin.md): admin power is local-only in sync.
// A pulled row never raises is_program_admin or the rank 'Admin', and never drops a local admin flag.
function openDb() {
  const db = new Database(':memory:');
  applyMigrations(db);
  return db;
}
const addUser = (db, id, handle, rank, admin) =>
  db.prepare(
    `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, is_program_admin)
     VALUES (?, ?, '', ?, '', '', ?)`
  ).run(id, handle, rank, admin);
const row = (db, id) => db.prepare('SELECT rank, is_program_admin FROM users WHERE user_id = ?').get(id);

describe('mergeClinicalUsers keeps admin power local', () => {
  it('a pulled flag 1 does not raise a local non-admin', () => {
    const db = openDb();
    addUser(db, 'u1', 'demo_uno', 'R2', 0);
    mergeClinicalUsers(db, [{ user_id: 'u1', username: 'demo_uno', rank: 'R2', is_program_admin: 1 }]);
    assert.equal(row(db, 'u1').is_program_admin, 0);
  });

  it('a pulled flag 0 does not demote a local admin', () => {
    const db = openDb();
    addUser(db, 'u1', 'demo_uno', 'R3', 1);
    mergeClinicalUsers(db, [{ user_id: 'u1', username: 'demo_uno', rank: 'R3', is_program_admin: 0 }]);
    assert.equal(row(db, 'u1').is_program_admin, 1);
  });

  it('the handle-match path keeps the local flag too', () => {
    const db = openDb();
    addUser(db, 'u-local', 'demo_dos', 'R2', 0);
    mergeClinicalUsers(db, [{ user_id: 'u-other', username: 'demo_dos', rank: 'R2', is_program_admin: 1 }]);
    assert.equal(row(db, 'u-local').is_program_admin, 0);
  });

  it('a new user row that arrives with flag 1 is stored as 0', () => {
    const db = openDb();
    mergeClinicalUsers(db, [{ user_id: 'u9', username: 'demo_nueve', rank: 'R1', is_program_admin: 1 }]);
    assert.equal(row(db, 'u9').is_program_admin, 0);
  });

  it("sync never raises a local rank to 'Admin'; other rank changes still sync", () => {
    const db = openDb();
    addUser(db, 'u1', 'demo_uno', 'R2', 0);
    mergeClinicalUsers(db, [{ user_id: 'u1', username: 'demo_uno', rank: 'Admin' }]);
    assert.equal(row(db, 'u1').rank, 'R2');
    mergeClinicalUsers(db, [{ user_id: 'u1', username: 'demo_uno', rank: 'R3' }]);
    assert.equal(row(db, 'u1').rank, 'R3');
    addUser(db, 'u2', 'demo_dos', 'R1', 0);
    mergeClinicalUsers(db, [{ user_id: 'u-x', username: 'demo_dos', rank: 'Admin' }]);
    assert.equal(row(db, 'u2').rank, 'R1', 'handle-match path');
  });

  it("a local 'Admin' rank stays when the pull also says 'Admin', and can be lowered by sync", () => {
    const db = openDb();
    addUser(db, 'u1', 'demo_uno', 'Admin', 0);
    mergeClinicalUsers(db, [{ user_id: 'u1', username: 'demo_uno', rank: 'Admin' }]);
    assert.equal(row(db, 'u1').rank, 'Admin');
    mergeClinicalUsers(db, [{ user_id: 'u1', username: 'demo_uno', rank: 'R4' }]);
    assert.equal(row(db, 'u1').rank, 'R4');
  });

  it("a new user row with rank 'Admin' is stored as R1", () => {
    const db = openDb();
    mergeClinicalUsers(db, [{ user_id: 'u9', username: 'demo_nueve', rank: 'Admin' }]);
    assert.equal(row(db, 'u9').rank, 'R1');
  });
});
