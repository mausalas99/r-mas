import { SyncError } from './errors.js';

/**
 * Failed-attempt limiter for login, register, recovery, room-join codes and the admin key.
 * Counts live in D1 (auth_failures), so they hold across every Worker isolate; an in-memory
 * map reset whenever Cloudflare moved the request to another isolate.
 * No IP-wide count: a hospital puts many people behind one public address, so one person's
 * (or many people's) failures must never block a different user there (owner, 2026-12-13).
 */
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
/** Per username + IP: the ordinary "wrong password" case. */
export const RATE_LIMIT_MAX = 10;
/** Per username from any IP: guessing spread over many addresses. */
export const RATE_LIMIT_USER_MAX = 30;

/** @param {Request} request */
export function clientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

/**
 * The keys one attempt counts against, per route (`scope`: login, register, recover, join,
 * adminkey) and per subject (username, user id, 'key'). Every caller passes a subject; an
 * empty one still gets a per-route + IP limit instead of none.
 * @param {string} scope @param {string} ip @param {string} [subject] username, user id…
 * @returns {Array<{ key: string, max: number }>}
 */
export function rateLimitKeys(scope, ip, subject) {
  const addr = String(ip || 'unknown');
  const who = String(subject || '').trim().toLowerCase();
  if (!who) return [{ key: `${scope}||${addr}`, max: RATE_LIMIT_MAX }];
  return [
    { key: `${scope}|${who}|${addr}`, max: RATE_LIMIT_MAX },
    { key: `${scope}|${who}`, max: RATE_LIMIT_USER_MAX },
  ];
}

const sinceIso = () => new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString();

/**
 * Throws rate_limited (429) when any key already has its maximum failures in the window.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {Array<{ key: string, max: number }>} keys
 */
export async function assertNotRateLimited(db, keys) {
  const since = sinceIso();
  for (const { key, max } of keys) {
    const row = await db
      .prepare('SELECT COUNT(*) AS n FROM auth_failures WHERE key = ? AND at >= ?')
      .bind(key, since)
      .first();
    if (Number(row?.n ?? 0) >= max) {
      throw new SyncError('rate_limited', 'Demasiados intentos. Espera unos minutos.');
    }
  }
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Array<{ key: string }>} keys */
export async function recordAuthFailure(db, keys) {
  const at = new Date().toISOString();
  await db.batch(keys.map(({ key }) => db.prepare('INSERT INTO auth_failures (key, at) VALUES (?, ?)').bind(key, at)));
}

/**
 * After a success, forget this subject's failures on this IP (not the any-IP count:
 * a correct guess must not reset an attacker's budget elsewhere).
 * @param {import('@cloudflare/workers-types').D1Database} db @param {Array<{ key: string, max: number }>} keys
 */
export async function clearAuthFailures(db, keys) {
  const own = keys.filter((k) => k.max === RATE_LIMIT_MAX);
  if (own.length) await db.batch(own.map(({ key }) => db.prepare('DELETE FROM auth_failures WHERE key = ?').bind(key)));
}
