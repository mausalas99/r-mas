/* global URL -- Node has the WHATWG URL global. */
// Test-only: a D1-shaped adapter over node:sqlite with the real schema/*.sql,
// so auth tests run against the real equipos_program_access row and constraints.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

const SCHEMA_DIR = new URL('../schema/', import.meta.url);
const READ_RE = /^\s*(SELECT|WITH)\b/i;

export function sqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const f of readdirSync(SCHEMA_DIR).filter((n) => n.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(f, SCHEMA_DIR), 'utf8'));
  }
  const exec = (sql, args) => {
    const p = sqlite.prepare(sql);
    if (READ_RE.test(sql)) return { results: p.all(...args), meta: { changes: 0 } };
    return { results: [], meta: { changes: Number(p.run(...args).changes) } };
  };
  const stmt = (sql, args = []) => ({
    bind: (...a) => stmt(sql, a.map((v) => (v === undefined ? null : v))),
    exec: () => exec(sql, args),
    async first() { return sqlite.prepare(sql).get(...args) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...args) }; },
    async run() { return exec(sql, args); },
  });
  return {
    sqlite,
    prepare: (sql) => stmt(sql),
    async batch(stmts) {
      sqlite.exec('BEGIN');
      try {
        const out = stmts.map((s) => s.exec());
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}
