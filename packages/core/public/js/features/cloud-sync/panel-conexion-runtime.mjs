import { startCloudSyncRuntime } from './sync-runtime.mjs';
import { OUTBOX_STORAGE_KEY } from './outbox.mjs';
import { createSqlcipherOutbox } from './outbox-sqlcipher.mjs';
import { configureCloudMutateBridge, scheduleInitialCloudSeed } from './mutate-bridge.mjs';
import { applyCloudPullResult } from './pull-apply.mjs';
import { clinicalSessionContext } from '../../clinical-session-context.mjs';
import { getCloudSyncClientId } from './client-id.mjs';
import { getCloudSyncUrl, getCloudSyncRoomSnapshot, setStoredRoomDeks } from './settings.mjs';
import { ensureOwnerRoomKey } from './room-dek-migrate.mjs';
import { exportCachedDeksForPersistence } from './room-dek.mjs';
import { withTombstoneCoalesce } from './outbox-tombstones.mjs';

/** @type {ReturnType<typeof createSqlcipherOutbox> | null} */
let sharedOutbox = null;

/** @type {ReturnType<typeof startCloudSyncRuntime> | null} */
let sharedRuntime = null;

/** Deps of the last start, so a room change can restart the same runtime on the new room. */
let lastStartDeps = null;

function ensureSharedOutbox() {
  if (sharedOutbox) return sharedOutbox;
  try {
    localStorage.removeItem(OUTBOX_STORAGE_KEY);
  } catch {
    /* ignore bloated legacy outbox */
  }
  const sqlOutbox = createSqlcipherOutbox();
  sharedOutbox = withTombstoneCoalesce(sqlOutbox);
  void sqlOutbox.hydrate();
  return sharedOutbox;
}

/**
 * The Conexión panel's chip + header renderer. Autostart and onboarding start the
 * shared runtime with a no-op onStatus, so without this the chip stayed on
 * «Nube al día» while the Worker was down and changes were queued.
 * @type {((status: string, detail?: string) => void) | null}
 */
let statusListener = null;

async function paintHeaderIcon() {
  const [{ resolveCloudConexionChipStatus }, { applyHeaderTeamSyncVisual }] = await Promise.all([
    import('./cloud-sync-status-snapshot.mjs'),
    import('./cloud-sync-header-chrome.mjs'),
  ]);
  const live = resolveCloudConexionChipStatus();
  applyHeaderTeamSyncVisual(live.status, live.transport, sharedOutbox?.list?.()?.length || 0);
}

/** @param {((status: string, detail?: string) => void) | null} fn */
export function setSharedNubeStatusListener(fn) {
  statusListener = fn;
}

/**
 * The owner's sala gets its key on any online moment, not only a sign-in.
 * @param {object} api @param {string} roomId @param {(msg: string, kind?: string) => void} toast
 */
async function keyOwnerRoomIfNeeded(api, roomId, toast) {
  const snap = getCloudSyncRoomSnapshot();
  if (!snap || String(snap.id) !== String(roomId)) return;
  const result = await ensureOwnerRoomKey(api, { ...snap, id: String(roomId) }, getCloudSyncClientId());
  if (!result) return;
  setStoredRoomDeks(await exportCachedDeksForPersistence());
  if (result.remaining > 0) {
    toast('Sala ' + (snap.sala || snap.code) + ': algunos datos aún no están protegidos. Se reintenta solo.', 'error');
  }
}

/**
 * @param {{
 *   getApi: () => ReturnType<import('./api-client.mjs').createCloudSyncApi>,
 *   getCloudSyncRoomId: () => string,
 *   getCloudSyncToken: () => string,
 *   getCloudSyncRevision: () => number,
 *   setCloudSyncRevision: (revision: number) => void,
 *   onStatus?: (status: string) => void,
 *   toast?: (msg: string, kind?: string) => void,
 * }} deps
 */
export function startSharedNubeRuntime(deps) {
  const roomId = deps.getCloudSyncRoomId();
  const token = deps.getCloudSyncToken();
  if (!roomId || !token) return null;
  lastStartDeps = deps;
  void import('./turn-rollover.mjs').then((m) => m.startTurnRolloverWatch({ toast: deps.toast })).catch(() => {});
  const api = deps.getApi();
  if (!api || typeof api.pull !== 'function' || typeof api.push !== 'function') return null;
  if (sharedRuntime) {
    sharedRuntime.stop();
    sharedRuntime = null;
  }
  ensureSharedOutbox();
  const toast = typeof deps.toast === 'function' ? deps.toast : function () {};
  sharedRuntime = startCloudSyncRuntime({
    api,
    outbox: sharedOutbox,
    getRoomId: deps.getCloudSyncRoomId,
    getRevision: deps.getCloudSyncRevision,
    setRevision: deps.setCloudSyncRevision,
    onStatus: function (status, detail) {
      deps.onStatus?.(status, detail);
      if (statusListener && statusListener !== deps.onStatus) statusListener(status, detail);
      // Before Conexión is first opened nothing else paints the header icon.
      else if (!statusListener) void paintHeaderIcon();
    },
    applyPullResult: async function (result) {
      try {
        await applyCloudPullResult(result);
      } catch {
        toast('No se pudieron aplicar los cambios de la nube.', 'error');
      }
    },
    liveRoomWs: {
      getBaseUrl: getCloudSyncUrl,
      getToken: deps.getCloudSyncToken,
    },
    deferBootCycle: true,
    onCycleOk: function () {
      return keyOwnerRoomIfNeeded(api, deps.getCloudSyncRoomId(), toast);
    },
  });
  configureCloudMutateBridge({
    outbox: sharedOutbox,
    getRevision: deps.getCloudSyncRevision,
    noteEditing: function () {
      sharedRuntime?.noteLocalMutation?.();
    },
    // Same path as "Forzar sincronización": push outbox + pull peers (not push-only).
    flush: function () {
      sharedRuntime?.noteLocalMutation?.();
      return sharedRuntime?.syncCycle();
    },
    getActorId: function () {
      return String(clinicalSessionContext.user?.user_id || getCloudSyncClientId() || 'local');
    },
  });
  void import('./detach-stale-room-membership.mjs').then(function (mod) {
    return mod.detachLanLiveSyncForNube();
  });
  void (async function runInitialCloudSyncAndPrune() {
    try {
      await sharedRuntime?.syncCycle();
    } catch {
      /* pull optional on connect */
    }
    try {
      await scheduleInitialCloudSeed();
    } catch {
      /* seed optional on connect */
    }
    try {
      // Brief pause after census/lab commit — avoids stacked writes + 503 on equipos push.
      await new Promise(function (resolve) {
        setTimeout(resolve, 4000);
      });
      // Teams live in sala rooms (not only the census room) — seed pull+push on connect
      // so peers see equipos without waiting for a local Mi rotación edit.
      const { syncCloudClinicalOpsOnConnect } = await import('./cloud-clinical-ops-sala.mjs');
      await syncCloudClinicalOpsOnConnect();
    } catch {
      /* clinicalOps directory optional */
    }
    try {
      const access = await import('../../clinical-access-runtime.mjs');
      const pruned = access.prunePatientsOutsideClinicalScope?.() || 0;
      if (pruned > 0 && typeof access.refreshDesktopPatientListAfterScopePrune === 'function') {
        await access.refreshDesktopPatientListAfterScopePrune();
      }
    } catch {
      /* scope prune optional */
    }
  })();
  return sharedRuntime;
}

export function stopSharedNubeRuntime() {
  if (sharedRuntime) {
    sharedRuntime.stop();
    sharedRuntime = null;
  }
}

/**
 * The device moved to another room (new month or sala) while the runtime was running.
 * The open WebSocket and the runtime's state belong to the old room: start again on
 * the new one (new socket, first pull from 0, census seeded into the new room).
 * @returns {boolean} true when a running runtime was restarted
 */
export function restartSharedNubeRuntimeForRoomChange() {
  if (!sharedRuntime || !lastStartDeps) return false;
  startSharedNubeRuntime(lastStartDeps);
  return true;
}

export function getSharedNubeRuntime() {
  return sharedRuntime;
}

export function getSharedNubeOutbox() {
  return sharedOutbox;
}

/**
 * @param {{
 *   getApi: () => ReturnType<import('./api-client.mjs').createCloudSyncApi>,
 *   getCloudSyncRoomId: () => string,
 *   getCloudSyncToken: () => string,
 *   getCloudSyncRevision: () => number,
 *   setCloudSyncRevision: (revision: number) => void,
 *   onStatus: (status: string) => void,
 *   toast: (msg: string, kind?: string) => void,
 * }} deps
 */
export function createNubeRuntime(deps) {
  function stopRuntime() {
    stopSharedNubeRuntime();
  }

  function startRuntime() {
    startSharedNubeRuntime(deps);
  }

  return { startRuntime, stopRuntime };
}
