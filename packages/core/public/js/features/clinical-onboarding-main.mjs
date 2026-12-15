/**
 * Main-area clinical onboarding host (#main-area).
 */
import { ensureClinicalPanelSession } from './clinical-panel-host.mjs';
import { ensureClinicalDbUnlocked, isSqlcipherNativeReady } from './db-unlock.mjs';
import { isDbMode } from '../db-storage-bridge.mjs';
import { isClinicalLocalOnlyMode, readRpcSettings } from '../clinical-settings.mjs';
import {
  needsClinicalSyncModeChoice,
  needsOnboardingShell,
  needsProfileOnboarding,
  needsTeamOnboardingStep,
  renderOnboardingPanelInto,
} from './clinical-onboarding.mjs';
import { prefillRegistrationFromUrlParams, wireClinicalRegistrationForm } from './clinical-registration.mjs';
import {
  renderSyncModeChoicePanel,
  wireSyncModeOnboardingInteractions,
} from './clinical-onboarding-sync-mode.mjs';
import {
  drawBootLoading,
  drawLoadError,
  drawSessionBlock,
} from './clinical-onboarding-view.jsx';
import {
  animateOnboardingBootComplete,
  startOnboardingBootProgress,
  stopOnboardingBootProgress,
} from './clinical-onboarding-boot-progress.mjs';
import { scrollBehavior } from '../ui-motion.mjs';

export const CLINICAL_ONBOARDING_MAIN_ID = 'clinical-onboarding-main';
export const CLINICAL_ONBOARDING_ACTIVE_CLASS = 'clinical-onboarding-active';

let teamsChangedListenerWired = false;
/** @type {Promise<void>|null} */
let showMainClinicalOnboardingInflight = null;
/** @type {(() => void)|null} */
let bootProgressStopper = null;

function ensureOnboardingBootLoading(host, opts = {}) {
  const hasLoader = host.querySelector('.clinical-onboard-boot-loader');
  if (!hasLoader) {
    stopOnboardingBootProgress(host);
    if (bootProgressStopper) {
      bootProgressStopper();
      bootProgressStopper = null;
    }
    drawBootLoading(host, opts);
    bootProgressStopper = startOnboardingBootProgress(host);
    return;
  }
  if (!bootProgressStopper) {
    bootProgressStopper = startOnboardingBootProgress(host);
  }
}

export function getClinicalOnboardingMainHost() {
  return document.getElementById(CLINICAL_ONBOARDING_MAIN_ID);
}

function wireTeamsChangedListenerOnce() {
  if (teamsChangedListenerWired || typeof document === 'undefined') return;
  teamsChangedListenerWired = true;
  document.addEventListener('rpc-clinical-teams-changed', () => {
    void refreshMainClinicalOnboardingIfNeeded();
  });
}

/** Keeps the app header (⌘K, Atajos, Ajustes…) out of the tab order while onboarding covers the screen. */
/** The header goes inert with the setup class; `initModalInert` (app-shell-keyboard) owns the attribute. */
function setAppHeaderInert(on) {
  const header = document.querySelector('body > header');
  if (header && !document.querySelector('body > .modal-backdrop.open')) header.inert = on;
}

export function hideMainClinicalOnboarding() {
  document.documentElement.classList.remove(CLINICAL_ONBOARDING_ACTIVE_CLASS);
  setAppHeaderInert(false);
  const host = getClinicalOnboardingMainHost();
  if (host) host.remove();
  if (typeof document !== 'undefined') {
    document.dispatchEvent(new CustomEvent('rpc-clinical-onboarding-finished'));
  }
  void import('./clinical-rotation-entry.mjs').then((m) => m.syncClinicalRotationEntryChrome());
  void import('./settings-help/tour-engine.mjs').then((m) => {
    if (typeof m.tryShowPostRegistrationEducationIfNeeded === 'function') {
      void m.tryShowPostRegistrationEducationIfNeeded();
    }
  });
  void import('./settings-help/learn-hub.mjs').then((m) => {
    if (typeof m.syncLearnAprenderChrome === 'function') m.syncLearnAprenderChrome();
  });
}

/** @returns {Promise<'locked'|'unlocked'|'native_blocked'|'no_api'|'unknown'>} */
export async function readClinicalDbGateKind() {
  if (typeof window === 'undefined' || !isDbMode()) return 'no_api';
  const api = window.rplusDb || window.electronAPI;
  if (!api || typeof api.dbStatus !== 'function') return 'no_api';
  try {
    const status = await api.dbStatus();
    if (status && !isSqlcipherNativeReady(status)) return 'native_blocked';
    if (status && status.state === 'unlocked') return 'unlocked';
    if (status && status.state) return 'locked';
    return 'unknown';
  } catch {
    return 'unknown';
  }
}

/** User-facing copy when onboarding cannot load the clinical session. */
export async function describeOnboardingSessionBlock() {
  if (typeof window === 'undefined') {
    return 'Abre la base de datos local de R+ para continuar. No necesitas Nube ni ⇄.';
  }
  const gate = await readClinicalDbGateKind();
  if (gate === 'native_blocked') {
    return (
      'Esta instalación de R+ no cargó el módulo de base de datos (SQLCipher). ' +
      'Reinstala desde GitHub o usa Ajustes → Aplicación → Reinstalar versión actual.'
    );
  }
  if (gate === 'unlocked') {
    return (
      'La base local ya está abierta, pero la sesión clínica no inició. ' +
      'Pulsa Reintentar abajo o cierra R+ por completo (incluida la bandeja) y vuelve a abrir.'
    );
  }
  if (gate === 'locked') {
    return (
      'R+ está preparando el almacenamiento local de esta computadora. ' +
      'Pulsa Reintentar en unos segundos; no necesitas Nube ni ⇄.'
    );
  }
  if (gate === 'no_api') {
    return 'R+ no detectó el acceso a la base local. Reinicia la aplicación.';
  }
  return 'Abre la base de datos local de R+ para continuar. No necesitas Nube ni ⇄.';
}

/** Draw the card shown when session bootstrap failed (auto-unlock retries; no manual DB gate). */
export async function drawOnboardingSessionBlock(host) {
  const lead = await describeOnboardingSessionBlock();
  const gate = await readClinicalDbGateKind();
  drawSessionBlock(host, { lead, retry: gate !== 'native_blocked' });
}

export function wireOnboardingSessionRecoveryOnce(host) {
  if (!host || host._rpcSessionRecoveryWired) return;
  host._rpcSessionRecoveryWired = true;
  host.addEventListener('click', (ev) => {
    const retryBtn = ev.target.closest('#clinical-onboard-retry-session-btn');
    if (retryBtn) void showMainClinicalOnboarding();
  });
}

export function focusMainClinicalOnboarding() {
  const host = getClinicalOnboardingMainHost();
  if (!host) return false;
  host.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
  return true;
}

function ensureOnboardingMainHost() {
  const main = document.getElementById('main-area');
  if (!main) return null;

  let host = getClinicalOnboardingMainHost();
  if (!host) {
    host = document.createElement('div');
    host.id = CLINICAL_ONBOARDING_MAIN_ID;
    host.className = 'clinical-onboarding-main';
    host.setAttribute('role', 'region');
    host.setAttribute(
      'aria-label',
      isClinicalLocalOnlyMode(readRpcSettings())
        ? 'Configura tu perfil local'
        : 'Configura tu rotación'
    );
    main.prepend(host);
  }

  document.documentElement.classList.add(CLINICAL_ONBOARDING_ACTIVE_CLASS);
  setAppHeaderInert(true);
  return host;
}

async function mountSyncModeChoiceOnboarding(host) {
  await renderSyncModeChoicePanel(host);
  wireSyncModeOnboardingInteractions();
  void import('./settings-help/learn-hub.mjs').then((m) => {
    if (typeof m.syncLearnAprenderChrome === 'function') m.syncLearnAprenderChrome();
  });
}

/** Step 1 only needs rpc-settings — show before DB unlock / clinical bootstrap. */
export function showEarlySyncModeOnboardingIfNeeded() {
  if (typeof document === 'undefined' || !isDbMode()) return false;
  if (!needsClinicalSyncModeChoice()) return false;
  wireTeamsChangedListenerOnce();
  const host = ensureOnboardingMainHost();
  if (!host) return false;
  if (typeof window !== 'undefined' && window.__RPC_EARLY_SYNC_MODE_CHOSEN__) {
    const chosen = window.__RPC_EARLY_SYNC_MODE_CHOSEN__;
    delete window.__RPC_EARLY_SYNC_MODE_CHOSEN__;
    void refreshMainClinicalOnboardingIfNeeded();
    void chosen;
    return true;
  }
  if (host.querySelector('.clinical-onboard-mode-grid')) {
    wireSyncModeOnboardingInteractions();
    return true;
  }
  void mountSyncModeChoiceOnboarding(host);
  return true;
}

export async function refreshTeamOnboardingShellOnly() {
  if (!needsTeamOnboardingStep()) {
    hideMainClinicalOnboarding();
    return;
  }
  const main = document.getElementById('main-area');
  if (!main) return;

  let host = getClinicalOnboardingMainHost();
  if (!host) {
    await showMainClinicalOnboarding();
    return;
  }

  document.documentElement.classList.add(CLINICAL_ONBOARDING_ACTIVE_CLASS);
  setAppHeaderInert(true);
  if (host.querySelector('[data-team-onboard-open]')) return;

  const { renderTeamOnboardingInto, wireTeamOnboardingInteractions } = await import(
    './clinical-onboarding-team.mjs'
  );
  await renderTeamOnboardingInto(host, { skipCloudSync: true });
  wireTeamOnboardingInteractions(host);
}

export async function showMainClinicalOnboarding() {
  if (showMainClinicalOnboardingInflight) return showMainClinicalOnboardingInflight;
  showMainClinicalOnboardingInflight = showMainClinicalOnboardingBody().finally(() => {
    showMainClinicalOnboardingInflight = null;
  });
  return showMainClinicalOnboardingInflight;
}

/** Load memberships before gating — a joined team must suppress registro / paso 3. */
async function reloadClinicalTeamsBeforeGate() {
  try {
    const { fetchClinicalTeamsFromDb } = await import('../clinical-access-runtime.mjs');
    await fetchClinicalTeamsFromDb();
  } catch {
    /* session optional */
  }
}

async function resumeStoredCloudTokenIfPresent() {
  try {
    const { getCloudSyncToken } = await import('./cloud-sync/settings.mjs');
    if (!getCloudSyncToken()) return;
    const { tryResumeOnboardingFromStoredCloudToken } = await import(
      './clinical-onboarding-existing-login.mjs'
    );
    await tryResumeOnboardingFromStoredCloudToken();
    await reloadClinicalTeamsBeforeGate();
  } catch {
    /* resume optional */
  }
}

/** @returns {Promise<boolean>} true when the host is ready for the DB unlock + session steps */
async function ensureOnboardingDbUnlockedAndFlushed(host) {
  ensureOnboardingBootLoading(host, {
    title: 'Preparando R+',
    message: 'Preparando almacenamiento local…',
  });

  const dbReady = await ensureClinicalDbUnlocked();
  if (!dbReady.unlocked) {
    await drawOnboardingSessionBlock(host);
    wireOnboardingSessionRecoveryOnce(host);
    return false;
  }

  try {
    const { flushPendingClinicalOpsSnapshot } = await import('../clinical-ops-sync.mjs');
    const flushed = await flushPendingClinicalOpsSnapshot();
    if (flushed.changed) {
      document.dispatchEvent(new CustomEvent('rpc-clinical-ops-synced'));
    }
  } catch (_e) { void _e; }

  return true;
}

/** @returns {Promise<boolean>} true when a clinical panel session is confirmed */
async function ensureOnboardingPanelSession(host) {
  let sessionOk = await ensureClinicalPanelSession();
  if (!sessionOk) {
    await ensureClinicalDbUnlocked();
    sessionOk = await ensureClinicalPanelSession();
  }
  if (!sessionOk) {
    await drawOnboardingSessionBlock(host);
    wireOnboardingSessionRecoveryOnce(host);
    return false;
  }
  return true;
}

async function renderOnboardingRegistrationForm(host) {
  ensureOnboardingBootLoading(host, {
    title: 'Preparando R+',
    message: 'Cargando formulario…',
    stepperIndex: 2,
  });
  try {
    stopOnboardingBootProgress(host);
    if (bootProgressStopper) {
      bootProgressStopper();
      bootProgressStopper = null;
    }
    await animateOnboardingBootComplete(host, 'Listo');
    await renderOnboardingPanelInto(host);
    prefillRegistrationFromUrlParams();
    wireClinicalRegistrationForm();
    const rot = await import('./clinical-rotation-entry.mjs');
    rot.syncClinicalRotationEntryChrome();
  } catch (err) {
    drawLoadError(host, err instanceof Error ? err.message : 'Error al cargar.');
  }
}

async function showMainClinicalOnboardingBody() {
  wireTeamsChangedListenerOnce();

  if (needsClinicalSyncModeChoice()) {
    const host = ensureOnboardingMainHost();
    if (host) await mountSyncModeChoiceOnboarding(host);
    return;
  }

  await reloadClinicalTeamsBeforeGate();
  if (needsOnboardingShell()) {
    await resumeStoredCloudTokenIfPresent();
  }
  // Until the session is loaded the gate says "no profile". Load it before drawing,
  // or a set-up user sees the page turn into "Preparando R+" and back at every start.
  if (needsOnboardingShell() && !getClinicalOnboardingMainHost()) await ensureClinicalPanelSession();

  if (!needsOnboardingShell()) {
    hideMainClinicalOnboarding();
    return;
  }

  const host = ensureOnboardingMainHost();
  if (!host) return;

  if (!(await ensureOnboardingDbUnlockedAndFlushed(host))) return;
  if (!(await ensureOnboardingPanelSession(host))) return;
  await renderOnboardingRegistrationForm(host);
}

async function syncChromeAfterOnboardingChange() {
  try {
    const rot = await import('./clinical-rotation-entry.mjs');
    if (typeof rot.syncClinicalRotationEntryChrome === 'function') rot.syncClinicalRotationEntryChrome();
  } catch (_e) { void _e; }
  try {
    const settings = await import('./settings-help/settings-dropdown.mjs');
    if (typeof settings.syncTeamSyncHeaderButton === 'function') {
      settings.syncTeamSyncHeaderButton();
    }
  } catch (_e) { void _e; }
}

export async function refreshMainClinicalOnboardingIfNeeded() {
  // Join/create dispatch rpc-clinical-teams-changed before session.teams is reloaded —
  // refresh from SQLCipher first or the team step stays up until a full page reload.
  try {
    const { fetchClinicalTeamsFromDb } = await import('../clinical-access-runtime.mjs');
    await fetchClinicalTeamsFromDb();
  } catch {
    /* session optional */
  }
  if (!needsOnboardingShell()) {
    hideMainClinicalOnboarding();
    await syncChromeAfterOnboardingChange();
    return;
  }
  if (!needsProfileOnboarding() && needsTeamOnboardingStep()) {
    await refreshTeamOnboardingShellOnly();
    await syncChromeAfterOnboardingChange();
    return;
  }
  await showMainClinicalOnboarding();
  await syncChromeAfterOnboardingChange();
}
