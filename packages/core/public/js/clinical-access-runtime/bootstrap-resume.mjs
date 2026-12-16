import { isPersonalUsername, normalizeUsername } from '../clinical-username.mjs';
import { persistClinicalUserBinding } from '../clinical-settings.mjs';
import { clinicalSessionContext } from '../clinical-session-context.mjs';
import { applyBootstrapResult } from './bootstrap-apply.mjs';
import { resolveClinicalRank } from './bootstrap-rank.mjs';
import { fetchClinicalTeamsFromDb } from './scope-db.mjs';

/**
 * Whose teams move to the user that opens: this device's unnamed user, or an older name of it.
 * Another person's teams stay theirs: moving them also makes the new user their creator and leader, and that syncs.
 */
function movableUserId(handle, stored) {
  const open = clinicalSessionContext.user;
  const openId = String(open?.user_id || '');
  const staleId = String(stored.clinicalStaleDeviceUserId || '');
  const openHandle = normalizeUsername(open?.username);
  if (openHandle !== handle && isPersonalUsername(openHandle, String(stored.clientId || ''))) {
    return staleId === openId ? '' : staleId;
  }
  return openId && openId !== String(stored.clinicalUserId || '') ? openId : staleId || openId;
}

/**
 * @param {object} api
 * @param {string} handle
 * @param {Record<string, unknown>} stored
 */
export async function resumeClinicalIdentityViaResumeApi(api, handle, stored) {
  const res = await api.dbClinicalIdentityResume({
    username: handle,
    fromUserId: movableUserId(handle, stored),
  });
  if (!res || res.ok === false) {
    return { ok: false, error: res?.error || 'No se pudo recuperar la cuenta.' };
  }
  await applyBootstrapResult(res);
  persistClinicalUserBinding({
    userId: res.user.userId,
    username: res.user.username,
  });
  if (Number(res.membershipMoved) > 0) {
    await fetchClinicalTeamsFromDb();
  }
  return { ok: true, userId: res.user.userId, membershipMoved: res.membershipMoved };
}

/**
 * @param {object} api
 * @param {string} handle
 * @param {Record<string, unknown>} stored
 */
export async function resumeClinicalIdentityViaBootstrapApi(api, handle, stored) {
  const res = await api.dbClinicalAccessBootstrap({
    clientId: String(stored.clientId || ''),
    rank: resolveClinicalRank(stored, String(stored.clientId || '')),
    preferredUsername: handle,
    preferredUserId: '',
  });
  if (!res || res.ok === false) {
    return { ok: false, error: res?.error || 'No se pudo recuperar la cuenta.' };
  }
  if (normalizeUsername(res.user.username) !== handle) {
    return {
      ok: false,
      error: 'No encontramos ese usuario en esta base de datos.',
    };
  }
  await applyBootstrapResult(res);
  return { ok: true, userId: res.user.userId };
}
