/**
 * Invariants of lib/db/schema.mjs migrations (exhaustive over versions, which is a proof for this finite domain):
 *  - applyMigrations twice === once (schema dump and version unchanged)
 *  - stamping ANY older schema_version on a migrated DB and re-running is a no-op on the schema
 *  - existing rows survive a re-run
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations, SCHEMA_VERSION } from './schema.mjs';

const dump = (db) => db.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all();
const ver = (db) => Number(db.prepare("SELECT value FROM app_meta WHERE key='schema_version'").get().value);
const stamp = (db, v) => db.prepare("INSERT INTO app_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(v));

test('INV applyMigrations(applyMigrations(db)) has the same schema and version', () => {
  const db = new Database(':memory:');
  applyMigrations(db);
  const d1 = dump(db);
  applyMigrations(db);
  assert.deepEqual(dump(db), d1);
  assert.equal(ver(db), SCHEMA_VERSION);
  db.close();
});

test('INV re-running from every older stamped version keeps the schema identical', () => {
  const db = new Database(':memory:');
  applyMigrations(db);
  const d1 = dump(db);
  const failures = [];
  for (let v = 0; v < SCHEMA_VERSION; v++) {
    stamp(db, v);
    try {
      applyMigrations(db);
    } catch (e) {
      failures.push(`v${v}: ${e.message}`);
      stamp(db, SCHEMA_VERSION);
      continue;
    }
    if (JSON.stringify(dump(db)) !== JSON.stringify(d1)) failures.push(`v${v}: schema changed`);
    if (ver(db) !== SCHEMA_VERSION) failures.push(`v${v}: version ${ver(db)}`);
  }
  assert.deepEqual(failures, []);
  db.close();
});

test('INV re-running a migration never deletes existing rows', () => {
  const db = new Database(':memory:');
  applyMigrations(db);
  db.prepare("INSERT INTO teams (team_id, name, service, on_call_day_index, sala, rotation_active) VALUES ('t1','Equipo A','Sala',0,'Sala 2',1)").run();
  for (let v = 0; v < SCHEMA_VERSION; v++) {
    stamp(db, v);
    applyMigrations(db);
  }
  assert.equal(db.prepare('SELECT COUNT(*) c FROM teams WHERE team_id = ?').get('t1').c, 1);
  db.close();
});
