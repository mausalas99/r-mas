import {
  CLINICAL_SALA_VALUES,
  applyClinicalWardConfig,
  isCloudSala,
  normalizeCloudSala,
} from '../../../lib/clinical-salas.mjs';
import { defaultServiceConfig, normalizeServiceConfig } from '../../../lib/clinical-ward-config.mjs';

/**
 * Wards with a Nube room. Same live list and name rules as the app; the list
 * itself comes from D1 `service_config` (schema/017), written from Ajustes ›
 * Servicio through PUT /admin/service-config. No row yet → the code seed.
 */
export const CLOUD_SALAS = CLINICAL_SALA_VALUES;
export { normalizeCloudSala, isCloudSala };

const RELOAD_MS = 60_000;
let loadedAt = -Infinity;

/** @param {import('@cloudflare/workers-types').D1Database} db */
async function readStored(db) {
  const row = await db.prepare('SELECT config FROM service_config WHERE id = 1').first();
  if (!row?.config) return null;
  const checked = normalizeServiceConfig(JSON.parse(String(row.config)), defaultServiceConfig());
  return checked.ok ? checked.config : null;
}

/**
 * Make the D1 ward list live in this isolate. Reads D1 at most once a minute;
 * on any read error the current list stays (a Worker deployed before the D1
 * upgrade keeps working on the code seed).
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database }} env
 */
export async function loadCloudSalas(env, now = Date.now()) {
  if (!env?.DB || now - loadedAt < RELOAD_MS) return;
  loadedAt = now;
  try {
    const config = await readStored(env.DB);
    if (config) applyClinicalWardConfig(config);
  } catch (err) {
    console.warn('rplus-sync ward list not loaded', err && err.message ? String(err.message) : 'error');
  }
}

/**
 * GET / PUT /admin/service-config. The caller has already checked the admin user.
 * @param {Request} request
 * @param {{ DB: import('@cloudflare/workers-types').D1Database }} env
 */
export async function handleServiceConfigAdmin(request, env) {
  const db = env.DB;
  const base = (await readStored(db).catch(() => null)) || defaultServiceConfig();
  if (request.method === 'GET') return Response.json({ ok: true, config: base });
  /** @type {any} */
  let body = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const checked = normalizeServiceConfig(body?.config, base);
  if (!checked.ok) return Response.json({ error: 'invalid_config', message: checked.errors.join(' ') }, { status: 400 });
  await db
    .prepare(
      `INSERT INTO service_config (id, config, updated_at) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET config = excluded.config, updated_at = excluded.updated_at`
    )
    .bind(JSON.stringify(checked.config), new Date().toISOString())
    .run();
  applyClinicalWardConfig(checked.config);
  loadedAt = Date.now();
  return Response.json({ ok: true, config: checked.config });
}
