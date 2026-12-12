/* global crypto, TextEncoder */
/**
 * Per-phone key for queue spots and checkouts. Names are typed by hand, so anyone could
 * type a colleague's name and leave their spot or return their device. The phone makes a
 * random key on first use and sends it with each action; the server keeps its SHA-256.
 * A spot or checkout made before keys existed has no row here and keeps the old
 * name-only check, so nobody is locked out by the upgrade.
 */
import { EquiposError } from './errors.js';

const KEY_RE = /^[A-Za-z0-9_-]{22,128}$/;

/** @param {unknown} raw @returns {string} a well-formed key, or '' */
export function normalizeDeviceKey(raw) {
  const s = String(raw ?? '').trim();
  return KEY_RE.test(s) ? s : '';
}

/** @param {string} key */
export async function hashDeviceKey(key) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Whether `rawKey` may act on (kind, ref): yes when no key was stored for it.
 * @param {import('@cloudflare/workers-types').D1Database} db
 * @param {'waitlist'|'holder'} kind @param {string} ref @param {unknown} rawKey
 */
export async function deviceKeyAllows(db, kind, ref, rawKey) {
  const row = await db
    .prepare('SELECT key_hash FROM equipos_device_keys WHERE kind = ? AND ref = ?')
    .bind(kind, ref)
    .first();
  if (!row) return true;
  const key = normalizeDeviceKey(rawKey);
  if (!key) return false;
  return (await hashDeviceKey(key)) === row.key_hash;
}

/** Throws device_key_mismatch unless allowed. */
export async function assertDeviceKey(db, kind, ref, rawKey) {
  if (await deviceKeyAllows(db, kind, ref, rawKey)) return;
  throw new EquiposError(
    'device_key_mismatch',
    'Solo el teléfono que lo registró (o el administrador) puede hacer esto.'
  );
}

/** Stores the key for (kind, ref); a missing or malformed key stores nothing. */
export async function setDeviceKey(db, kind, ref, rawKey) {
  const key = normalizeDeviceKey(rawKey);
  if (!key) {
    await clearDeviceKey(db, kind, ref);
    return;
  }
  await db
    .prepare(
      `INSERT OR REPLACE INTO equipos_device_keys (kind, ref, key_hash, created_at) VALUES (?, ?, ?, ?)`
    )
    .bind(kind, ref, await hashDeviceKey(key), new Date().toISOString())
    .run();
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {'waitlist'|'holder'} kind @param {string} ref */
export async function clearDeviceKey(db, kind, ref) {
  await db.prepare('DELETE FROM equipos_device_keys WHERE kind = ? AND ref = ?').bind(kind, ref).run();
}

/** Drops keys of queue spots that no longer exist. */
export async function pruneWaitlistKeys(db) {
  await db
    .prepare(
      `DELETE FROM equipos_device_keys
       WHERE kind = 'waitlist' AND ref NOT IN (SELECT id FROM equipos_waitlist)`
    )
    .run();
}
