/** Mi rotación — clinical profile form submit from panel. */
import { clinicalSessionContext, refreshClinicalUserProfile } from '../../clinical-access-runtime.mjs';
import { hasProgramAdminPrivileges } from '../../clinical-privileges.mjs';
import { isCloudSyncActive } from '../cloud-sync/nube-sync-policy.mjs';
import { isCloudSala, normalizeCloudSala } from '../cloud-sync/sala-allowlist.mjs';
import { clinicalWardLabel } from '../../../../lib/clinical-scope/shared.mjs';
import { persistClinicalUserBinding, readRpcSettings } from '../../clinical-settings.mjs';
import { isPersonalUsername, isValidUsernameFormat, normalizeUsername } from '../../clinical-username.mjs';
import { syncRotationConfigButton } from '../clinical-rotation.mjs';
import {
  CLINICAL_CENSUS_FILTER_SALA_LS,
  CLINICAL_CENSUS_FILTER_TEAM_LS,
} from '../clinical-census-filters-ui.mjs';
import {
  toast,
  currentUserId,
  dbApi,
  promptAdminAccessCode,
  isAdminAccessGrantedThisSession,
  getVerifiedAdminAccessCode,
  rememberAdminAccessCode,
} from './shared.mjs';
import { markSalaConfirmedThisMonth } from './teams-roster-panel-build.mjs';
import { claimClinicalUsernameIfNeeded } from './teams-roster-profile-claim.mjs';
import { persistProfileFromPanel } from './teams-roster-profile-persist.mjs';

/** Reads the submitted form, not the first same-id field: the Equipo panel reuses these ids. */
function readProfileFormFields(form) {
  const el = (id) => form.querySelector(`#${id}`);
  // Mi perfil keeps its Sala input outside the form (form="" attribute), which also
  // breaks when another form shares the id: look in the Mi perfil body instead.
  const salaScope = form.closest('#profile-body') || form;
  return {
    username: normalizeUsername(String(el('clinical-profile-username')?.value || '')),
    rank: String(el('clinical-profile-rank')?.value || 'R1'),
    sala: String(salaScope.querySelector('#clinical-profile-sala')?.value || ''),
    clinicalName: String(el('clinical-profile-name')?.value || '').trim(),
    adminCb: el('clinical-profile-admin'),
  };
}

async function resolveProgramAdminChange(adminCb, wasProgramAdmin) {
  const wantsProgramAdmin = adminCb instanceof HTMLInputElement ? adminCb.checked : false;
  if (wantsProgramAdmin === wasProgramAdmin) {
    return { isProgramAdmin: undefined, adminAccessCode: null, wantsProgramAdmin, wasProgramAdmin };
  }
  if (!wantsProgramAdmin) {
    return { isProgramAdmin: false, adminAccessCode: null, wantsProgramAdmin, wasProgramAdmin };
  }
  if (!isAdminAccessGrantedThisSession()) {
    const code = await promptAdminAccessCode();
    if (!code) {
      if (adminCb instanceof HTMLInputElement) adminCb.checked = wasProgramAdmin;
      return null;
    }
    rememberAdminAccessCode(code);
  }
  return {
    isProgramAdmin: true,
    adminAccessCode: getVerifiedAdminAccessCode(),
    wantsProgramAdmin,
    wasProgramAdmin,
  };
}

function toastProfileSaveResult({ msg, usernameWillChange }) {
  if (usernameWillChange) {
    toast(`${msg} @usuario publicado en la sala ⇄.`, 'success');
  } else {
    toast(msg, 'success');
  }
}

/** Nube sala-room pull/push for `sala`, or null when Nube is off for it. */
async function nubeSalaSync(sala) {
  if (!isCloudSyncActive()) return null;
  const s = normalizeCloudSala(sala || '');
  if (!isCloudSala(s)) return null;
  const mod = await import('../cloud-sync/cloud-clinical-ops-sala.mjs');
  return { sala: s, pull: mod.pullClinicalOpsForSala, push: mod.pushLocalClinicalOpsToSala };
}

const sessionSala = () => String(clinicalSessionContext.user?.sala || '');

/** A new sala means a new Nube room: join it now, so the server matches the profile. */
async function moveNubeRoomIfSalaChanged(prevSala, sala, confirming) {
  if (!sala || (sala === prevSala && !confirming)) return;
  const [{ isCloudSala }, { getCloudSyncToken }] = await Promise.all([
    import('../cloud-sync/sala-allowlist.mjs'),
    import('../cloud-sync/settings.mjs'),
  ]);
  if (!isCloudSala(sala) || !getCloudSyncToken()) return;
  const { ensureTurnRoomAfterTeamJoin } = await import('../cloud-sync/ensure-turn-room.mjs');
  const room = await ensureTurnRoomAfterTeamJoin(toast);
  if (room && !prevSala) await openTeamsAfterSalaPick();
}

/** First sala pick after a rotation: a resident with no team goes on to pick one. */
async function openTeamsAfterSalaPick() {
  const { needsTeamOnboarding } = await import('../clinical-onboarding-gates.mjs');
  if (!needsTeamOnboarding()) return;
  (await import('../profile-modal.mjs')).closeProfileModal();
  await (await import('./teams-roster-shell.mjs')).openClinicalTeamsPanel();
}

/**
 * Mirror a changed @usuario to the Nube account; local save already succeeded.
 * When Nube refuses it, the old one comes back here: two names for one person look like two people.
 * @returns {Promise<boolean>} false = Nube did not take it
 */
export async function renameNubeUsername(username, previous) {
  const [{ createCloudSyncApi }, { getCloudSyncUrl, getCloudSyncToken }] = await Promise.all([
    import('../cloud-sync/api-client.mjs'),
    import('../cloud-sync/settings.mjs'),
  ]);
  if (!getCloudSyncToken()) return true;
  try {
    await createCloudSyncApi({ getBaseUrl: getCloudSyncUrl, getToken: getCloudSyncToken }).changeUsername(username);
    return true;
  } catch (err) {
    const refused = err?.status >= 400 && err.status < 500 && err.status !== 401;
    const back = refused && isPersonalUsername(previous, readRpcSettings().clientId)
      && (await dbApi().dbClinicalUsernameClaim({ userId: currentUserId(), username: previous }))?.ok;
    if (back) {
      clinicalSessionContext.user.username = previous;
      persistClinicalUserBinding({ username: previous });
    }
    toast(`${back ? 'Nube no aceptó el usuario, sigue el anterior' : 'Usuario cambiado aquí, pero no en Nube'}: ${err?.message || 'error'}`, 'error');
    return false;
  }
}

/** First reason the profile form cannot be saved, or null. */
function profileFormError(fields) {
  if (!isValidUsernameFormat(fields.username)) return 'Usuario inválido. Usa 3–32 caracteres en minúsculas: letras, números y _.';
  if (!fields.clinicalName) return 'Escribe tu nombre en guardia.';
  if (!currentUserId() || !dbApi()) return 'Sesión clínica no disponible. Desbloquea la base de datos.';
  return null;
}

/** Old pinned Sala/Equipo census filters would keep the list on the previous rotation. */
function clearCensusPinsIfSalaChanged(prevSala, sala) {
  if (!sala || sala === prevSala) return;
  try {
    localStorage.removeItem(CLINICAL_CENSUS_FILTER_SALA_LS);
    localStorage.removeItem(CLINICAL_CENSUS_FILTER_TEAM_LS);
  } catch (_e) { void _e; }
}

/** A save that stops early leaves the chips on the unsaved pick: put them back on the saved sala. */
export async function handleProfileFormSubmit(ev) {
  ev.preventDefault();
  await runProfileSave(ev.target);
}

/** Mi perfil autosave: save when a field is committed (pick, blur, Enter). Text
 * saves on `change`, never per keystroke: a half-typed @usuario must not be
 * claimed on Nube. */
let autosaveChain = Promise.resolve();
export function wireProfileAutosave(form) {
  form.addEventListener('change', () => {
    autosaveChain = autosaveChain.then(() => (form.isConnected ? runProfileSave(form) : null));
  });
}

/** The one save path: submit (Enter, sala chips) and autosave both come through here. */
async function runProfileSave(form) {
  try {
    await saveProfileForm(form);
  } finally {
    const sala = sessionSala();
    const hidden = document.querySelector('#profile-body #clinical-profile-sala');
    if (hidden instanceof HTMLInputElement) hidden.value = sala;
    document.querySelectorAll('#profile-body [data-perfil-sala]').forEach((c) => {
      c.setAttribute('aria-pressed', String(c.getAttribute('data-perfil-sala') === sala));
    });
    const cur = document.querySelector('#profile-body details.settings-perfil-sala .settings-perfil-sala-current');
    if (cur) cur.textContent = sala ? clinicalWardLabel(sala) : 'Sin sala';
  }
}

/** Mi perfil hosts the form outside the teams panel: redraw it after a save. */
async function remountPerfilClinical() {
  const perfilHost = document.querySelector('[data-perfil-clinical-host]');
  const perfilSalaHost = document.querySelector('[data-perfil-sala-host]');
  if (perfilHost?.isConnected && perfilSalaHost?.isConnected) {
    // Autosave runs on blur: keep focus on the field the user moved to.
    const focusId = document.activeElement?.id;
    const { mountPerfilClinical } = await import('./teams-roster-interactions.mjs');
    await mountPerfilClinical(perfilSalaHost, perfilHost);
    if (focusId) document.getElementById(focusId)?.focus();
  }
}

/** «Mi perfil» opened another user: redraw everything from that user, save nothing from the old form. */
async function showOpenedUser() {
  await refreshClinicalUserProfile();
  await remountPerfilClinical();
  syncRotationConfigButton();
  toast(`Listo. Esta computadora ya está como @${clinicalSessionContext.user.username}.`, 'success');
  document.dispatchEvent(
    new CustomEvent('rpc-clinical-teams-changed', { detail: { force: true, sala: sessionSala() } })
  );
  void import('../patients.mjs')
    .then((m) => m.renderPatientList())
    .catch(() => {});
}

async function saveProfileForm(form) {
  const fields = readProfileFormFields(form);
  const wasProgramAdmin = hasProgramAdminPrivileges(clinicalSessionContext.user);
  const adminChange = await resolveProgramAdminChange(fields.adminCb, wasProgramAdmin);
  if (!adminChange) return;

  const invalid = profileFormError(fields);
  if (invalid) {
    toast(invalid, 'error');
    return;
  }

  const prevSala = sessionSala();
  const prevUsername = normalizeUsername(clinicalSessionContext.user?.username);
  const claimResult = await claimClinicalUsernameIfNeeded(fields.username, fields.sala);
  if (claimResult === false) return;
  if (claimResult === 'opened') {
    await showOpenedUser();
    return;
  }

  const nube = await nubeSalaSync(fields.sala);
  await nube?.pull(nube.sala, { since: 0 }).catch(() => null);
  const ok = await persistProfileFromPanel({
    rank: fields.rank,
    sala: fields.sala,
    clinicalName: fields.clinicalName,
    isProgramAdmin: adminChange.isProgramAdmin,
    username: fields.username,
    adminAccessCode: adminChange.adminAccessCode,
  });
  if (!ok) return;
  // Push before anything pulls: a Nube pull lets the room's copy of this user win,
  // so a pull ahead of this push put the old rank back.
  await nube?.push(nube.sala).catch(() => null);

  const usernameWillChange = claimResult === true && (await renameNubeUsername(fields.username, prevUsername));
  await refreshClinicalUserProfile();
  // Confirming the same sala on the 1st still joins the new month's room.
  const confirming = !!document.querySelector('[data-perfil-sala-hint]');
  await moveNubeRoomIfSalaChanged(prevSala, fields.sala, confirming);
  if (fields.sala) markSalaConfirmedThisMonth();
  clearCensusPinsIfSalaChanged(prevSala, fields.sala);
  // Mi perfil hosts this form outside the teams panel, so nothing else redraws
  // it: without this, «Cambiar código de administración» only showed up after
  // reopening Mi perfil.
  await remountPerfilClinical();
  const msg =
    adminChange.wantsProgramAdmin &&
    (adminChange.isProgramAdmin === true || adminChange.wasProgramAdmin)
      ? 'Perfil guardado. Privilegios de administración activos.'
      : 'Perfil guardado.';
  toastProfileSaveResult({ msg, usernameWillChange });
  syncRotationConfigButton();
  // Sala must ride the event/push — otherwise switching to a rotation with no
  // local team yet never syncs (push targets only already-known team salas).
  document.dispatchEvent(
    new CustomEvent('rpc-clinical-teams-changed', { detail: { force: true, sala: fields.sala } })
  );
  void import('./teams-guardia-bridge.mjs')
    .then((mod) => mod.publishClinicalTeamsAfterChange({ sala: fields.sala }))
    .catch(() => {});
  void import('../patients.mjs')
    .then((m) => m.renderPatientList())
    .catch(() => {});
}
