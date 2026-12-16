/**
 * Clinical onboarding form handlers.
 */
import { notify } from '../toast-notify.mjs';
import {
  clinicalSessionContext,
  lookupClinicalUserByUsername,
  nameDeviceUser,
  refreshClinicalUserProfile,
  resumeClinicalIdentityByUsername,
} from '../clinical-access-runtime.mjs';
import {
  persistClinicalUserBinding,
  readRpcSettings,
} from '../clinical-settings.mjs';
import {
  isValidUsernameFormat,
  normalizeUsername,
  shouldClaimClinicalUsername,
} from '../clinical-username.mjs';
import { getClientId, needsProfileOnboarding } from './clinical-onboarding-gates.mjs';
import {
  wireOnboardingModeBackButtons,
  wireSyncModeOnboardingInteractions,
} from './clinical-onboarding-sync-mode.mjs';
import { wireExistingAccountLoginInteractions } from './clinical-onboarding-existing-login.mjs';
import { isCloudSala } from './cloud-sync/sala-allowlist.mjs';
import { syncOnboardingNubeVisibility } from './clinical-onboarding-nube.mjs';
import { ROTACION_PENDING, ROTACION_PENDING_MSG, wireSalaPicker } from './sala-picker.mjs';
import { wireOnboardingSubsteps } from './clinical-onboarding-shell.mjs';
import { finishOnboardingCloud } from './clinical-onboarding-cloud-finish.mjs';
import {
  defaultLocalOnlyDisplayName,
  submitLocalOnlyProfile,
} from './clinical-onboarding-local-submit.mjs';

function dbApi() {
  if (typeof window === 'undefined') return null;
  return window.rplusDb || window.electronAPI || null;
}

function toast(msg, type = 'info') {
  notify(msg, type);
}

function readUsernameFormFields() {
  return {
    username: normalizeUsername(String(document.getElementById('onboard-username')?.value || '')),
    name: String(document.getElementById('onboard-clinical-name')?.value || '').trim(),
    rank: String(document.getElementById('onboard-rank')?.value || 'R1'),
    sala: String(document.getElementById('onboard-sala')?.value || '').trim(),
    shiftPin: String(document.getElementById('onboard-shift-pin')?.value || '').trim(),
  };
}

const USERNAME_INVALID_MSG =
  'Usuario inválido. Usa 3–32 letras minúsculas (a-z, 0-9, _). p. ej. drmendoza — no tu nombre en guardia.';

function showOnboardError(errEl, message) {
  if (!errEl) return;
  errEl.textContent = message;
  errEl.hidden = false;
}

function validateUsernameForm(fields, errEl) {
  if (!isValidUsernameFormat(fields.username)) {
    showOnboardError(errEl, USERNAME_INVALID_MSG);
    return false;
  }
  if (!fields.name) {
    showOnboardError(errEl, 'Escribe tu nombre en guardia.');
    return false;
  }
  if (!fields.sala) {
    showOnboardError(errEl, 'Selecciona tu rotación.');
    return false;
  }
  if (fields.sala === ROTACION_PENDING) {
    showOnboardError(errEl, ROTACION_PENDING_MSG);
    return false;
  }
  return true;
}

/** Per-question check for the stepped profile form; the full check still runs on submit. */
function validateUsernameSubstep(index) {
  const fields = readUsernameFormFields();
  if (index === 0 && !isValidUsernameFormat(fields.username)) {
    return USERNAME_INVALID_MSG;
  }
  if (index === 1 && !fields.name) return 'Escribe tu nombre en guardia.';
  return '';
}

/**
 * Open the user with the typed @usuario, after Nube accepted it. Throws a Spanish message when it cannot.
 * @returns {Promise<boolean>} true when the @usuario is new in this database
 */
async function takeUsername(username) {
  const { user } = clinicalSessionContext;
  const currentHandle = normalizeUsername(user.username || '');
  if (!shouldClaimClinicalUsername(currentHandle, username, getClientId())) return false;

  const existing = await lookupClinicalUserByUsername(username);
  if (!existing || existing.user_id === user.user_id) {
    await nameDeviceUser(username);
    return true;
  }
  const resumed = await resumeClinicalIdentityByUsername(username, readRpcSettings(), getClientId());
  if (!resumed.ok) throw new Error(resumed.error || 'Ese usuario ya está en uso.');
  return false;
}

async function upsertProfile(api, userId, fields) {
  if (typeof api.dbClinicalProfileUpsert !== 'function') return;
  const profileRes = await api.dbClinicalProfileUpsert({
    userId,
    clinicalName: fields.name,
    rank: fields.rank,
    sala: fields.sala || null,
    // Omitted on purpose: a brand-new user gets the schema default (not
    // admin); an existing session keeps its real admin flag either way.
  });
  if (!profileRes?.ok) throw new Error(profileRes?.error || 'No se guardó el perfil.');
  if (clinicalSessionContext.user) {
    clinicalSessionContext.user.rank = fields.rank;
    clinicalSessionContext.user.clinical_name = fields.name;
    clinicalSessionContext.user.sala = fields.sala || null;
  }
}

async function connectShiftPinIfProvided(_shiftPin, _sala) {
  /* LAN shift-pin connect retired */
}

function notifyProfilePublished(needsClaim) {
  if (needsClaim) toast('@usuario publicado en la sala ⇄.', 'success');
}

async function finishRegistrationLanSideEffects(fields, needsClaim) {
  try {
    if (isCloudSala(fields.sala)) return;
    await connectShiftPinIfProvided(fields.shiftPin, fields.sala);
    notifyProfilePublished(needsClaim);
  } catch {
    /* LAN connect/push are best-effort after profile save */
  }
}

export async function handleUsernameStepSubmit(ev) {
  ev.preventDefault();
  const fields = readUsernameFormFields();
  const errEl = document.getElementById('onboard-error');
  if (!validateUsernameForm(fields, errEl)) return;

  const api = dbApi();
  if (!clinicalSessionContext.user?.user_id || !api) {
    toast('Sesión clínica no disponible.', 'error');
    return;
  }

  try {
    let isNewUsername = false;
    const cloudOk = await finishOnboardingCloud({
      username: fields.username,
      name: fields.name,
      sala: fields.sala,
      toast,
      showError: (msg) => showOnboardError(errEl, msg),
      // Runs only after Nube accepted the @usuario (or at once when the sala has no Nube).
      async saveLocal() {
        isNewUsername = await takeUsername(fields.username);
        const userId = String(clinicalSessionContext.user?.user_id || '');
        await upsertProfile(api, userId, fields);
        persistClinicalUserBinding({
          userId,
          username: fields.username,
          displayName: fields.name,
          rank: fields.rank,
          sala: fields.sala || '',
          registered: true,
          lanProfileGateComplete: true,
        });
        if (errEl) errEl.hidden = true;
      },
    });
    if (!cloudOk) return;

    await refreshClinicalUserProfile();
    document.dispatchEvent(new CustomEvent('rpc-clinical-teams-changed'));

    const { refreshMainClinicalOnboardingIfNeeded } = await import('./clinical-onboarding-main.mjs');
    await refreshMainClinicalOnboardingIfNeeded();
    // A-63: no toast here. The next step on screen already shows the profile is saved.

    void finishRegistrationLanSideEffects(fields, isNewUsername);
  } catch (err) {
    showOnboardError(errEl, err instanceof Error ? err.message : 'Error al guardar el perfil.');
  }
}

function applyResumedProfileToSession(name, rank, sala) {
  if (!clinicalSessionContext.user) return;
  clinicalSessionContext.user.rank = rank;
  clinicalSessionContext.user.clinical_name = name;
  clinicalSessionContext.user.sala = sala;
}

function readResumedFormFields() {
  return {
    name: String(document.getElementById('onboard-clinical-name')?.value || '').trim(),
    rank: String(document.getElementById('onboard-rank')?.value || 'R1'),
    sala: String(document.getElementById('onboard-sala')?.value || '').trim(),
  };
}

async function saveResumedProfileIfComplete(api, sessionUserId, username, errEl) {
  const fields = readResumedFormFields();
  if (!sessionUserId || !fields.name || !fields.sala) return true;
  if (fields.sala === ROTACION_PENDING) {
    showOnboardError(errEl, ROTACION_PENDING_MSG);
    return false;
  }
  if (!api?.dbClinicalProfileUpsert) return true;

  const profileRes = await api.dbClinicalProfileUpsert({
    userId: sessionUserId,
    clinicalName: fields.name,
    rank: fields.rank,
    sala: fields.sala,
    // Omitted on purpose: this resumes an EXISTING user's identity, so the
    // DB update skips the column, preserving their existing admin flag.
  });
  if (!profileRes?.ok) {
    showOnboardError(errEl, profileRes?.error || 'No se guardó el perfil.');
    return false;
  }

  applyResumedProfileToSession(fields.name, fields.rank, fields.sala);
  persistClinicalUserBinding({
    userId: sessionUserId,
    username,
    displayName: fields.name,
    rank: fields.rank,
    sala: fields.sala,
    registered: true,
    lanProfileGateComplete: true,
  });
  await refreshClinicalUserProfile();
  document.dispatchEvent(new CustomEvent('rpc-clinical-teams-changed'));
  return true;
}

export async function handleResumeIdentityClick() {
  const username = normalizeUsername(String(document.getElementById('onboard-username')?.value || ''));
  const errEl = document.getElementById('onboard-error');
  const resumeBtn = document.getElementById('clinical-onboard-resume-btn');
  if (!isValidUsernameFormat(username)) {
    showOnboardError(errEl, 'Escribe tu @usuario para recuperarlo.');
    return;
  }
  const existing = await lookupClinicalUserByUsername(username);
  if (!existing?.user_id) {
    showOnboardError(
      errEl,
      `No encontramos @${username} en esta base de datos. Para registrarte, completa el formulario y pulsa Guardar perfil.`
    );
    return;
  }
  if (resumeBtn instanceof HTMLButtonElement) {
    resumeBtn.disabled = true;
    resumeBtn.textContent = 'Recuperando…';
  }
  const settings = readRpcSettings();
  try {
    const resumeRes = await resumeClinicalIdentityByUsername(username, settings, getClientId());
    if (!resumeRes.ok) {
      showOnboardError(errEl, resumeRes.error || 'No se pudo recuperar la cuenta.');
      return;
    }
    if (errEl) errEl.hidden = true;
    toast('Cuenta recuperada.', 'success');
    await refreshClinicalUserProfile();
    const sessionUserId = String(clinicalSessionContext.user?.user_id || '');
    const api = dbApi();
    const saved = await saveResumedProfileIfComplete(api, sessionUserId, username, errEl);
    if (!saved) return;
    const { refreshMainClinicalOnboardingIfNeeded } = await import('./clinical-onboarding-main.mjs');
    await refreshMainClinicalOnboardingIfNeeded();
    if (needsProfileOnboarding()) {
      toast('Completa tu perfil y pulsa Guardar perfil.', 'info');
    }
  } finally {
    if (resumeBtn instanceof HTMLButtonElement) {
      resumeBtn.disabled = false;
      resumeBtn.textContent = 'Recuperar mi usuario';
    }
  }
}

export async function handleLocalOnlyConfirmClick() {
  const confirmBtn = document.getElementById('clinical-onboard-local-confirm-btn');
  const errEl = document.getElementById('onboard-local-only-error');
  if (confirmBtn instanceof HTMLButtonElement) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Preparando…';
  }
  const settings = readRpcSettings();
  const rank = String(settings.clinicalRank || clinicalSessionContext.user?.rank || 'R1');
  try {
    const result = await submitLocalOnlyProfile(defaultLocalOnlyDisplayName(), rank, errEl);
    if (!result.ok) return;
    toast('Listo. R+ queda solo en esta computadora, sin Nube.', 'success');
    const { refreshMainClinicalOnboardingIfNeeded } = await import('./clinical-onboarding-main.mjs');
    await refreshMainClinicalOnboardingIfNeeded();
  } finally {
    if (confirmBtn instanceof HTMLButtonElement) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Entrar a R+';
    }
  }
}

export async function wireOnboardingInteractions() {
  wireSyncModeOnboardingInteractions();
  wireExistingAccountLoginInteractions();
  wireOnboardingModeBackButtons();

  const form = document.getElementById('clinical-onboard-username-form');
  if (form && !form._rpcOnboardWired) {
    form._rpcOnboardWired = true;
    // Must run first: it holds back submit until the last question.
    wireOnboardingSubsteps(form, validateUsernameSubstep);
    form.addEventListener('submit', (ev) => void handleUsernameStepSubmit(ev));
  }

  const resumeBtn = document.getElementById('clinical-onboard-resume-btn');
  if (resumeBtn && !resumeBtn._rpcResumeWired) {
    resumeBtn._rpcResumeWired = true;
    resumeBtn.addEventListener('click', () => void handleResumeIdentityClick());
  }

  const localConfirmBtn = document.getElementById('clinical-onboard-local-confirm-btn');
  if (localConfirmBtn && !localConfirmBtn._rpcLocalConfirmWired) {
    localConfirmBtn._rpcLocalConfirmWired = true;
    localConfirmBtn.addEventListener('click', () => void handleLocalOnlyConfirmClick());
  }

  wireOnboardingNubeExtras();
}

function wireOnboardingNubeExtras() {
  const sala = document.getElementById('onboard-sala');
  if (sala && !sala._rpcNubeSalaWired) {
    sala._rpcNubeSalaWired = true;
    sala.addEventListener('change', () => syncOnboardingNubeVisibility());
  }
  wireSalaPicker(/** @type {HTMLSelectElement | null} */ (sala));
  syncOnboardingNubeVisibility();
}
