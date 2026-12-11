/**
 * Admin PIN of the service, on the Nube server (docs/core/33-server-admin-pin.md, Contract).
 * One PIN row in D1. Wrong tries are counted per session user in admin_pin_events,
 * written before the count so parallel tries cannot pass the limit. Never logs the PIN.
 */
import { SyncError } from './errors.js';
import { ADMIN_ROLES } from './admin-roles.js';
import { hashPassword, verifyPassword } from './password.js';
import { assertApproved } from './sala-requests.js';
import { userFromAuthHeader } from './session.js';

const MAX_WRONG = 5;
const WINDOW_MS = 15 * 60 * 1000;
const PIN_MIN = 6;
const PIN_MAX = 64;
const NO_PIN = 'Falta crear el PIN del servicio.';

/** @param {unknown} raw */
function cleanPin(raw) {
  const pin = String(raw ?? '').trim();
  if (pin.length < PIN_MIN || pin.length > PIN_MAX) {
    throw new SyncError('invalid_request', `El PIN debe tener de ${PIN_MIN} a ${PIN_MAX} caracteres.`);
  }
  return pin;
}

/** Signed-in, enabled, approved user, or a 403. @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
export async function requirePinUser(db, request) {
  const user = await userFromAuthHeader(db, request);
  if (!user) throw new SyncError('auth_required', 'Inicia sesión en Nube.');
  if (Number(user.disabled) !== 0) throw new SyncError('forbidden', 'Cuenta desactivada.');
  assertApproved(user);
  return user;
}

/** @param {import('@cloudflare/workers-types').D1Database} db */
export async function readAdminPin(db) {
  return db.prepare('SELECT salt, hash, iterations, version, updated_at FROM admin_pin WHERE id = 1').first();
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId @param {string} action @param {number} ok */
async function logEvent(db, userId, action, ok) {
  const row = await db
    .prepare('INSERT INTO admin_pin_events (at, user_id, action, ok) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(new Date().toISOString(), userId, action, ok)
    .first();
  console.log('admin-pin', action, userId, ok);
  return Number(row?.id ?? 0);
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {number} eventId @param {number} ok */
async function markEvent(db, eventId, ok) {
  if (eventId) await db.prepare('UPDATE admin_pin_events SET ok = ? WHERE id = ?').bind(ok, eventId).run();
}

/**
 * Checks a PIN for one user, with the per-user lock. The try is written (ok = 0) before
 * the count, then marked 1 (good) or 2 (blocked). Throws 409 with no PIN row, 429 when locked.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {string} userId @param {string} action @param {string} pin
 * @returns {Promise<{ ok: boolean, row: any }>}
 */
export async function checkAdminPin(db, userId, action, pin) {
  const row = await readAdminPin(db);
  if (!row) throw new SyncError('conflict', NO_PIN);
  const eventId = await logEvent(db, userId, action, 0);
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  // Reset point: the last GOOD PIN try (ids, not timestamps: two rows can share a ms).
  // A set_first event or a blocked (ok = 2) row never resets it.
  const wrong = await db
    .prepare(
      `SELECT COUNT(*) AS n, MIN(at) AS first FROM admin_pin_events
       WHERE user_id = ? AND ok = 0 AND at >= ?
         AND id > COALESCE((SELECT MAX(id) FROM admin_pin_events
                            WHERE user_id = ? AND ok = 1 AND action IN ('verify', 'change', 'service_config')), 0)`
    )
    .bind(userId, since, userId)
    .first();
  if (Number(wrong?.n ?? 0) > MAX_WRONG) {
    await markEvent(db, eventId, 2);
    const err = new SyncError('rate_limited', 'Demasiados intentos. Espera 15 minutos.');
    const waitMs = Date.parse(String(wrong.first)) + WINDOW_MS - Date.now();
    /** @type {any} */ (err).retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
    throw err;
  }
  // Always the row's own count: verifyPassword defaults to the legacy one.
  const ok = await verifyPassword(pin, row.salt, row.hash, Number(row.iterations));
  if (ok) await markEvent(db, eventId, 1);
  return { ok, row };
}

/** @param {Request} request */
async function body(request) {
  try {
    return (await request.json()) || {};
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
}

/**
 * @param {Request} request @param {{ DB?: import('@cloudflare/workers-types').D1Database }} env
 * @param {string} subpath e.g. "/status"
 */
export async function handleAdminPin(request, env, subpath) {
  const db = env.DB;
  if (!db) throw new SyncError('error', 'Base de datos no configurada.');
  const user = await requirePinUser(db, request);
  const userId = String(user.id);
  const method = request.method;

  if (subpath === '/status' && method === 'GET') {
    const row = await readAdminPin(db);
    return Response.json({ set: !!row, version: row ? Number(row.version) : null, updatedAt: row?.updated_at ?? null });
  }

  if (subpath === '/verify' && method === 'POST') {
    const pin = cleanPin((await body(request)).pin);
    const { ok } = await checkAdminPin(db, userId, 'verify', pin);
    return Response.json({ ok });
  }

  if (subpath === '/set-first' && method === 'POST') {
    const pin = cleanPin((await body(request)).pin);
    if (!ADMIN_ROLES.has(String(user.role || ''))) {
      await logEvent(db, userId, 'set_first', 2);
      throw new SyncError('forbidden', 'Solo una cuenta Nube con rol admin puede crear el PIN.');
    }
    const { salt, hash, iterations } = await hashPassword(pin);
    try {
      await db
        .prepare(
          `INSERT INTO admin_pin (id, salt, hash, iterations, version, set_by, updated_at)
           VALUES (1, ?, ?, ?, 1, ?, ?)`
        )
        .bind(salt, hash, iterations, userId, new Date().toISOString())
        .run();
    } catch (err) {
      // Only the one-row key conflict means "already set"; any other D1 error stays an error.
      if (!/UNIQUE|PRIMARY KEY|constraint/i.test(String(err?.message ?? err))) throw err;
      await logEvent(db, userId, 'set_first', 2);
      throw new SyncError('conflict', 'El PIN del servicio ya existe.');
    }
    await logEvent(db, userId, 'set_first', 1);
    return Response.json({ ok: true, version: 1 });
  }

  if (subpath === '/change' && method === 'POST') {
    const input = await body(request);
    const next = cleanPin(input.next);
    const current = String(input.current ?? '').trim();
    const { ok, row } = await checkAdminPin(db, userId, 'change', current);
    if (!ok) throw new SyncError('forbidden', 'PIN actual incorrecto.');
    const { salt, hash, iterations } = await hashPassword(next);
    const version = Number(row.version);
    const res = await db
      .prepare(
        `UPDATE admin_pin SET salt = ?, hash = ?, iterations = ?, version = version + 1, set_by = ?, updated_at = ?
         WHERE id = 1 AND version = ?`
      )
      .bind(salt, hash, iterations, userId, new Date().toISOString(), version)
      .run();
    if (Number(res.meta?.changes ?? 0) !== 1) {
      throw new SyncError('conflict', 'El PIN cambió en otra computadora. Intenta de nuevo.');
    }
    return Response.json({ ok: true, version: version + 1 });
  }

  throw new SyncError('not_found', 'Ruta no encontrada.');
}

/**
 * PUT /admin/service-config: once a PIN row exists, the caller also sends X-Admin-Pin.
 * Same check and counter as /verify. No row → nothing to check.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request
 */
export async function assertServiceConfigPin(db, request) {
  if (!(await readAdminPin(db))) return;
  const user = await userFromAuthHeader(db, request);
  if (!user) throw new SyncError('forbidden', 'Inicia sesión en Nube para usar el PIN.');
  const pin = String(request.headers.get('X-Admin-Pin') ?? '').trim();
  const { ok } = await checkAdminPin(db, String(user.id), 'service_config', pin);
  if (!ok) throw new SyncError('forbidden', 'PIN de administrador incorrecto.');
}
