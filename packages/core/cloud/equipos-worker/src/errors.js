// One class for the worker and the shared queue rules in lib/equipos: the route maps only
// EquiposError to its status, so a second class made the queue gate's refusals 500s.
import { EquiposError } from '../../../lib/equipos/equipos-errors.mjs';

export { EquiposError };

/** @param {EquiposError|Error} err */
export function equiposErrorStatus(err) {
  const code = err?.code || 'error';
  if (code === 'not_available' || code === 'not_in_use' || code === 'not_holder') return 409;
  if (code === 'not_in_queue' || code === 'not_next_in_queue') return 409;
  if (
    code === 'invalid_token' ||
    code === 'auth_required' ||
    code === 'admin_required' ||
    code === 'admin_invalid' ||
    code === 'admin_not_configured' ||
    code === 'device_key_mismatch'
  ) {
    return 403;
  }
  return 400;
}

/** @param {EquiposError|Error} err */
export function jsonEquiposError(err) {
  return {
    error: err?.code || 'error',
    message: err?.message || 'Error en equipos.',
  };
}
