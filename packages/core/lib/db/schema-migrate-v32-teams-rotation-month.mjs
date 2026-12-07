import { tableExists } from './schema-primitives.mjs';

/**
 * teams.rotation_month (YYYY-MM, Mexico City) — the rotation month a team is for:
 * a staged team becomes active on its month's day 1 on every device
 * (promoteDueStagedTeams). teams.created_at — when the team was created, so a late
 * «Iniciar nueva rotación» stamp never archives a team made after the press.
 * Existing rows keep NULL in both (legacy behaviour).
 * @param {import('better-sqlite3').Database} db
 */
export function migrateToV32TeamsRotationMonth(db) {
  if (tableExists(db, 'teams')) {
    const cols = db.prepare('PRAGMA table_info(teams)').all().map((c) => c.name);
    if (!cols.includes('rotation_month')) {
      db.exec('ALTER TABLE teams ADD COLUMN rotation_month TEXT');
    }
    if (!cols.includes('created_at')) {
      db.exec('ALTER TABLE teams ADD COLUMN created_at TEXT');
    }
  }
  db.prepare(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('schema_version', '32');
}
