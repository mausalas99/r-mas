import { clinicalWardLabel, setClinicalWardLabels } from './clinical-scope/shared.mjs';

/**
 * Active clinical ward ids (registration, teams, LAN/Nube rooms). Starts as the
 * code seed below; applyClinicalWardConfig() replaces the items in place with the
 * list from Ajustes › Servicio, so every importer sees the live list.
 */
export const CLINICAL_SALA_VALUES = [
  'Sala 1',
  'Sala 2',
  'Sala E',
  'Torre HU',
  'Área A/Pensionistas',
  'Interconsultas',
  'UX',
  'Eme',
  'UCI',
  'PostQx',
  'Subespecialidad',
];

/** Non-IM rotation salas: one Nube room each, all on team service 'Rotación'. Live, like CLINICAL_SALA_VALUES. */
export const ROTACION_SALA_SLUGS = {
  'UCI': 'rotacion-uci',
  'PostQx': 'rotacion-postqx',
  'Subespecialidad': 'rotacion-sub',
};

/** Code seed: the ward list before anyone edits it in Ajustes. */
const SEED_SALAS = Object.freeze([...CLINICAL_SALA_VALUES]);
const SEED_ROTACION_SLUGS = Object.freeze({ ...ROTACION_SALA_SLUGS });

/** @typedef {{ id: string, label: string, kind: 'sala'|'aparte'|'rotacion', slug: string, retired: boolean }} ClinicalWard */

/** @type {Map<string, ClinicalWard>} */
let wardsById = new Map();
let serviceName = '';

/** @returns {ClinicalWard[]} the code seed as ward records (kind and Nube room as today). */
export function clinicalSeedWards() {
  return SEED_SALAS.map((id) => ({
    id,
    label: id,
    kind: SEED_ROTACION_SLUGS[id] ? 'rotacion' : legacyServiceForSala(id) === 'Sala' ? 'sala' : 'aparte',
    slug: legacyRoomSlug(id),
    retired: false,
  }));
}

/**
 * Make a normalized service config live in this process (see lib/clinical-ward-config.mjs).
 * @param {{ serviceName?: string, wards: ClinicalWard[] }} config
 */
export function applyClinicalWardConfig(config) {
  const wards = Array.isArray(config?.wards) ? config.wards : [];
  wardsById = new Map(wards.map((w) => [w.id, w]));
  const active = wards.filter((w) => !w.retired);
  CLINICAL_SALA_VALUES.splice(0, CLINICAL_SALA_VALUES.length, ...active.map((w) => w.id));
  for (const key of Object.keys(ROTACION_SALA_SLUGS)) delete ROTACION_SALA_SLUGS[key];
  for (const w of active) if (w.kind === 'rotacion') ROTACION_SALA_SLUGS[w.id] = w.slug;
  serviceName = String(config?.serviceName || '').trim();
  setClinicalWardLabels(Object.fromEntries(wards.map((w) => [w.id, w.label])));
}

/** @param {string} id @returns {ClinicalWard|null} */
export function clinicalWard(id) {
  return wardsById.get(String(id || '').trim()) || null;
}

/** Service name from Ajustes › Servicio ('' when not set). */
export function clinicalServiceName() {
  return serviceName;
}

/**
 * Column constraint for a sala column. Empty in R+ core: the ward list lives in
 * app_meta 'service_config' (Ajustes › Servicio), so the DB no longer pins it (v32).
 * HF and Neumo keep their own fork of this file with a fixed CHECK.
 */
export function clinicalSalaSqlCheck() {
  return '';
}

/** @param {unknown} value */
function normalizeSalaKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** @param {string} sala */
export function clinicalServiceForSala(sala) {
  const ward = clinicalWard(sala);
  return ward ? wardTeamService(ward) : legacyServiceForSala(sala);
}

/** Team service a ward's teams get: 'Sala' (R1 first/second line), 'Rotación', or the ward's own id (shared ABCD). */
export function wardTeamService(ward) {
  return ward.kind === 'sala' ? 'Sala' : ward.kind === 'rotacion' ? 'Rotación' : ward.id;
}

/** @param {string} sala */
function legacyServiceForSala(sala) {
  const key = normalizeSalaKey(sala);
  if (key === 'torre' || key === 'torre hu') return 'Torre HU';
  if (key === 'area a/pensionistas') return 'Área A/Pensionistas';
  if (key === 'interconsultas') return 'Interconsultas';
  if (key === 'ux') return 'UX';
  if (key === 'eme' || key === 'emergencias' || key === 'urgent care') return 'Eme';
  if (key === 'rotacion' || key.startsWith('rotacion ') || ['uci', 'postqx', 'subespecialidad'].includes(key)) return 'Rotación';
  if (key === 'sala 1' || key === 'sala 2' || key === 'sala e') return 'Sala';
  return '';
}

/** Torre HU / Área A / Rotación use shared ABCD — no Sala R1 primera/segunda línea. */
export function clinicalSalaUsesAbcOnlyRotation(sala) {
  const mapped = clinicalServiceForSala(sala);
  return mapped !== '' && mapped !== 'Sala';
}

/** @param {string} sala */
export function clinicalSalaRoomSlug(sala) {
  return clinicalWard(sala)?.slug || legacyRoomSlug(sala);
}

/** @param {string} sala */
function legacyRoomSlug(sala) {
  const s = String(sala || '').trim();
  if (s === 'Sala 1') return 'sala-1';
  if (s === 'Sala 2') return 'sala-2';
  if (s === 'Sala E') return 'sala-e';
  if (s === 'Torre HU') return 'torre-hu';
  if (s === 'Área A/Pensionistas') return 'area-a-pensionistas';
  if (s === 'Interconsultas') return 'interconsultas';
  if (s === 'UX') return 'ux';
  if (s === 'Eme') return 'eme';
  if (SEED_ROTACION_SLUGS[s]) return SEED_ROTACION_SLUGS[s];
  return '';
}

const foldName = (v) => String(v || '').trim().toLocaleLowerCase('es').normalize('NFD').replace(/\p{M}/gu, '');
const LEGACY_ROTACION_KEYS = { uci: 'UCI', postqx: 'PostQx', sub: 'Subespecialidad', subespecialidad: 'Subespecialidad' };

/**
 * Ward id for a Nube sala name: the id itself, a ward's shown name, or an old
 * short form ("sala1", "torre", "rotación uci"). Unknown input comes back trimmed.
 * Core only (app Nube panel and sync Worker); HF/Neumo keep their own.
 * @param {unknown} raw
 */
export function normalizeCloudSala(raw) {
  const s = String(raw || '').trim();
  if (CLINICAL_SALA_VALUES.includes(s)) return s;
  const byName = CLINICAL_SALA_VALUES.find((id) => foldName(clinicalWardLabel(id)) === foldName(s));
  if (byName) return byName;
  const key = foldName(s);
  const salaUnit = key.match(/^sala\s*([12e])$/);
  if (salaUnit) return `Sala ${salaUnit[1] === 'e' ? 'E' : salaUnit[1]}`;
  if (key === 'torre' || key === 'torre hu' || key === 'torre-hu' || key === 'torrehu') return 'Torre HU';
  if (key.includes('interconsult')) return 'Interconsultas';
  if (key === 'ux') return 'UX';
  if (key === 'eme') return 'Eme';
  if (key.includes('area a') || key.includes('pension')) return 'Área A/Pensionistas';
  const rot = key.match(/^(?:rotacion\s+)?(uci|postqx|sub|subespecialidad)$/);
  if (rot) return LEGACY_ROTACION_KEYS[rot[1]];
  return s;
}

/** @param {unknown} raw */
export function isCloudSala(raw) {
  return CLINICAL_SALA_VALUES.includes(normalizeCloudSala(raw));
}
