import { userHasJoinedTeam } from './panel-conexion-html.mjs';
import { applyConexionView } from './panel-conexion-views.mjs';
import { mountEquipoTeamsPanel } from './panel-equipo-embed.mjs';
import { wireClinicalTeamsFormDelegation } from '../clinical-teams/teams-roster-form-delegation.mjs';
import {
  handleRegister,
  handleLogin,
  handleRecover,
  handleRegenerateRecovery,
  handleCreateRoom,
  handleJoinRoom,
  handleLeaveRoom,
  handleLogout,
  handleOpenRotation,
  renderAfterAuth,
  ensureRoomEncryptionBackfill,
} from './panel-conexion-handlers.mjs';
import { mountCloudMobileInviteInHost } from './panel-mobile-invite.mjs';
import { mountInternoQrPanelInHost } from './panel-interno-qr.mjs';
import { refreshCloudSyncDiagnostics } from './panel-cloud-diagnostics.mjs';
import { hydrateRoomDeksFromPersistence } from './room-dek.mjs';
import { getStoredRoomDeks } from './settings.mjs';
import { nubeSessionUser } from './user-settings-sync.mjs';
import { otherLocalUsername } from './identity-bridge.mjs';
import { getSharedNubeRuntime } from './panel-conexion-runtime.mjs';
import { copyToClipboardSafe } from '../soap-estado.mjs';

/** «Sincronizar ahora»: one push + pull cycle on the shared runtime. @param {HTMLElement} section @param {object} ui */
async function runSyncNow(section, ui) {
  const runtime = getSharedNubeRuntime();
  if (!runtime) {
    ui.startRuntime?.();
    return;
  }
  const btn = section.querySelector('[data-cloud-action="sync-now"]');
  if (btn) btn.disabled = true;
  try {
    await runtime.syncCycle();
  } catch {
    ui.toast?.('No se pudo sincronizar. Tus cambios siguen guardados aquí.', 'error');
  } finally {
    ui.refreshStatusChipFromRuntime?.();
    const fresh = section.querySelector('[data-cloud-action="sync-now"]');
    if (fresh) fresh.disabled = false;
  }
}

/** @param {HTMLElement} section @param {object} ui */
async function copyRoomCode(section, ui) {
  const code = section.querySelector('[data-cloud-room-code]')?.textContent.trim() || '';
  if (!code || code === '—') return;
  const ok = await copyToClipboardSafe(code);
  ui.toast?.(ok ? 'Código copiado.' : 'No se pudo copiar el código.', ok ? 'success' : 'error');
}

/** @param {HTMLElement} section @param {object} deps @param {object} ui */
export function buildConexionGoView(section, deps, ui) {
  return function goView(view) {
    applyConexionView(section, view, {
      onAdmin: ui.ensureAdminOpen,
      onMobile() {
        mountCloudMobileInviteInHost(
          section.querySelector('[data-cloud-mobile-invite-host]'),
          { runtime: deps.runtime }
        );
      },
      onInternoQr() {
        mountInternoQrPanelInHost(
          section.querySelector('[data-cloud-interno-qr-host]'),
          { runtime: deps.runtime }
        );
      },
      onNube() {
        refreshCloudSyncDiagnostics(section.querySelector('[data-cloud-nube-diagnostics-host]'), {
          toast: ui.toast,
        });
      },
      onEquipo() {
        mountEquipoTeamsPanel(section.querySelector('[data-cloud-equipo-host]'), {
          toast: ui.toast,
        });
      },
      onStatusHome() {
        ui.refreshStatusChipFromRuntime?.();
      },
    });
  };
}

/** @param {object} handlerDeps @param {object} ui @param {(view: string) => void} goView */
function buildConexionClickActions(handlerDeps, ui, goView) {
  return {
    register: () => void handleRegister(handlerDeps),
    login: () => void handleLogin(handlerDeps),
    recover: () => void handleRecover(handlerDeps),
    'regenerate-recovery': () => void handleRegenerateRecovery(handlerDeps),
    'create-room': () => void handleCreateRoom(handlerDeps),
    'join-room': () => void handleJoinRoom(handlerDeps),
    'leave-room': () => void handleLeaveRoom(handlerDeps),
    logout: () => void handleLogout(handlerDeps),
    'open-rotation': () => void handleOpenRotation(ui.toast),
    'toggle-admin': () => void ui.ensureAdminOpen?.(),
    'sync-now': () => void runSyncNow(handlerDeps.section, ui),
    'copy-room-code': () => void copyRoomCode(handlerDeps.section, ui),
    'nav-options': () => goView('options'),
    'nav-back': () => {
      const cur = handlerDeps.section.dataset.cloudView || 'status';
      goView(cur === 'options' ? 'status' : 'options');
    },
    'save-url': () => {
      void ui.saveUrlFromUi().then(function () {
        ui.toast?.('URL guardada', 'success');
      });
    },
  };
}

/** @param {HTMLElement} section @param {object} deps @param {object} ui */
export function wireConexionClicks(section, deps, ui) {
  const handlerDeps = {
    renderLanPanel: deps.renderLanPanel,
    section,
    normalizedSala: ui.normalizedSala,
    toast: ui.toast,
    getApi: deps.getApi,
    getUserSala: deps.getUserSala,
    getCloudSyncToken: deps.getCloudSyncToken,
    setCloudSyncToken: deps.setCloudSyncToken,
    getCloudSyncRemember: deps.getCloudSyncRemember,
    clearCloudSyncSession: deps.clearCloudSyncSession,
    getCloudSyncRoomId: deps.getCloudSyncRoomId,
    setCloudSyncRoomId: deps.setCloudSyncRoomId,
    getCloudSyncRoomSnapshot: deps.getCloudSyncRoomSnapshot,
    setCloudSyncRoomSnapshot: deps.setCloudSyncRoomSnapshot,
    getCloudSyncRevision: deps.getCloudSyncRevision,
    setCloudSyncRevision: deps.setCloudSyncRevision,
    onCloudRoomChange: deps.onCloudRoomChange,
    saveUrlFromUi: ui.saveUrlFromUi,
    tryAutoEnsureTurnRoom: ui.tryAutoEnsureTurnRoom,
    renderConnected: ui.renderConnected,
    renderDisconnected: ui.renderDisconnected,
    startRuntime: ui.startRuntime,
    stopRuntime: ui.stopRuntime,
    setCloudUser: ui.setCloudUser,
    getCloudUser: ui.getCloudUser,
    handleOpenRotation: () => handleOpenRotation(ui.toast),
    renderAfterAuth() { renderAfterAuth(handlerDeps); },
  };
  const goView = buildConexionGoView(section, deps, ui);
  const clickActions = buildConexionClickActions(handlerDeps, ui, goView);

  function onCloudActionClick(ev) {
    const btn = ev.target instanceof Element ? ev.target.closest('[data-cloud-action]') : null;
    if (!btn) return;
    // Modal-head back lives outside the section; still handle it here.
    if (!section.contains(btn) && btn.id !== 'btn-connection-dropdown-back') return;
    const action = btn.getAttribute('data-cloud-action');
    if (action === 'nav-view') {
      const view = btn.getAttribute('data-cloud-view');
      if (view) goView(view);
      return;
    }
    if (action && clickActions[action]) clickActions[action]();
  }

  section.addEventListener('click', onCloudActionClick);
  // The dropdown contains the section: only take clicks from outside it (the
  // modal-head back button), or every in-section action runs twice — two
  // logouts, two recoveries each rotating the recovery code.
  document.getElementById('connection-dropdown')?.addEventListener('click', (ev) => {
    if (!section.isConnected) return;
    if (ev.target instanceof Node && section.contains(ev.target)) return;
    onCloudActionClick(ev);
  });
  wireClinicalTeamsFormDelegation(section);
}

/** @param {HTMLElement} section @param {() => string} getToken */
async function refreshDisconnectedNextStep(section, getToken) {
  const next = section.querySelector('.cloud-sync-next-step');
  if (userHasJoinedTeam() && next) next.remove();
  else if (!userHasJoinedTeam() && !next) {
    const anchor = section.querySelector('.cloud-sync-account');
    if (anchor && getToken()) {
      const view = await import('./connection-panel-view.jsx');
      if (anchor.isConnected && !section.querySelector('.cloud-sync-next-step') && !userHasJoinedTeam()) view.insertNextStepAfter(anchor);
    }
  }
}

/** @param {HTMLElement} section @param {object} deps @param {object} ui */
export function wireTeamsChangedListener(section, deps, ui) {
  document.addEventListener('rpc-clinical-teams-changed', function onTeamsChanged() {
    if (!section.isConnected) return;
    void showRealNubeUser(section, deps, ui); // the local user may have changed
    const roomId = deps.getCloudSyncRoomId();
    if (roomId && deps.getCloudSyncToken()) {
      // Equipo roster refresh is owned by wireClinicalTeamsControls → refreshTeamsUiAfterChange.
      // Remounting here (skeleton) caused intermittent flashes while Equipo was open.
      return;
    }
    if (deps.getCloudSyncToken()) {
      void refreshDisconnectedNextStep(section, deps.getCloudSyncToken);
      ui.renderDisconnected();
    }
  });
}

/**
 * Local snapshot for instant Conexión chrome (no network wait).
 * @param {object} deps
 * @param {string} normalizedSala
 */
function snapField(snap, field, fallback = '') {
  return String((snap && snap[field]) || fallback);
}

export function localRoomFromSession(deps, normalizedSala) {
  const roomId = deps.getCloudSyncRoomId();
  const token = deps.getCloudSyncToken();
  if (!roomId || !token) return null;
  const snap = deps.getCloudSyncRoomSnapshot ? deps.getCloudSyncRoomSnapshot() : null;
  const revision = Number(deps.getCloudSyncRevision() || 0) || 0;
  return {
    id: String(roomId),
    revision,
    sala: snapField(snap, 'sala', normalizedSala || ''),
    code: snapField(snap, 'code'),
    turnKey: snapField(snap, 'turnKey'),
    name: snapField(snap, 'name'),
    role: snapField(snap, 'role'),
  };
}

/** Reconcile sticky roomId with canonical sala+month room (ensure-turn). */
function reconcileCanonicalCloudRoom(section, deps, ui, cachedRoomId) {
  if (typeof ui.tryAutoEnsureTurnRoom !== 'function') return;
  const snapCode = String(deps.getCloudSyncRoomSnapshot?.()?.code || '').trim();
  void ui.tryAutoEnsureTurnRoom().then(function (room) {
    if (!room || !section.isConnected) return;
    const nextId = String(room.id || '').trim();
    const cachedId = String(cachedRoomId || '').trim();
    const roomCode = String(room.code || '').trim();
    // A code an admin changed arrives here too: show it, not the stale one.
    if (roomCode && (roomCode !== snapCode || (nextId && nextId !== cachedId))) {
      ui.renderConnected(room);
    }
  });
}

/**
 * After a restart (or a change of local user) the panel only knows the local user: ask Nube who is
 * signed in, and redraw when the account row or its warning is no longer right.
 */
async function showRealNubeUser(section, deps, ui) {
  if (!deps.getCloudSyncToken()) return;
  let user = await nubeSessionUser().catch(() => null);
  // A difference can be an @usuario changed a moment ago: ask again before warning.
  if (otherLocalUsername(user?.username)) user = await nubeSessionUser({ fresh: true }).catch(() => null);
  if (!user?.username || !section.isConnected || !deps.getCloudSyncToken()) return;
  ui.setCloudUser({ username: user.username, displayName: user.displayName || '' });
  const key = `${user.username}|${otherLocalUsername(user.username)}`;
  const drawn = section._nubeUserKey || `${user.username}|`;
  section._nubeUserKey = key;
  if (key === drawn) return;
  const room = localRoomFromSession(deps, ui.normalizedSala);
  if (room) ui.renderConnected(room);
  else ui.renderDisconnected();
}

/** @param {HTMLElement} section @param {object} deps @param {object} ui */
export function bootstrapConexionState(section, deps, ui) {
  void showRealNubeUser(section, deps, ui);
  const roomId = deps.getCloudSyncRoomId();
  if (roomId && deps.getCloudSyncToken()) {
    // Restore any room DEKs held from a prior run — skips re-asking for the Nube
    // password when the room's content is encrypted. Fire-and-forget: decrypt call
    // sites read the cache lazily, no render needs to wait on this.
    void hydrateRoomDeksFromPersistence(getStoredRoomDeks());
    reconcileCanonicalCloudRoom(section, deps, ui, roomId);
    const optimistic = localRoomFromSession(deps, ui.normalizedSala);
    if (optimistic) {
      // Local snapshot is enough — skip getRoom (saves Free-tier requests).
      // Membership is validated on the next pull/push cycle.
      ui.renderConnected(optimistic);
      // Runs on every plain reconnect, not just a fresh login — a remembered
      // session used to skip this path entirely, leaving daily-used rooms
      // unlocked. No request once this device holds the key and saw no plaintext.
      void ensureRoomEncryptionBackfill({ getApi: deps.getApi, toast: ui.toast }, optimistic);
      return;
    }
    void deps
      .getApi()
      .getRoom(roomId)
      .then(function (data) {
        if (!section.isConnected) return;
        ui.setCloudUser(null);
        const room = data.room || data;
        ui.renderConnected(room);
        void ensureRoomEncryptionBackfill({ getApi: deps.getApi, toast: ui.toast }, room);
      })
      .catch(function (err) {
        if (!section.isConnected) return;
        const status = Number(err && err.status) || 0;
        // Only drop Recuérdame / auth on real auth failures — network or
        // missing-room errors must not wipe the persisted token.
        if (status === 401 || status === 403) {
          deps.clearCloudSyncSession();
          deps.onCloudRoomChange?.(false);
          ui.renderDisconnected();
          return;
        }
        deps.onCloudRoomChange?.(false);
        ui.renderDisconnected();
        void ui.tryAutoEnsureTurnRoom?.().then(function (room) {
          if (room && section.isConnected) ui.renderConnected(room);
        });
      });
    return;
  }
  if (deps.getCloudSyncToken()) {
    ui.renderDisconnected();
    void ui.tryAutoEnsureTurnRoom().then(function (room) {
      if (room && section.isConnected) ui.renderConnected(room);
    });
    return;
  }
  ui.renderDisconnected();
}

/**
 * @param {HTMLElement} section @param {object} deps @param {(msg: string, kind?: string) => void} toast
 * @param {{ renderConnected?: (room: object) => void }} [extra] — renderConnected/renderDisconnected
 *   live on the `ui` object built in panel-conexion.mjs, not on the base `deps` contract; the "Red"
 *   tab's room switch (joinRoomByCode) needs a real renderConnected or it throws on switch.
 */
export function mountAdminShell(section, deps, toast, extra = {}) {
  /** @type {ReturnType<import('./panel-admin.mjs').mountCloudAdminPanel> | null} */
  let adminMount = null;
  async function ensureAdminOpen() {
    const host = section.querySelector('[data-cloud-admin-host]');
    if (!host) return;
    // renderConnected (e.g. after the Red tab's «Abrir expediente» joins a room)
    // rebuilds the ⇄ panel with a fresh, empty host: a panel mounted in the old
    // DOM would only refresh itself off-screen and Administración stayed blank.
    if (!adminMount || !host.contains(adminMount.root)) {
      const { mountCloudAdminPanel } = await import('./panel-admin.mjs');
      host.textContent = '';
      // Full deps (not just getApi) so the "Red" tab can switch this
      // device's active room — see joinRoomByCode in panel-conexion-handlers.mjs.
      adminMount = mountCloudAdminPanel(host, { ...deps, ...extra, toast });
    } else {
      // renderConnected rebuilds the section (room switch, re-login): move the
      // live admin into the new host instead of refreshing a detached one.
      if (!host.contains(adminMount.root)) {
        host.textContent = '';
        host.appendChild(adminMount.root);
      }
      adminMount.refresh?.();
    }
  }
  return { ensureAdminOpen, toggleAdminPanel: ensureAdminOpen };
}
