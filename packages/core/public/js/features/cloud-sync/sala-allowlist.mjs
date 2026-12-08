import { CLINICAL_SALA_VALUES, isCloudSala, normalizeCloudSala } from '../../../../lib/clinical-salas.mjs';
import { clinicalWardLabel } from '../../../../lib/clinical-scope/shared.mjs';
// Same boot chunk as clinico-access and clinical-scope (app-boot-imports chunk budget).
import '../../clinico-access.mjs';

/**
 * Wards with a Nube room: the live list from Ajustes › Servicio (same array as
 * CLINICAL_SALA_VALUES). The sync Worker shares these rules and reads its list from D1.
 */
export const CLOUD_SALAS = CLINICAL_SALA_VALUES;
export { normalizeCloudSala, isCloudSala };

/**
 * Ward label for Conexión chrome (UI).
 * @param {unknown} clinicalRaw — from settings / session
 * @param {unknown} [roomSala] — room.sala from API
 * @returns {string}
 */
export function displayCloudSalaLabel(clinicalRaw, roomSala) {
  const clinical = String(clinicalRaw || '').trim();
  if (clinical) {
    const n = normalizeCloudSala(clinical);
    if (CLOUD_SALAS.includes(n)) return clinicalWardLabel(n);
    return clinical;
  }
  const room = String(roomSala || '').trim();
  return room || '—';
}
