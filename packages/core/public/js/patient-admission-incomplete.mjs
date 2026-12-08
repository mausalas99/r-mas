/**
 * Paciente en censo con alta incompleta (falta ubicación / servicio para censo).
 */
import { isModeSala } from './mode-features.mjs';

/**
 * @param {object | null | undefined} patient
 * @param {object | null | undefined} [settings]
 */
export function isPatientAdmissionIncomplete(patient, settings) {
  if (!patient || patient.isDemo || patient.archived) return false;
  var cuarto = String(patient.cuarto || '').trim();
  var cama = String(patient.cama || '').trim();
  var servicio = String(patient.servicio || '').trim();
  var area = String(patient.area || '').trim();
  if (!cuarto || !cama) return true;
  if (!servicio) return true;
  if (!isModeSala(settings) && !area) return true;
  return false;
}
