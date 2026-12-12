import { SyncError } from './errors.js';

/**
 * Failed-attempt limiter for login, register, recovery, room-join codes and the admin key.
 * Counts live in D1 (auth_failures), so they hold across every Worker isolate; an in-memory
 * map reset whenever Cloudflare moved the request to another isolate.
 */
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
/** Per username + IP: the ordinary "wrong password" case. */
export const RATE_LIMIT_MAX = 10;
/** Per IP across every limited route: one address trying many accounts or codes. */
export const RATE_LIMIT_IP_MAX = 50;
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
 * The keys one attempt counts against. `scope` separates routes (login, recover, join, adminkey)
 * for the per-subject keys; the per-IP key is shared by all of them.
 * @param {string} scope @param {string} ip @param {string} [subject] username, user id…
 * @returns {Array<{ key: string, max: number }>}
 */
export function rateLimitKeys(scope, ip, subject) {
  const addr = String(ip || 'unknown');
  const who = String(subject || '').trim().toLowerCase();
  const keys = [{ key: `ip|${addr}`, max: RATE_LIMIT_IP_MAX }];
  if (who) {
    keys.push({ key: `${scope}|${who}|${addr}`, max: RATE_LIMIT_MAX });
    keys.push({ key: `${scope}|${who}`, max: RATE_LIMIT_USER_MAX });
  }
  return keys;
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
 * After a success, forget this subject's failures on this IP (not the IP-wide or
 * any-IP counts: a correct guess must not reset an attacker's budget elsewhere).
 * @param {import('@cloudflare/workers-types').D1Database} db @param {Array<{ key: string, max: number }>} keys
 */
export async function clearAuthFailures(db, keys) {
  const own = keys.filter((k) => k.max === RATE_LIMIT_MAX);
  if (own.length) await db.batch(own.map(({ key }) => db.prepare('DELETE FROM auth_failures WHERE key = ?').bind(key)));
}
