/** Mi rotación — username claim / resume before profile save. */
import { persistClinicalUserBinding, readRpcSettings } from '../../clinical-settings.mjs';
import { clinicalSessionContext, resumeClinicalIdentityByUsername } from '../../clinical-access-runtime.mjs';
import {
  fetchNubeSessionUser,
  lookupClinicalUserByUsername,
  nameDeviceUser,
} from '../../clinical-access-runtime/bootstrap.mjs';
import {
  isLegacyMachineUsername,
  isPersonalUsername,
  normalizeUsername,
  otherPersonUsername,
  shouldClaimClinicalUsername,
} from '../../clinical-username.mjs';
import { openConfirm } from '../workbench/confirm.mjs';
import { dbApi, toast, currentUserId } from './shared.mjs';

export function clientIdFromSettings() {
  try {
    return String(readRpcSettings().clientId || '');
  } catch {
    return '';
  }
}

/** @param {typeof openConfirm} confirmFn */
async function confirmUsernameChange(currentUsername, username, confirmFn) {
  if (!currentUsername || isLegacyMachineUsername(currentUsername, clientIdFromSettings())) {
    return true;
  }
  const result = await confirmFn({
    weight: 'consequence',
    title: `¿Cambiar tu usuario de @${currentUsername} a @${username}?`,
    consequenceText: 'Los equipos verán el nuevo nombre.',
    confirmLabel: 'Cambiar',
    cancelLabel: 'Cancelar',
  });
  return result === 'confirm';
}

/** @param {typeof openConfirm} confirmFn */
async function tryResumeExistingUsername(username, errMsg, confirmFn) {
  let settings = {};
  try {
    settings = readRpcSettings();
  } catch (_e) { void _e; }
  const result = await confirmFn({
    weight: 'consequence',
    title: `El usuario @${username} ya existe.`,
    consequenceText: '¿Recuperar tu cuenta en este dispositivo?',
    confirmLabel: 'Recuperar',
    cancelLabel: 'Cancelar',
  });
  if (result !== 'confirm') {
    toast(errMsg, 'error');
    return false;
  }
  const resumeRes = await resumeClinicalIdentityByUsername(
    username,
    settings,
    clientIdFromSettings()
  );
  if (!resumeRes.ok) {
    toast(resumeRes.error || errMsg, 'error');
    return false;
  }
  return true;
}

/** @param {typeof openConfirm} confirmFn */
async function submitUsernameClaim(userId, username, confirmFn) {
  const api = dbApi();
  if (typeof api.dbClinicalUsernameClaim !== 'function') {
    toast('No se pudo guardar el @usuario.', 'error');
    return false;
  }
  const claimRes = await api.dbClinicalUsernameClaim({ userId, username });
  if (claimRes?.ok) return true;
  const errMsg = String(claimRes?.error || '');
  if (/ya está en uso/i.test(errMsg)) {
    return tryResumeExistingUsername(username, errMsg, confirmFn);
  }
  toast(errMsg || 'No se pudo guardar el usuario.', 'error');
  return false;
}

/** First time here: no local user has this @usuario, so its name comes from Nube and its ward from the open user. */
async function createNubeUserHere(username, nubeUser) {
  const sala = clinicalSessionContext.user?.sala || null;
  await nameDeviceUser(username);
  const userId = currentUserId();
  const profile = { clinicalName: String(nubeUser.displayName || '').trim() || username, rank: 'R1', sala };
  const res = await dbApi().dbClinicalProfileUpsert({ userId, ...profile });
  if (!res?.ok) throw new Error(res?.error || 'No se guardó el perfil.');
  persistClinicalUserBinding({
    userId,
    username,
    displayName: profile.clinicalName,
    rank: profile.rank,
    sala,
    isProgramAdmin: false,
    registered: true,
    lanProfileGateComplete: true,
  });
}

/** Nube is another person than the open user: open that person's user, never rename the open one. */
async function openNubeUser(username, nubeUser, currentUsername, confirmFn) {
  const nubeHandle = normalizeUsername(nubeUser.username);
  if (username !== nubeHandle) {
    toast(`Nube está como @${nubeHandle}. Escribe @${nubeHandle} en «Usuario» para abrir tu usuario. @${currentUsername} no cambió.`, 'error');
    return false;
  }
  const answer = await confirmFn({
    weight: 'consequence',
    title: `¿Abrir @${username} en esta computadora?`,
    consequenceText: `@${currentUsername} se queda como está.`,
    confirmLabel: 'Abrir',
    cancelLabel: 'Cancelar',
  });
  if (answer !== 'confirm') return false;
  try {
    if (await lookupClinicalUserByUsername(username)) {
      const resumed = await resumeClinicalIdentityByUsername(username, readRpcSettings(), clientIdFromSettings());
      if (!resumed.ok) throw new Error(resumed.error);
    } else {
      await createNubeUserHere(username, nubeUser);
    }
    return 'opened';
  } catch (err) {
    toast(err?.message || 'No se pudo abrir tu usuario.', 'error');
    return false;
  }
}

/**
 * @param {string} username
 * @param {string} sala
 * @param {{ confirm?: typeof openConfirm }} [deps]
 * @returns {Promise<boolean|null|'opened'>} true = changed ok, false = blocked, null = no change needed,
 *   'opened' = another user is open now: the form still shows the old one, do not save it
 */
export async function claimClinicalUsernameIfNeeded(username, sala, deps = {}) {
  const confirmFn = typeof deps.confirm === 'function' ? deps.confirm : openConfirm;
  const userId = currentUserId();
  const api = dbApi();
  const currentUsername = normalizeUsername(clinicalSessionContext.user?.username || '');
  const usernameWillChange = shouldClaimClinicalUsername(
    currentUsername,
    username,
    clientIdFromSettings()
  );
  if (!usernameWillChange) return null;
  if (!userId || !api) return false;

  if (isPersonalUsername(currentUsername, clientIdFromSettings())) {
    let nubeUser;
    try {
      nubeUser = await fetchNubeSessionUser();
    } catch {
      toast('No se pudo comprobar tu sesión de Nube. Revisa tu conexión e inténtalo de nuevo.', 'error');
      return false;
    }
    if (otherPersonUsername(currentUsername, nubeUser?.username, clientIdFromSettings())) {
      return openNubeUser(username, nubeUser, currentUsername, confirmFn);
    }
  }

  if (!(await confirmUsernameChange(currentUsername, username, confirmFn))) return false;

  const claimed = await submitUsernameClaim(userId, username, confirmFn);
  if (!claimed) return false;
  if (clinicalSessionContext.user) clinicalSessionContext.user.username = username;
  return true;
}
