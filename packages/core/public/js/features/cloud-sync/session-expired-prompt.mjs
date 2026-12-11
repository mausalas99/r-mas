/**
 * Expired Nube session prompt: the sync worker answers 403 `auth_required`
 * when a stored token no longer works. Sync then stops, so the user sees a
 * "Cuenta Nube" card in Mi perfil until a request with a token succeeds again.
 * The Nube panel also opens on its login form, once per expired token.
 */
import { isCloudMobileClient } from '../cloud-mobile/origin.mjs';

const TARGET_IDS = ['profile-nube-session', 'app-nube-session-pill'];

/** @param {boolean} expired */
function setPromptVisible(expired) {
  if (typeof document === 'undefined') return;
  for (const id of TARGET_IDS) {
    const el = document.getElementById(id);
    if (el) el.hidden = !expired;
  }
}

/** Token of a deliberate «Cerrar sesión»: its answers say nothing about expiry. */
let signedOutToken = '';
/** Expired token already handled: late 403s of its in-flight requests do nothing. */
let expiredToken = '';

/**
 * Drop the dead token and open the Nube panel on its empty login form.
 * The token is already gone if the open fails, so a failure is logged and the
 * «Sin sesión Nube» pill stays as the way back to the login. One retry, no loop.
 * @param {() => unknown} [open]
 */
export async function openLoginForExpiredSession(open = openNubeLogin) {
  try {
    const { clearCloudSyncSession } = await import('./settings.mjs');
    clearCloudSyncSession();
    await Promise.resolve().then(open).catch(open);
  } catch (e) {
    console.error('[nube] expired-session open failed', e);
    setPromptVisible(true);
  }
}

/**
 * Called by the API client on every response sent with a token.
 * @param {number} status
 * @param {Record<string, unknown>} data
 * @param {string} [token] the token the request was sent with
 */
export function noteNubeAuthResponse(status, data, token) {
  // R+ Móvil has its own login gate; ⇄ Conexión does not exist there.
  if (isCloudMobileClient()) return;
  if (token && token === signedOutToken) return;
  if (status >= 200 && status < 300) setPromptVisible(false);
  else if (status === 403 && data?.error === 'auth_required') {
    setPromptVisible(true);
    if (token && token !== expiredToken && typeof document !== 'undefined') {
      expiredToken = token;
      void openLoginForExpiredSession();
    }
  }
}

/** «Cerrar sesión»: hide the prompt; requests still out with this token are ignored. */
export function noteNubeSignedOut(token) {
  signedOutToken = String(token || '');
  import('./settings.mjs').then((m) => m.setNubeWasSignedIn(false)).catch(() => {});
  setPromptVisible(false);
}

/** On boot: a past sign-in with no token now means the session was lost. Show the pill. */
async function showPillIfSessionLost() {
  if (isCloudMobileClient()) return;
  const { getNubeWasSignedIn, getCloudSyncToken } = await import('./settings.mjs');
  if (getNubeWasSignedIn() && !getCloudSyncToken()) setPromptVisible(true);
}

export async function openNubeLogin() {
  const { closeProfileModal } = await import('../profile-modal.mjs');
  if (document.getElementById('profile-modal')?.classList.contains('open')) closeProfileModal();
  const { openConnectionDropdown } = await import('./panel-chrome.mjs');
  openConnectionDropdown();
}

if (typeof window !== 'undefined') {
  window.openNubeLogin = openNubeLogin;
  const boot = () => showPillIfSessionLost().catch(() => {});
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
  else boot();
}
