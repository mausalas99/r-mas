/** Read and write ward_docs (schema v34). `body` goes in and out as a plain object. */
import { gunzipSync, gzipSync } from 'node:zlib';

function key(value, name) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s || s.length > 200) throw new Error(`ward-docs: bad ${name}`);
  return s;
}

/** @param {import('better-sqlite3').Database} db @param {string} kind */
export function listWardDocs(db, kind) {
  return db
    .prepare('SELECT id, body, updated_at FROM ward_docs WHERE kind = ? ORDER BY updated_at')
    .all(key(kind, 'kind'))
    .map((row) => ({ id: row.id, updatedAt: row.updated_at, body: JSON.parse(gunzipSync(row.body).toString('utf8')) }));
}

/** @param {import('better-sqlite3').Database} db @param {string} kind @param {string} id */
export function getWardDoc(db, kind, id) {
  const row = db.prepare('SELECT body FROM ward_docs WHERE kind = ? AND id = ?').get(key(kind, 'kind'), key(id, 'id'));
  return row ? JSON.parse(gunzipSync(row.body).toString('utf8')) : null;
}

/** @param {import('better-sqlite3').Database} db @param {{ kind: string, id: string, body: object }} doc */
export function putWardDoc(db, doc) {
  if (!doc || typeof doc.body !== 'object' || doc.body === null) throw new Error('ward-docs: bad body');
  db.prepare(
    `INSERT INTO ward_docs (kind, id, body, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(kind, id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`
  ).run(key(doc.kind, 'kind'), key(doc.id, 'id'), gzipSync(JSON.stringify(doc.body)), Date.now());
}

/** @param {import('better-sqlite3').Database} db @param {string} kind @param {string} id */
export function removeWardDoc(db, kind, id) {
  db.prepare('DELETE FROM ward_docs WHERE kind = ? AND id = ?').run(key(kind, 'kind'), key(id, 'id'));
}
