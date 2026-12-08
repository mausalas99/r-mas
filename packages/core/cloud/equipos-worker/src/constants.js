export const EQUIPOS_DEVICE_TYPES = ['lumify', 'ekg', 'ultrasound'];

/** Code seed: the ward list before Ajustes › Servicio sends one (D1 equipos_rotaciones, schema/003). */
const SEED_ROTACIONES = Object.freeze([
  'Sala 1',
  'Sala 2',
  'Sala E',
  'Torre HU',
  'Área A/Pensionistas',
  'Interconsultas',
  'UX',
  'Eme',
]);

/** Live ward ids (items replaced in place when the D1 list loads). */
export const EQUIPOS_ROTACIONES = [...SEED_ROTACIONES];
/** @type {Map<string, string>} ward id → shown name */
const rotacionLabels = new Map();
const RELOAD_MS = 60_000;
let loadedAt = -Infinity;

/** @param {{ id: string, label?: string }[]} list */
function applyRotaciones(list) {
  EQUIPOS_ROTACIONES.splice(0, EQUIPOS_ROTACIONES.length, ...list.map((r) => r.id));
  rotacionLabels.clear();
  for (const r of list) if (r.label && r.label !== r.id) rotacionLabels.set(r.id, r.label);
}

export function resetEquiposRotaciones() {
  applyRotaciones(SEED_ROTACIONES.map((id) => ({ id })));
  loadedAt = -Infinity;
}

/** @returns {{ id: string, label: string }[]} for the device page picker */
export function equiposRotacionLabels() {
  return EQUIPOS_ROTACIONES.map((id) => ({ id, label: rotacionLabels.get(id) || id }));
}

/**
 * Validate a ward list from the admin route: 1–60 unique ids, 1–60 characters each.
 * @param {unknown} raw
 * @returns {{ id: string, label: string }[] | null}
 */
export function parseEquiposRotaciones(raw) {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 60) return null;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const id = String(item?.id ?? '').trim();
    const label = String(item?.label ?? '').trim() || id;
    if (!id || id.length > 60 || label.length > 60 || seen.has(id)) return null;
    seen.add(id);
    out.push({ id, label });
  }
  return out;
}

/**
 * Make the D1 ward list live in this isolate. Reads D1 at most once a minute;
 * a missing table or an empty one keeps the current list.
 * @param {import('@cloudflare/workers-types').D1Database | undefined} db
 */
export async function loadEquiposRotaciones(db, now = Date.now()) {
  if (!db || now - loadedAt < RELOAD_MS) return;
  loadedAt = now;
  try {
    const { results } = await db.prepare('SELECT name, label FROM equipos_rotaciones ORDER BY position').all();
    const list = parseEquiposRotaciones((results || []).map((r) => ({ id: r.name, label: r.label })));
    if (list) applyRotaciones(list);
  } catch (err) {
    console.warn('equipos ward list not loaded', err && err.message ? String(err.message) : 'error');
  }
}

/**
 * Replace the stored ward list (admin route). Old holders and reports keep their text.
 * @param {import('@cloudflare/workers-types').D1Database} db @param {{ id: string, label: string }[]} list
 */
export async function saveEquiposRotaciones(db, list) {
  const insert = 'INSERT INTO equipos_rotaciones (name, label, position) VALUES (?, ?, ?)';
  await db.batch([
    db.prepare('DELETE FROM equipos_rotaciones'),
    ...list.map((r, i) => db.prepare(insert).bind(r.id, r.label, i)),
  ]);
  applyRotaciones(list);
  loadedAt = Date.now();
}

/** @param {string} deviceType */
export function normalizeEquiposDeviceType(deviceType) {
  const d = String(deviceType || '').trim().toLocaleLowerCase('es');
  return EQUIPOS_DEVICE_TYPES.includes(d) ? d : '';
}

/** @param {string} rotation */
export function normalizeEquiposRotation(rotation) {
  const r = String(rotation || '').trim();
  return EQUIPOS_ROTACIONES.includes(r) ? r : '';
}

/** @param {string} name */
export function normalizeReporterName(name) {
  const n = String(name || '').trim();
  if (n.length < 2 || n.length > 80) return '';
  return n;
}

export function newEquiposId() {
  return crypto.randomUUID();
}

export const EQUIPOS_PHOTO_RETENTION_DAYS = 14;
export const MAX_PHOTO_BYTES = 1024 * 1024;

/** @param {number} [nowMs] */
export function equiposPhotoRetentionCutoffIso(nowMs = Date.now()) {
  const ms = EQUIPOS_PHOTO_RETENTION_DAYS * 24 * 60 * 60 * 1000;
  return new Date(nowMs - ms).toISOString();
}
