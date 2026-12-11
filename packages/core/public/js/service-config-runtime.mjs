/**
 * Ajustes › Servicio in the renderer: load the saved ward list after unlock and
 * make it live before the first render (CLINICAL_SALA_VALUES, labels, rooms,
 * team services). Fires `rpc-service-config-changed` so open views redraw.
 */
import { applyClinicalWardConfig, wardTeamService } from '../../lib/clinical-salas.mjs';
import { CLINICAL_TEAM_SERVICES } from './features/clinical-teams/shared.mjs';

/** @type {{ config: import('../../lib/clinical-ward-config.mjs').ServiceConfig, usage: Record<string, { users: number, teams: number }>, adminCodeSet: boolean } | null} */
let last = null;

/** @param {import('../../lib/clinical-ward-config.mjs').ServiceConfig} config */
export function applyServiceConfigInRenderer(config) {
  applyClinicalWardConfig(config);
  const active = config.wards.filter((w) => !w.retired && w.kind === 'aparte').map(wardTeamService);
  CLINICAL_TEAM_SERVICES.splice(0, CLINICAL_TEAM_SERVICES.length, 'Sala', ...active, 'Rotación');
}

/** @param {typeof last} result */
export function publishServiceConfig(result) {
  last = result;
  applyServiceConfigInRenderer(result.config);
  if (typeof document !== 'undefined') document.dispatchEvent(new CustomEvent('rpc-service-config-changed', { detail: result }));
}

/** Last config read from the DB (null before unlock). */
export function currentServiceConfig() {
  return last;
}

export async function loadServiceConfig() {
  const api = typeof window !== 'undefined' ? window.electronAPI : null;
  if (!api?.dbServiceConfigGet) return null;
  try {
    const res = await api.dbServiceConfigGet();
    if (res?.ok) publishServiceConfig(res);
    return res;
  } catch (err) {
    console.warn('[R+] Ajustes de servicio:', err?.message);
    return null;
  }
}

/**
 * Wards the equipos device page offers: active, not a rotation (same rule as its old code list).
 * @param {import('../../lib/clinical-ward-config.mjs').ServiceConfig} config
 */
export function equiposWardList(config) {
  return config.wards.filter((w) => !w.retired && w.kind !== 'rotacion').map((w) => ({ id: w.id, label: w.label }));
}

/**
 * Nube: needs a signed-in session; the Worker refuses a user who is not admin.
 * Once Nube holds the service PIN, the PUT also needs it in X-Admin-Pin.
 */
async function sendToNube(config, adminPin) {
  const settings = await import('./features/cloud-sync/settings.mjs');
  if (!settings.getCloudSyncUrl() || !settings.getCloudSyncToken()) return false;
  const { createCloudSyncApi } = await import('./features/cloud-sync/api-client.mjs');
  await createCloudSyncApi({ getBaseUrl: settings.getCloudSyncUrl, getToken: settings.getCloudSyncToken }).adminPutServiceConfig(config, { adminPin });
  return true;
}

/** Equipos waitlist server: needs the admin key saved in ⇄ › R+ Lista de espera. */
async function sendToEquipos(list) {
  const equipos = await import('./equipos-cloud-config.mjs');
  if (!equipos.getEquiposCloudConfig().adminKey) return false;
  await equipos.equiposCloudFetch('/admin/rotaciones', { method: 'PUT', body: { rotaciones: list } });
  return true;
}

/**
 * After a save in Ajustes › Servicio: send the list to the servers this device can reach.
 * A server with no session or key is skipped; a failure is reported, never thrown
 * (the local save already happened).
 * @param {import('../../lib/clinical-ward-config.mjs').ServiceConfig} config
 * @param {string|null} [adminPin] the PIN checked for this save (memory only)
 * @returns {Promise<{ sent: string[], problems: string[] }>}
 */
export async function pushServiceConfigToServers(config, send = { nube: sendToNube, equipos: sendToEquipos }, adminPin = null) {
  const sent = [];
  const problems = [];
  const jobs = [
    ['Nube', () => send.nube(config, adminPin)],
    ['Lista de espera de equipos', () => send.equipos(equiposWardList(config))],
  ];
  for (const [name, run] of jobs) {
    try {
      if (await run()) sent.push(name);
    } catch (err) {
      problems.push(`${name}: ${err?.message || 'error'}`);
    }
  }
  return { sent, problems };
}
