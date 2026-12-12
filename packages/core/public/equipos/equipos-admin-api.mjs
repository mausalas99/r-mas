/** Admin API client for equipos mobile dashboard. */

import { bearerHeaders } from '../lib/equipos/equipos-http-headers.mjs';

const ADMIN_KEY_KEY = 'rpc-equipos-admin-key-session';

export const EQUIPOS_ADMIN_HISTORY_DAYS = 14;
export const EQUIPOS_ADMIN_PAGE_SIZE = 25;

/** @param {string} s */
export function normalizeAdminKey(s) {
  return String(s || '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
}

export function getEquiposAdminKey() {
  return sessionStorage.getItem(ADMIN_KEY_KEY) || '';
}

/** @param {string} key */
export function setEquiposAdminKey(key) {
  const k = normalizeAdminKey(key);
  if (k) sessionStorage.setItem(ADMIN_KEY_KEY, k);
  else sessionStorage.removeItem(ADMIN_KEY_KEY);
}

export function clearEquiposAdminKey() {
  sessionStorage.removeItem(ADMIN_KEY_KEY);
}

export function isEquiposAdminUnlocked() {
  return !!getEquiposAdminKey();
}

/** @param {object} data */
function adminApiError(data, fallback) {
  const code = data.error || '';
  let message = data.message || fallback;
  if (code === 'admin_invalid') {
    message = 'Clave de administrador incorrecta. Debe coincidir con EQUIPOS_ADMIN_KEY del worker.';
  } else if (code === 'admin_not_configured') {
    message = 'El worker no tiene clave admin configurada (wrangler secret put EQUIPOS_ADMIN_KEY).';
  } else if (code === 'admin_required') {
    message = 'Se requiere clave de administrador.';
  }
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * @param {string} apiBase
 * @param {string} token
 * @param {string} path
 * @param {{ method?: string, body?: object, query?: Record<string, string|number> }} [opts]
 */
export async function equiposAdminFetch(apiBase, token, path, opts = {}) {
  const adminKey = normalizeAdminKey(getEquiposAdminKey());
  if (!adminKey) {
    const err = new Error('Falta clave de administrador.');
    err.code = 'admin_required';
    throw err;
  }
  // Secrets go in headers only: a URL ends up in server logs, proxies and browser history.
  const u = new URL(`${apiBase}/api/equipos/v1${path}`);
  for (const [k, v] of Object.entries(opts.query || {})) {
    if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  }
  const headers = {
    'Content-Type': 'application/json',
    'X-Equipos-Admin-Key': adminKey,
  };
  if (token) Object.assign(headers, bearerHeaders(token));
  const res = await fetch(u.toString(), {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify({ ...opts.body, adminKey }) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw adminApiError(data, 'Error de red.');
  return data;
}

/**
 * @param {string} apiBase
 * @param {string} token
 * @param {string} photoId
 */
export function equiposAdminPhotoUrl(apiBase, photoId) {
  if (!photoId) return '';
  return `${apiBase}/api/equipos/v1/photos/${encodeURIComponent(photoId)}`;
}

/**
 * Loads a photo with the token and admin key in headers, never in the URL (an <img src>
 * URL lands in server logs, proxies and history), and returns a local blob: URL for it.
 * @param {string} apiBase @param {string} token @param {string} photoId
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<string>} '' when the photo cannot be loaded
 */
export async function fetchEquiposPhotoObjectUrl(apiBase, token, photoId, fetchImpl = fetch) {
  const url = equiposAdminPhotoUrl(apiBase, photoId);
  if (!url) return '';
  const adminKey = normalizeAdminKey(getEquiposAdminKey());
  const headers = { ...(token ? bearerHeaders(token) : {}), ...(adminKey ? { 'X-Equipos-Admin-Key': adminKey } : {}) };
  try {
    const res = await fetchImpl(url, { headers });
    if (!res.ok) return '';
    return URL.createObjectURL(await res.blob());
  } catch {
    return '';
  }
}

/** @param {string} apiBase @param {string} token @param {string} adminKey */
export async function verifyEquiposAdminKey(apiBase, token, adminKey) {
  const key = normalizeAdminKey(adminKey);
  if (!key) {
    const err = new Error('Escribe la clave admin.');
    err.code = 'admin_required';
    throw err;
  }
  const u = new URL(`${apiBase}/api/equipos/v1/admin/verify`);
  const res = await fetch(u.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Equipos-Admin-Key': key,
      ...bearerHeaders(token || ''),
    },
    body: JSON.stringify({ adminKey: key }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw adminApiError(data, 'Clave incorrecta.');
  return data;
}
