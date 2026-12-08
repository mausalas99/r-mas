import { CLINICAL_SALA_VALUES, clinicalSalaRoomSlug } from '../../../../lib/clinical-salas.mjs';
import { normalizeCloudSala, isCloudSala } from '../sala-allowlist.js';

// Short aliases used in legacy QR/bookmarks.
const SHORT_SLUGS = { 1: 'Sala 1', 2: 'Sala 2', e: 'Sala E' };

/** @param {unknown} slug */
export function salaFromSlug(slug) {
  const key = String(slug || '').trim().toLocaleLowerCase('es');
  if (!key) return '';
  // Read the live list on each call: the Worker loads it from D1 after start.
  return CLINICAL_SALA_VALUES.find((sala) => clinicalSalaRoomSlug(sala) === key) || SHORT_SLUGS[key] || '';
}

/** @param {unknown} raw */
export function normalizeInternoSala(raw) {
  const normalized = normalizeCloudSala(raw);
  return isCloudSala(normalized) ? normalized : '';
}

/** @param {unknown} sala */
export function slugFromSala(sala) {
  return clinicalSalaRoomSlug(String(sala || '').trim());
}

export { CLINICAL_SALA_VALUES };
