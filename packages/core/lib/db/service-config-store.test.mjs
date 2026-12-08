import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import { readServiceConfig, wardUsage, saveServiceConfig } from './service-config-store.mjs';
import { addWard, defaultServiceConfig } from '../clinical-ward-config.mjs';

const insertUser = `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala)
  VALUES (?, ?, 'x', 'R1', 'pk', 'epk', 'Dr. Synthetic', ?)`;
const insertTeam = `INSERT INTO teams (team_id, name, service, on_call_day_index, created_by, sala, archived_at)
  VALUES (?, ?, ?, 0, ?, ?, ?)`;

function seededDb() {
  const db = new Database(':memory:');
  applyMigrations(db);
  db.prepare(insertUser).run('u1', 'dr_a', 'Área A/Pensionistas');
  db.prepare(insertUser).run('u2', 'dr_b', 'Sala E');
  db.prepare(insertTeam).run('t1', 'Equipo A', 'Área A/Pensionistas', 'u1', 'Área A/Pensionistas', null);
  db.prepare(insertTeam).run('t0', 'Equipo viejo', 'Área A/Pensionistas', 'u1', 'Área A/Pensionistas', '2026-01-01');
  return db;
}

describe('service config store', () => {
  it('reads the code seed when nothing is saved', () => {
    const db = seededDb();
    assert.deepEqual(readServiceConfig(db), defaultServiceConfig());
    assert.deepEqual(wardUsage(db)['Área A/Pensionistas'], { users: 1, teams: 1 });
    db.close();
  });

  it('rename moves no data and makes the new list live', () => {
    const db = seededDb();
    const cfg = addWard(defaultServiceConfig(), { label: 'Terapia intermedia' });
    cfg.wards.find((w) => w.id === 'Sala E').label = 'Sala Poniente';
    const saved = saveServiceConfig(db, { config: cfg });
    assert.equal(saved.ok, true);
    assert.equal(db.prepare("SELECT sala FROM users WHERE user_id='u2'").get().sala, 'Sala E');
    assert.equal(readServiceConfig(db).wards.find((w) => w.id === 'Sala E').label, 'Sala Poniente');
    assert.equal(saved.config.wards.at(-1).id, 'Terapia intermedia');
    assert.ok(db.prepare("SELECT 1 FROM sala_interno_access WHERE sala='Terapia intermedia'").get());
    db.close();
  });

  it('retiring a ward in use needs a destination, then moves doctors and teams', () => {
    const db = seededDb();
    const cfg = defaultServiceConfig();
    cfg.wards.find((w) => w.id === 'Área A/Pensionistas').retired = true;
    const refused = saveServiceConfig(db, { config: cfg });
    assert.equal(refused.ok, false);
    assert.match(refused.error, /Área A\/Pensionistas/);
    assert.equal(readServiceConfig(db).wards.find((w) => w.id === 'Área A/Pensionistas').retired, false);

    assert.equal(saveServiceConfig(db, { config: cfg, moves: { 'Área A/Pensionistas': 'UCI' } }).ok, true);
    assert.equal(db.prepare("SELECT sala FROM users WHERE user_id='u1'").get().sala, 'UCI');
    assert.deepEqual(db.prepare("SELECT sala, service FROM teams WHERE team_id='t1'").get(), { sala: 'UCI', service: 'Rotación' });
    assert.equal(db.prepare("SELECT sala FROM teams WHERE team_id='t0'").get().sala, 'Área A/Pensionistas', 'archived teams keep their history');
    db.close();
  });

  it('refuses a move to a retired or unknown ward, and a bad config', () => {
    const db = seededDb();
    const cfg = defaultServiceConfig();
    cfg.wards.find((w) => w.id === 'Área A/Pensionistas').retired = true;
    cfg.wards.find((w) => w.id === 'UX').retired = true;
    assert.equal(saveServiceConfig(db, { config: cfg, moves: { 'Área A/Pensionistas': 'UX' } }).ok, false);
    assert.equal(saveServiceConfig(db, { config: cfg, moves: { 'Área A/Pensionistas': 'Nada' } }).ok, false);
    assert.equal(saveServiceConfig(db, { config: { wards: [] } }).ok, false);
    assert.equal(db.prepare("SELECT sala FROM users WHERE user_id='u1'").get().sala, 'Área A/Pensionistas');
    db.close();
  });
});
