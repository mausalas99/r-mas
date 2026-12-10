import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations, SCHEMA_VERSION } from './schema.mjs';
import { registerClinicalWardIds } from './schema-migrate-v30-rotacion-sala.mjs';

const ver = (db) => db.prepare("SELECT value FROM app_meta WHERE key='schema_version'").get().value;
const teamCols = (db) => db.prepare('PRAGMA table_info(teams)').all().map((c) => c.name);

const insertUser = `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala)
  VALUES (?, ?, 'x', 'R1', 'pk', 'epk', 'Dr. Synthetic', ?)`;
const insertTeam = `INSERT INTO teams (team_id, name, service, on_call_day_index, created_by, sala)
  VALUES (?, ?, ?, 0, ?, ?)`;

/** Fresh DB stepped back to the state a v32 device had: ward list open, no rotation month columns. */
function dbAtV32() {
  const db = new Database(':memory:');
  applyMigrations(db);
  db.exec('ALTER TABLE teams DROP COLUMN rotation_month; ALTER TABLE teams DROP COLUMN created_at;');
  db.prepare("UPDATE app_meta SET value = '32' WHERE key = 'schema_version'").run();
  return db;
}

/** Same, but with the v31 fixed CHECK lists back, at version 31. */
function dbAtV31() {
  const db = dbAtV32();
  const salaList = "'Sala 1', 'Sala 2', 'Sala E', 'Torre HU', 'Área A/Pensionistas', 'Interconsultas', 'UX', 'Eme', 'UCI', 'PostQx', 'Subespecialidad'";
  const shapes = {
    users: (sql) => sql.replace(/sala TEXT[^,]*,/, `sala TEXT CHECK(sala IN (${salaList}) OR sala IS NULL),`),
    teams: (sql) => sql
      .replace(/service TEXT NOT NULL[^,]*,/, "service TEXT NOT NULL CHECK(service IN ('Sala', 'Torre HU', 'Eme', 'UX', 'Interconsultas', 'Área A/Pensionistas', 'Rotación')),")
      .replace(/sala TEXT[^,]*,/, `sala TEXT CHECK(sala IN (${salaList}) OR sala IS NULL),`),
    sala_interno_access: (sql) => sql.replace(/sala TEXT PRIMARY KEY[^,]*,/, `sala TEXT PRIMARY KEY CHECK(sala IN (${salaList})),`),
  };
  db.pragma('foreign_keys = OFF');
  for (const [table, reshape] of Object.entries(shapes)) {
    const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
    const old = reshape(sql).replace(/^CREATE TABLE\s+("?)\w+\1/i, `CREATE TABLE ${table}_old`);
    db.exec(`${old};
      INSERT INTO ${table}_old SELECT * FROM ${table};
      DROP TABLE ${table};
      ALTER TABLE ${table}_old RENAME TO ${table};`);
  }
  db.pragma('foreign_keys = ON');
  db.prepare("UPDATE app_meta SET value = '31' WHERE key = 'schema_version'").run();
  return db;
}

describe('schema chain v31/v32 to v33', () => {
  it('v32 reaches 33, adds the rotation month columns, keeps the ward list rows', () => {
    const db = dbAtV32();
    registerClinicalWardIds(db, ['Sala 9', 'Sala 10']);
    db.prepare(insertUser).run('u1', 'dr_a', 'Sala 9');
    db.prepare(insertTeam).run('t1', 'Equipo Nuevo', 'Sala 9', 'u1', 'Sala 9');
    assert.ok(!teamCols(db).includes('rotation_month'));

    applyMigrations(db);

    assert.equal(SCHEMA_VERSION, 33);
    assert.equal(ver(db), '33');
    assert.ok(teamCols(db).includes('rotation_month'));
    assert.ok(teamCols(db).includes('created_at'));
    const t = db.prepare("SELECT service, sala, rotation_month, created_at FROM teams WHERE team_id='t1'").get();
    assert.deepEqual(t, { service: 'Sala 9', sala: 'Sala 9', rotation_month: null, created_at: null });
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);
    // ward list stays open
    db.prepare(insertTeam).run('t2', 'Otro', 'Sala 10', 'u1', 'Sala 10');
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();
  });

  it('v31 reaches 33 through both steps: ward list opened, month columns added, rows intact', () => {
    const db = dbAtV31();
    db.prepare(insertUser).run('u1', 'dr_a', 'Sala 1');
    db.prepare(insertTeam).run('t1', 'Equipo A', 'Sala', 'u1', 'Sala 1');
    db.prepare('INSERT INTO team_membership (team_id, user_id) VALUES (?, ?)').run('t1', 'u1');
    assert.throws(() => db.prepare(insertTeam).run('bad', 'X', 'Sala 9', 'u1', 'Sala 1'), /CHECK/);

    applyMigrations(db);

    assert.equal(ver(db), '33');
    assert.ok(teamCols(db).includes('rotation_month'));
    assert.equal(db.prepare("SELECT name FROM teams WHERE team_id='t1'").get().name, 'Equipo A');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM team_membership').get().n, 1);
    registerClinicalWardIds(db, ['Sala 9']);
    db.prepare(insertTeam).run('t2', 'Abierto', 'Sala 9', 'u1', 'Sala 1');
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    db.close();
  });

  it('running the chain twice changes nothing', () => {
    const db = dbAtV31();
    db.prepare(insertUser).run('u1', 'dr_a', 'Sala 1');
    db.prepare(insertTeam).run('t1', 'Equipo A', 'Sala', 'u1', 'Sala 1');
    applyMigrations(db);
    const snap = () => JSON.stringify([
      db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all(),
      db.prepare('SELECT * FROM teams').all(),
      db.prepare('SELECT * FROM app_meta ORDER BY key').all(),
    ]);
    const first = snap();
    applyMigrations(db);
    assert.equal(snap(), first);
    db.close();
  });
});
