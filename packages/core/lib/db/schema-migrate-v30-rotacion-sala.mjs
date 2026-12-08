import { tableExists } from './schema-primitives.mjs';
import { CLINICAL_SALA_VALUES, ROTACION_SALA_SLUGS, clinicalSalaSqlCheck } from '../clinical-salas.mjs';

/** New values per CHECK column: three rotation salas, one 'Rotación' team service. */
const ADD = { sala: Object.keys(ROTACION_SALA_SLUGS), service: ['Rotación'] };

/**
 * Rebuild one table from its own stored CREATE SQL with every sala/service
 * CHECK list widened by the ADD values. Keeps all columns, rows, foreign keys,
 * indexes and triggers. Skips a table that already allows them.
 * @param {import('better-sqlite3').Database} db @param {string} table
 */
function widenSalaChecks(db, table) {
  if (!tableExists(db, table)) return;
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
  const widened = sql.replace(/CHECK\((sala|service) IN \(([^)]*)\)/g, (m, col, list) => {
    const missing = ADD[col].filter((v) => !list.includes(`'${v}'`));
    return missing.length ? `CHECK(${col} IN (${list}, ${missing.map((v) => `'${v}'`).join(', ')})` : m;
  });
  if (widened === sql) return;
  rebuildTable(db, table, widened, 'v30');
}

/**
 * Rebuild one table from its own stored CREATE SQL with every fixed sala/service
 * list CHECK removed. Same keep-everything rebuild as widenSalaChecks.
 * @param {import('better-sqlite3').Database} db @param {string} table
 */
function dropSalaChecks(db, table) {
  if (!tableExists(db, table)) return;
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
  const open = sql.replace(/\s*CHECK\s*\((?:sala|service) IN \([^)]*\)(?: OR sala IS NULL)?\)/g, '');
  if (open === sql) return;
  rebuildTable(db, table, open, 'v32');
}

/** @param {import('better-sqlite3').Database} db @param {string} table @param {string} sql @param {string} tag */
function rebuildTable(db, table, sql, tag) {
  const tmp = `${table}_${tag}`;
  const createTmp = sql.replace(/^CREATE TABLE\s+("?)\w+\1/i, `CREATE TABLE ${tmp}`);
  const extras = db
    .prepare("SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name=? AND sql IS NOT NULL")
    .all(table)
    .map((r) => r.sql);
  db.exec(`${createTmp};
    INSERT INTO ${tmp} SELECT * FROM ${table};
    DROP TABLE ${table};
    ALTER TABLE ${tmp} RENAME TO ${table};`);
  for (const extra of extras) db.exec(extra);
}

/** Add the three 'Rotación …' salas (users, teams) and the 'Rotación' team service (teams). Run with foreign_keys OFF. */
export function migrateToV30RotacionSala(db) {
  widenSalaChecks(db, 'users');
  widenSalaChecks(db, 'teams');
  db.prepare(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('schema_version', '31');
}

/**
 * v32: the ward list moves to app_meta 'service_config' (Ajustes › Servicio).
 * Drop the fixed sala and team-service CHECKs so a ward added in Ajustes can be
 * stored. Ward ids stay as they are: a rename changes only the shown name.
 * Run with foreign_keys OFF.
 * @param {import('better-sqlite3').Database} db
 */
export function migrateToV32OpenWardList(db) {
  // HF/Neumo vendor this file but keep their own fixed list (their clinicalSalaSqlCheck
  // is not empty): the version moves, the CHECKs stay. Only R+ core opens the list.
  if (!clinicalSalaSqlCheck()) {
    dropSalaChecks(db, 'users');
    dropSalaChecks(db, 'teams');
    dropSalaChecks(db, 'sala_interno_access');
    ensureWardIdGuard(db);
  }
  db.prepare(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('schema_version', '32');
}

/**
 * Known ward ids, the open replacement for the fixed CHECK lists: a row whose
 * sala (or team service) is not a known ward is refused, so a sync merge still
 * reports it as skipped. Ajustes › Servicio registers each new ward id on save.
 * @param {import('better-sqlite3').Database} db @param {Iterable<string>} ids
 */
export function registerClinicalWardIds(db, ids) {
  const add = db.prepare('INSERT OR IGNORE INTO clinical_ward_ids (id) VALUES (?)');
  for (const id of ids) if (String(id || '').trim()) add.run(String(id).trim());
}

const KNOWN = 'SELECT id FROM clinical_ward_ids';
const refuse = (what) => `SELECT RAISE(ABORT, 'unknown ward: ${what}')`;

/** @param {import('better-sqlite3').Database} db */
function ensureWardIdGuard(db) {
  db.exec('CREATE TABLE IF NOT EXISTS clinical_ward_ids (id TEXT PRIMARY KEY)');
  const existing = [];
  for (const [table, col] of [['users', 'sala'], ['teams', 'sala'], ['teams', 'service'], ['sala_interno_access', 'sala']]) {
    if (!tableExists(db, table)) continue;
    for (const row of db.prepare(`SELECT DISTINCT ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL`).all()) existing.push(row.v);
  }
  registerClinicalWardIds(db, [...CLINICAL_SALA_VALUES, ...existing].filter((v) => v !== 'Sala' && v !== 'Rotación'));
  const salaGuard = (table) => {
    if (!tableExists(db, table)) return;
    for (const [ev, on] of [['insert', 'INSERT'], ['update', 'UPDATE OF sala']]) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS ${table}_sala_known_${ev} BEFORE ${on} ON ${table}
        WHEN NEW.sala IS NOT NULL AND NEW.sala NOT IN (${KNOWN})
        BEGIN ${refuse(`${table}.sala`)}; END`);
    }
  };
  salaGuard('users');
  salaGuard('teams');
  salaGuard('sala_interno_access');
  if (tableExists(db, 'teams')) {
    for (const [ev, on] of [['insert', 'INSERT'], ['update', 'UPDATE OF service']]) {
      db.exec(`CREATE TRIGGER IF NOT EXISTS teams_service_known_${ev} BEFORE ${on} ON teams
        WHEN NEW.service NOT IN ('Sala', 'Rotación') AND NEW.service NOT IN (${KNOWN})
        BEGIN ${refuse('teams.service')}; END`);
    }
  }
}
