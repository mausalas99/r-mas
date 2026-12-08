/**
 * Ajustes › Servicio: the ward list, the service name and the rotation names,
 * as one plain config. Pure functions: the DB store (lib/db/service-config-store.mjs),
 * the settings screen and the export/import file all go through here.
 *
 * A ward's `id` is what stored rows hold (users.sala, teams.sala, patient.sala) and
 * never changes; `label` is the shown name. Seed wards keep today's text as id, so
 * a rename moves no data. `slug` names the ward's Nube room and never changes either.
 */
import { clinicalSeedWards } from './clinical-salas.mjs';

export const SERVICE_FILE_FORMAT = 'rplus-servicio';
export const WARD_KINDS = Object.freeze(['sala', 'aparte', 'rotacion']);
const MAX_TEXT = 60;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** @typedef {import('./clinical-salas.mjs').ClinicalWard} ClinicalWard */
/** @typedef {{ v: 1, serviceName: string, wards: ClinicalWard[] }} ServiceConfig */

/** @returns {ServiceConfig} */
export function defaultServiceConfig() {
  return { v: 1, serviceName: '', wards: clinicalSeedWards() };
}

const text = (v) => String(v ?? '').trim();
const fold = (v) => text(v).toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');

/** @param {string} value @param {Set<string>} taken */
export function slugifyWard(value, taken = new Set()) {
  const base = fold(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'sala';
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

/**
 * Add a ward. Its id is its first name; a clash with any id (active or retired) gets a number.
 * @param {ServiceConfig} config @param {{ label: string, kind?: string }} input
 * @returns {ServiceConfig}
 */
export function addWard(config, { label, kind = 'aparte' }) {
  const name = text(label);
  const ids = new Set(config.wards.map((w) => w.id));
  let id = name;
  for (let n = 2; ids.has(id); n += 1) id = `${name} ${n}`;
  const slugs = new Set(config.wards.map((w) => w.slug));
  const slug = kind === 'rotacion' ? slugifyWard(`rotacion-${name}`, slugs) : slugifyWard(name, slugs);
  return { ...config, wards: [...config.wards, { id, label: name, kind: WARD_KINDS.includes(kind) ? kind : 'aparte', slug, retired: false }] };
}

/**
 * Validate a config at a trust boundary (IPC save, file import).
 * `base` is the saved config: none of its wards may disappear or change room.
 * @param {unknown} raw @param {ServiceConfig} base
 * @returns {{ ok: true, config: ServiceConfig } | { ok: false, errors: string[] }}
 */
export function normalizeServiceConfig(raw, base) {
  const errors = [];
  const src = /** @type {any} */ (raw);
  if (!src || typeof src !== 'object' || !Array.isArray(src.wards)) return { ok: false, errors: ['Archivo o datos sin lista de salas.'] };
  const serviceName = text(src.serviceName).slice(0, 80);
  const wards = [];
  const ids = new Set();
  const slugs = new Set();
  const activeLabels = new Set();
  for (const w of src.wards) {
    const id = text(w?.id);
    const label = text(w?.label) || id;
    const kind = WARD_KINDS.includes(w?.kind) ? w.kind : null;
    const slug = text(w?.slug);
    const retired = w?.retired === true;
    if (!id || id.length > MAX_TEXT || label.length > MAX_TEXT) { errors.push(`Nombre vacío o muy largo: «${id || label}».`); continue; }
    if (ids.has(id)) { errors.push(`Sala repetida: «${id}».`); continue; }
    if (!kind) errors.push(`Tipo de guardia no válido en «${label}».`);
    if (!SLUG_RE.test(slug) || slugs.has(slug)) errors.push(`Clave de sala no válida o repetida en «${label}».`);
    if (!retired) {
      if (activeLabels.has(fold(label))) errors.push(`Dos salas se llaman «${label}».`);
      activeLabels.add(fold(label));
    }
    ids.add(id);
    slugs.add(slug);
    wards.push({ id, label, kind: kind || 'aparte', slug, retired });
  }
  for (const old of base?.wards || []) {
    const now = wards.find((w) => w.id === old.id);
    if (!now) errors.push(`Falta «${old.label}». Una sala se retira, no se borra.`);
    else if (now.slug !== old.slug) errors.push(`«${old.label}» no puede cambiar de clave.`);
  }
  if (!wards.some((w) => !w.retired && w.kind !== 'rotacion')) errors.push('El servicio necesita al menos una sala activa.');
  return errors.length ? { ok: false, errors } : { ok: true, config: { v: 1, serviceName, wards } };
}

/**
 * What a save changes, ward by ward.
 * @param {ServiceConfig} before @param {ServiceConfig} after
 * @returns {{ type: 'add'|'rename'|'retire'|'restore'|'kind'|'service', id: string, from?: string, to?: string }[]}
 */
export function diffServiceConfig(before, after) {
  const changes = [];
  if (text(before.serviceName) !== text(after.serviceName)) {
    changes.push({ type: 'service', id: '', from: text(before.serviceName), to: text(after.serviceName) });
  }
  const old = new Map(before.wards.map((w) => [w.id, w]));
  for (const w of after.wards) {
    const o = old.get(w.id);
    if (!o) { if (!w.retired) changes.push({ type: 'add', id: w.id, to: w.label }); continue; }
    if (o.label !== w.label) changes.push({ type: 'rename', id: w.id, from: o.label, to: w.label });
    if (!o.retired && w.retired) changes.push({ type: 'retire', id: w.id, from: w.label });
    if (o.retired && !w.retired) changes.push({ type: 'restore', id: w.id, to: w.label });
    if (o.kind !== w.kind) changes.push({ type: 'kind', id: w.id, from: o.kind, to: w.kind });
  }
  return changes;
}

/** @param {ServiceConfig} config @param {string} exportedAt */
export function serializeServiceFile(config, exportedAt) {
  const wards = config.wards.map(({ id, label, kind, slug, retired }) => ({ id, label, kind, slug, retired }));
  return JSON.stringify({ format: SERVICE_FILE_FORMAT, v: 1, exportedAt, serviceName: config.serviceName || '', wards }, null, 2);
}

/**
 * @param {string} raw
 * @returns {{ ok: true, file: { serviceName: string, wards: ClinicalWard[] } } | { ok: false, error: string }}
 */
export function parseServiceFile(raw) {
  let data;
  try {
    data = JSON.parse(String(raw));
  } catch {
    return { ok: false, error: 'El archivo no es un archivo de servicio de R+.' };
  }
  if (data?.format !== SERVICE_FILE_FORMAT || data?.v !== 1) return { ok: false, error: 'El archivo no es un archivo de servicio de R+.' };
  const checked = normalizeServiceConfig(data, { wards: [] });
  if (!checked.ok) return { ok: false, error: checked.errors.join(' ') };
  return { ok: true, file: { serviceName: checked.config.serviceName, wards: checked.config.wards } };
}

/**
 * Merge an imported file into the local config. The file wins for every ward it
 * names (by id); local rooms (slugs) never move. Wards only this computer has are
 * kept, or retired when `retireLocalOnly`.
 * @param {ServiceConfig} local @param {{ serviceName: string, wards: ClinicalWard[] }} file
 * @param {{ retireLocalOnly?: boolean }} [opts]
 */
export function mergeServiceFile(local, file, opts = {}) {
  const fromFile = new Map(file.wards.map((w) => [w.id, w]));
  const localIds = new Set(local.wards.map((w) => w.id));
  const localOnly = [];
  const wards = local.wards.map((w) => {
    const f = fromFile.get(w.id);
    if (f) return { ...w, label: f.label, kind: f.kind, retired: f.retired };
    if (!w.retired) localOnly.push(w.id);
    return opts.retireLocalOnly ? { ...w, retired: true } : w;
  });
  const slugs = new Set(wards.map((w) => w.slug));
  for (const f of file.wards) {
    if (localIds.has(f.id)) continue;
    const slug = slugs.has(f.slug) ? slugifyWard(f.slug, slugs) : f.slug;
    slugs.add(slug);
    wards.push({ ...f, slug });
  }
  return { config: { v: 1, serviceName: file.serviceName, wards }, localOnly };
}
