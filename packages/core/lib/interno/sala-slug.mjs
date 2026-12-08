import { CLINICAL_SALA_VALUES, clinicalSalaRoomSlug } from '../clinical-salas.mjs';

/** Short forms in old interno links. */
const SHORT_SLUGS = { '1': 'sala-1', '2': 'sala-2', 'e': 'sala-e' };

/** Active ward whose Nube room slug is `slug` ('' when none). @param {string} slug */
export function salaFromSlug(slug) {
  const raw = String(slug || '').trim().toLowerCase();
  const s = SHORT_SLUGS[raw] || raw;
  if (!s) return '';
  return CLINICAL_SALA_VALUES.find((sala) => clinicalSalaRoomSlug(sala) === s) || '';
}

/** @param {string} sala */
export function slugFromSala(sala) {
  return clinicalSalaRoomSlug(sala);
}
