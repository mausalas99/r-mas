import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations, SCHEMA_VERSION } from './schema.mjs';
import { migrateUsersTableV11, migrateSalaInternoAccessV11 } from './schema-migrate-v11-helpers.mjs';
import { registerClinicalWardIds } from './schema-migrate-v30-rotacion-sala.mjs';

const insertUser = `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala)
  VALUES (?, ?, 'x', 'R1', 'pk', 'epk', 'Dr. Synthetic', ?)`;
const insertTeam = `INSERT INTO teams (team_id, name, service, on_call_day_index, created_by, sala)
  VALUES (?, ?, ?, 0, ?, ?)`;

/** Put back the v31 shape: fixed sala and service lists in the CHECKs. */
function restoreV31Checks(db) {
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
}

describe('schema v32 open ward list', () => {
  it('fresh DB stores a ward registered in Ajustes and refuses an unknown one', () => {
    const db = new Database(':memory:');
    applyMigrations(db);
    assert.equal(SCHEMA_VERSION, 33);
    assert.throws(() => db.prepare(insertUser).run('u0', 'dr_x', 'Sala Norte'), /unknown ward/);
    registerClinicalWardIds(db, ['Sala Norte', 'Terapia intermedia']);
    db.prepare(insertUser).run('u1', 'dr_norte', 'Sala Norte');
    db.prepare(insertTeam).run('t1', 'Equipo Norte', 'Terapia intermedia', 'u1', 'Sala Norte');
    db.prepare("INSERT INTO sala_interno_access (sala, access_token) VALUES ('Sala Norte', 'tok')").run();
    assert.equal(db.prepare("SELECT sala FROM users WHERE user_id='u1'").get().sala, 'Sala Norte');
    db.close();
  });

  it('upgrades a v31 DB: drops the fixed lists, keeps rows, FKs and indexes', () => {
    const db = new Database(':memory:');
    applyMigrations(db);
    restoreV31Checks(db);
    assert.throws(() => db.prepare(insertUser).run('bad', 'dr_bad', 'Sala Norte'), /CHECK/);
    db.prepare(insertUser).run('u1', 'dr_a', 'Sala E');
    db.prepare(insertTeam).run('t1', 'Equipo A', 'Sala', 'u1', 'Sala E');
    db.prepare('INSERT INTO team_membership (team_id, user_id) VALUES (?, ?)').run('t1', 'u1');
    db.exec('CREATE INDEX idx_teams_sala_v32 ON teams(sala)');
    const colsBefore = ['users', 'teams', 'sala_interno_access'].map((t) => db.prepare(`PRAGMA table_info(${t})`).all());
    const tokensBefore = db.prepare('SELECT COUNT(*) AS n FROM sala_interno_access').get().n;

    applyMigrations(db);

    assert.equal(db.prepare("SELECT value FROM app_meta WHERE key='schema_version'").get().value, '33');
    assert.deepEqual(['users', 'teams', 'sala_interno_access'].map((t) => db.prepare(`PRAGMA table_info(${t})`).all()), colsBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sala_interno_access').get().n, tokensBefore);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM team_membership').get().n, 1);
    assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name='idx_teams_sala_v32'").get());
    assert.deepEqual(db.pragma('foreign_key_check'), []);
    registerClinicalWardIds(db, ['Sala Norte', 'Terapia intermedia']);
    db.prepare(insertUser).run('u2', 'dr_b', 'Sala Norte');
    db.prepare(insertTeam).run('t2', 'Equipo B', 'Terapia intermedia', 'u2', 'Sala Norte');
    applyMigrations(db);
    db.close();
  });

  it('old upgrade step keeps an unknown ward instead of turning it into Sala 1', () => {
    const db = new Database(':memory:');
    applyMigrations(db);
    registerClinicalWardIds(db, ['Sala Norte']);
    db.prepare(insertUser).run('u1', 'dr_norte', 'Sala Norte');
    db.prepare("INSERT INTO sala_interno_access (sala, access_token) VALUES ('Sala Norte', 'tok-n')").run();
    db.pragma('foreign_keys = OFF');
    migrateUsersTableV11(db, '');
    migrateSalaInternoAccessV11(db, '');
    db.pragma('foreign_keys = ON');
    assert.equal(db.prepare("SELECT sala FROM users WHERE user_id='u1'").get().sala, 'Sala Norte');
    assert.equal(db.prepare("SELECT access_token FROM sala_interno_access WHERE sala='Sala Norte'").get().access_token, 'tok-n');
    db.close();
  });
});
