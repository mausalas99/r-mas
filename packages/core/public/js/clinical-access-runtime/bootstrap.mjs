import { isDbMode } from '../db-storage-bridge.mjs';
import { clinicalSessionContext } from '../clinical-session-context.mjs';
import {
  isPersonalUsername,
  isValidUsernameFormat,
  normalizeUsername,
} from '../clinical-username.mjs';
import { readRpcSettings, resolveClinicalClientId } from '../clinical-settings.mjs';
import { electronApi } from './electron-api.mjs';
import { applyBootstrapResult } from './bootstrap-apply.mjs';
import { resolveClinicalRank } from './bootstrap-rank.mjs';
import {
  resumeClinicalIdentityViaBootstrapApi,
  resumeClinicalIdentityViaResumeApi,
} from './bootstrap-resume.mjs';

export { resolveClinicalRank } from './bootstrap-rank.mjs';

export async function bootstrapClinicalAccess(settings, clientId) {
  if (!isDbMode()) return false;
  const api = electronApi();
  if (!api || typeof api.dbClinicalAccessBootstrap !== 'function') return false;

  const stored = settings || readRpcSettings();
  const res = await api.dbClinicalAccessBootstrap({
    clientId,
    rank: resolveClinicalRank(stored, clientId),
    preferredUserId: String(stored.clinicalUserId || ''),
    preferredUsername: String(stored.clinicalUsername || ''),
  });
  if (!res || res.ok === false) return false;

  await applyBootstrapResult(res);
  return true;
}

/**
 * Resolve a LAN @usuario row in the local DB (exact handle; no device bootstrap).
 * @returns {Promise<{ user_id: string, username?: string }|null>}
 */
export async function lookupClinicalUserByUsername(username) {
  if (!isDbMode()) return null;
  const api = electronApi();
  const handle = normalizeUsername(username);
  if (!api || typeof api.dbClinicalUserLookup !== 'function' || !isValidUsernameFormat(handle)) {
    return null;
  }
  try {
    const res = await api.dbClinicalUserLookup({ username: handle });
    // The database also answers with the only @usuario that starts like this one: not the same person.
    if (!res?.ok || normalizeUsername(res.user?.username) !== handle) return null;
    return res.user;
  } catch {
    return null;
  }
}

/**
 * Who Nube says this session is. Throws when Nube does not answer.
 * @returns {Promise<{ username?: string, displayName?: string }|null>} null = signed out or expired
 */
export async function fetchNubeSessionUser() {
  const [{ createCloudSyncApi }, { getCloudSyncUrl, getCloudSyncToken }] = await Promise.all([
    import('../features/cloud-sync/api-client.mjs'),
    import('../features/cloud-sync/settings.mjs'),
  ]);
  if (!getCloudSyncToken()) return null;
  try {
    const me = await createCloudSyncApi({ getBaseUrl: getCloudSyncUrl, getToken: getCloudSyncToken }).me();
    return me?.user || null;
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) return null;
    throw err;
  }
}

/**
 * An existing @usuario opens only with proof: Nube says this session is that @usuario.
 * Exception: the @usuario this computer already saved as its own (a normal restart, no network).
 * @param {string} handle
 * @returns {Promise<string>} '' = allowed, else the Spanish reason
 */
async function refuseUnprovenUsername(handle) {
  if (normalizeUsername(String(readRpcSettings().clinicalUsername || '')) === handle) return '';
  try {
    const nubeUser = await fetchNubeSessionUser();
    if (normalizeUsername(nubeUser?.username) === handle) return '';
    return `El usuario @${handle} ya existe. Si es tuyo, inicia sesión en Nube como @${handle} y vuelve a intentarlo.`;
  } catch {
    return `No se pudo comprobar en Nube que @${handle} es tuyo. Revisa tu conexión e inténtalo de nuevo.`;
  }
}

/**
 * Reattach this device to an existing username already stored in the DB (see refuseUnprovenUsername).
 * @returns {Promise<{ ok: boolean, error?: string, userId?: string }>}
 */
export async function resumeClinicalIdentityByUsername(username, settings, clientId) {
  void clientId;
  if (!isDbMode()) return { ok: false, error: 'Base de datos no activa.' };
  const api = electronApi();
  const handle = normalizeUsername(username);
  if (!api) {
    return { ok: false, error: 'Sesión clínica no disponible.' };
  }
  const refusal = await refuseUnprovenUsername(handle);
  if (refusal) return { ok: false, error: refusal };
  const stored = settings || readRpcSettings();

  if (typeof api.dbClinicalIdentityResume === 'function') {
    return resumeClinicalIdentityViaResumeApi(api, handle, stored);
  }
  if (typeof api.dbClinicalAccessBootstrap !== 'function') {
    return { ok: false, error: 'Sesión clínica no disponible.' };
  }
  return resumeClinicalIdentityViaBootstrapApi(api, handle, stored);
}

/**
 * Leave the open user as it is and continue as this device's own unnamed user (made if missing).
 * For a Nube @usuario that this database does not have yet.
 * @returns {Promise<boolean>}
 */
export async function openUnnamedDeviceUser() {
  const settings = readRpcSettings();
  return bootstrapClinicalAccess(
    { ...settings, clinicalUserId: '', clinicalUsername: '', clinicalRank: 'R1' },
    resolveClinicalClientId(settings)
  );
}

/** Give the open user a new @usuario. Another person's open user stays as it is: the unnamed one takes it. */
export async function nameDeviceUser(username) {
  const openHandle = clinicalSessionContext.user?.username;
  if (isPersonalUsername(openHandle, resolveClinicalClientId(readRpcSettings())) && !(await openUnnamedDeviceUser())) {
    throw new Error('No se pudo preparar tu usuario en esta computadora.');
  }
  const { user } = clinicalSessionContext;
  const claimRes = await electronApi().dbClinicalUsernameClaim({ userId: user.user_id, username });
  if (!claimRes?.ok) throw new Error(claimRes?.error || 'No se pudo registrar el usuario.');
  user.username = username;
}
