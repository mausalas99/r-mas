/**
 * ward_docs — ward-wide records that are not part of one patient's chart: study
 * orders, alert rules, service Word forms, the archive of patients who left.
 * One row per record; `body` is gzipped JSON. Nube carries only the archive
 * (`archivo`, `expediente`; see features/ward/nube-archivo.mjs), the rest is local.
 * @param {import('better-sqlite3').Database} db
 */
export function migrateToV34WardDocs(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ward_docs (
      kind TEXT NOT NULL,
      id TEXT NOT NULL,
      body BLOB NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (kind, id)
    );
  `);
  db.prepare(
    'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run('schema_version', '34');
}
