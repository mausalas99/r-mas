/**
 * Clinical session helpers for Conexión / Nube (formerly features/lan/panel-clinical-context).
 */
import { readRpcSettings } from '../../clinical-settings.mjs';
import { clinicalSessionContext } from '../../clinical-access-runtime.mjs';

export function getClinicalSettings() {
  try {
    return readRpcSettings();
  } catch {
    return {};
  }
}

export function getUserSala() {
  let fromSettings = '';
  let fromUser = '';
  try {
    const s = getClinicalSettings();
    fromSettings = String(s.clinicalSala || '').trim();
  } catch {
    /* ignore */
  }
  try {
    const user = typeof clinicalSessionContext !== 'undefined' ? clinicalSessionContext.user : null;
    fromUser = String(user && user.sala ? user.sala : '').trim();
  } catch {
    /* ignore */
  }
  if (fromUser) return fromUser;
  return fromSettings;
}
