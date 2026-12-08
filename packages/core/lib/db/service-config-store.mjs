/**
 * Ajustes › Servicio in the local DB: app_meta 'service_config' (JSON), plus the
 * doctor/team moves a ward retirement needs. Call inside one transaction; the
 * caller applies the saved config (applyClinicalWardConfig) after commit.
 */
import crypto from 'node:crypto';
import { getAppMeta, setAppMeta } from './db-manager-app-meta.mjs';
import { registerClinicalWardIds } from './schema-migrate-v30-rotacion-sala.mjs';
import { tableExists } from './schema-primitives.mjs';
import { defaultServiceConfig, normalizeServiceConfig } from '../clinical-ward-config.mjs';
import { wardTeamService } from '../clinical-salas.mjs';

const KEY = 'service_config';

/** @param {import('better-sqlite3').Database} db @returns {import('../clinical-ward-config.mjs').ServiceConfig} */
export function readServiceConfig(db) {
  const raw = getAppMeta(db, KEY);
  if (!raw) return defaultServiceConfig();
  const stored = JSON.parse(raw);
  const checked = normalizeServiceConfig(stored, stored);
  if (!checked.ok) throw new Error(`Ajustes de servicio dañados: ${checked.errors.join(' ')}`);
  return checked.config;
}

/** Doctors and active teams per ward id. @param {import('better-sqlite3').Database} db */
export function wardUsage(db) {
  /** @type {Record<string, { users: number, teams: number }>} */
  const usage = {};
  const add = (rows, field) => {
    for (const r of rows) (usage[r.sala] ||= { users: 0, teams: 0 })[field] = r.n;
  };
  if (tableExists(db, 'users')) add(db.prepare('SELECT sala, COUNT(*) AS n FROM users WHERE sala IS NOT NULL GROUP BY sala').all(), 'users');
  if (tableExists(db, 'teams')) {
    add(db.prepare('SELECT sala, COUNT(*) AS n FROM teams WHERE sala IS NOT NULL AND archived_at IS NULL GROUP BY sala').all(), 'teams');
  }
  return usage;
}

/**
 * Validate and save a new config. A retired ward that still has doctors or
 * active teams needs `moves[wardId]` = an active ward; those rows move there.
 * @param {import('better-sqlite3').Database} db
 * @param {{ config: unknown, moves?: Record<string, string> }} input
 * @returns {{ ok: true, config: import('../clinical-ward-config.mjs').ServiceConfig } | { ok: false, error: string }}
 */
export function saveServiceConfig(db, { config, moves = {} }) {
  const base = readServiceConfig(db);
  const checked = normalizeServiceConfig(config, base);
  if (!checked.ok) return { ok: false, error: checked.errors.join(' ') };
  const next = checked.config;
  const byId = new Map(next.wards.map((w) => [w.id, w]));
  const usage = wardUsage(db);
  const plan = [];
  for (const w of next.wards) {
    if (!w.retired) continue;
    const used = usage[w.id];
    const target = moves[w.id] ? byId.get(String(moves[w.id])) : null;
    if (moves[w.id] && (!target || target.retired)) return { ok: false, error: `«${w.label}»: elige una sala activa como destino.` };
    if (target) plan.push([w, target]);
    else if (used && (used.users || used.teams)) {
      return { ok: false, error: `«${w.label}» tiene ${used.users} médicos y ${used.teams} equipos. Elige a dónde van.` };
    }
  }
  registerClinicalWardIds(db, next.wards.map((w) => w.id));
  for (const [from, to] of plan) {
    db.prepare('UPDATE users SET sala = ? WHERE sala = ?').run(to.id, from.id);
    db.prepare('UPDATE teams SET sala = ?, service = CASE WHEN service = ? THEN ? ELSE service END WHERE sala = ? AND archived_at IS NULL')
      .run(to.id, wardTeamService(from), wardTeamService(to), from.id);
  }
  if (tableExists(db, 'sala_interno_access')) {
    const token = db.prepare('INSERT OR IGNORE INTO sala_interno_access (sala, access_token, is_active) VALUES (?, ?, 1)');
    for (const w of next.wards) if (!w.retired) token.run(w.id, crypto.randomBytes(32).toString('hex'));
  }
  setAppMeta(db, KEY, JSON.stringify(next));
  return { ok: true, config: next };
}
