/** @typedef {'idle' | 'syncing' | 'pending' | 'offline' | 'error'} CloudSyncStatus */

import { createRoomSyncWs } from './room-sync-ws.mjs';
import { createCloudPollScheduler } from './sync-runtime-schedule.mjs';
import { cloudSyncErrorMessage } from './cloud-sync-error-text.mjs';
import { isCloudTransientServerError, isCloudUnreachableError } from './cloud-sync-timing.mjs';
import { createPullPush, dropPullValuesOlderThanPending, isCloudRevisionStaleError } from './sync-runtime-pull-push.mjs';
import { decryptOpsFromPull, hasLockedOpValue } from './cloud-sync-crypto-wire.mjs';
import { cloudOversizeDocCount } from './cloud-med-receta-index.mjs';
import { getCachedRoomDek, markRoomUnprotected, notePulledPlaintext } from './room-dek.mjs';
import {
  cloudSyncErrorCode,
  getLastCloudPushAt,
  noteCloudSyncCycle,
  noteCloudSyncTransport,
  noteCloudSyncWsSignal,
  recordCloudSyncError,
  recordCloudSyncTrace,
} from './cloud-sync-diagnostics.mjs';

export { isCloudRevisionStaleError };

/** Only worth mentioning once the last push is stale enough to notice. */
const STALE_PUSH_DETAIL_MS = 2 * 60_000;

/**
 * @param {number} pendingOps
 */
function pendingDetailText(pendingOps) {
  if (!pendingOps) return '';
  let text = `${pendingOps} cambios sin enviar`;
  const lastPushAt = getLastCloudPushAt();
  if (lastPushAt) {
    const ageMs = Date.now() - new Date(lastPushAt).getTime();
    if (ageMs >= STALE_PUSH_DETAIL_MS) {
      text += ` · último envío hace ${Math.floor(ageMs / 60_000)} min`;
    }
  }
  return text;
}

/**
 * @param {import('./outbox.mjs').createOutbox extends () => infer O ? O : never} outbox
 * @param {(status: CloudSyncStatus, detail?: string) => void} setStatus
 */
function createOutboxSync(outbox, setStatus) {
  function pendingCount() {
    return outbox.list().length;
  }

  function pendingOpsCount() {
    return outbox.list().reduce(
      (sum, row) => sum + (Array.isArray(row?.ops) ? row.ops.length : 0),
      0
    );
  }

  function refreshIdleStatus() {
    const tooBig = cloudOversizeDocCount();
    if (tooBig > 0) {
      setStatus(
        'pending',
        tooBig === 1
          ? 'Una nota pasa el límite de 96 KB. Se queda en esta computadora.'
          : `${tooBig} notas pasan el límite de 96 KB. Se quedan en esta computadora.`
      );
      return;
    }
    const detail = pendingDetailText(pendingOpsCount());
    if (!navigator.onLine) {
      setStatus(pendingCount() > 0 ? 'pending' : 'offline', detail);
      return;
    }
    setStatus(pendingCount() > 0 ? 'pending' : 'idle', detail);
  }

  return { pendingCount, pendingOpsCount, refreshIdleStatus };
}

/**
 * @param {object} ctx
 */
function createSyncCycleController(ctx) {
  const {
    stopped,
    getRoomId,
    setStatus,
    outboxSync,
    flushOutbox,
    pullLatest,
    failCycle,
    getScheduler,
    cycleInflightRef,
    onCycleOk,
  } = ctx;

  /** Push-only while hidden; always re-arms the poll timer. */
  async function runHiddenCycle() {
    const scheduler = getScheduler();
    if (outboxSync.pendingCount() > 0 && navigator.onLine) {
      try {
        setStatus('syncing');
        await flushOutbox();
        outboxSync.refreshIdleStatus();
        scheduler.noteSuccess();
        noteCloudSyncCycle(true);
      } catch (err) {
        failCycle(err);
      }
      return;
    }
    scheduler.armNextTimer(false);
  }

  async function runSyncCycleBody() {
    const scheduler = getScheduler();
    try {
      setStatus('syncing');
      const pending = outboxSync.pendingCount() > 0;
      if (pending) {
        await flushOutbox();
        await pullLatest();
      } else {
        await pullLatest();
        await flushOutbox();
      }
      outboxSync.refreshIdleStatus();
      scheduler.noteSuccess();
      noteCloudSyncCycle(true);
      if (onCycleOk) void Promise.resolve().then(onCycleOk).catch(() => {});
      return true;
    } catch (err) {
      failCycle(err);
      return false;
    }
  }

  let rerun = false;
  /** A flush that joined mid-cycle may have queued ops after our push step: run again for them. */
  async function runSyncCycleLoop() {
    let ok;
    do {
      rerun = false;
      ok = await runSyncCycleBody();
    } while (ok && rerun && !stopped() && outboxSync.pendingCount() > 0);
    return ok;
  }

  /**
   * @param {{ full?: boolean }} [opts] full: pull even while the window is hidden
   * @returns {Promise<boolean|null>} true after a good pull + push; false when the cycle
   *   failed or did not pull (offline, hidden push-only); null with nothing to sync
   */
  async function syncCycle(opts) {
    const scheduler = getScheduler();
    if (stopped()) return null;
    if (!getRoomId()) {
      scheduler.armNextTimer(false);
      return null;
    }
    const hidden =
      typeof document !== 'undefined' && document.visibilityState !== 'visible';
    if (hidden && opts?.full !== true) {
      await runHiddenCycle();
      return false;
    }
    if (!navigator.onLine) {
      setStatus(outboxSync.pendingCount() > 0 ? 'pending' : 'offline');
      scheduler.armNextTimer(false);
      return false;
    }
    if (cycleInflightRef.current) {
      rerun = true;
      return cycleInflightRef.current;
    }
    cycleInflightRef.current = runSyncCycleLoop().finally(function () {
      cycleInflightRef.current = null;
    });
    return cycleInflightRef.current;
  }

  return { syncCycle };
}

/**
 * @param {object} ctx
 * @param {{ deferBootCycle?: boolean }} [opts]
 */
function attachSyncRuntimeListeners(ctx, opts = {}) {
  const { syncCycle, scheduler, pace, outboxSync, roomWs, getCurrentStatus } = ctx;

  function onOnline() {
    roomWs?.resume?.({ force: true });
    void syncCycle();
  }
  function onVisibility() {
    if (document.visibilityState === 'visible') {
      roomWs?.resume?.();
      void syncCycle();
    } else {
      roomWs?.pause?.();
    }
  }
  /** Electron often keeps visibility=visible while unfocused — still pull on focus. */
  function onWindowFocus() {
    roomWs?.resume?.();
    void syncCycle();
  }

  function noteLocalMutation() {
    pace.markLocalWrite();
    if ((outboxSync.pendingCount() > 0 || cloudOversizeDocCount() > 0) && getCurrentStatus() === 'idle') {
      outboxSync.refreshIdleStatus();
    }
    scheduler.armNextTimer(false);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onVisibility);
  }
  outboxSync.refreshIdleStatus();
  if (!opts.deferBootCycle) {
    void syncCycle();
  }
  scheduler.armNextTimer(false);

  return {
    noteLocalMutation,
    detach() {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('focus', onWindowFocus);
        document.removeEventListener('visibilitychange', onVisibility);
      }
    },
  };
}

/**
 * @param {() => ReturnType<typeof createCloudPollScheduler>} getScheduler
 * @param {(status: CloudSyncStatus, detail?: string) => void} setStatus
 */
export function createSyncFailCycle(getScheduler, setStatus, pendingCount, getRoomId) {
  return function failCycle(err) {
    const scheduler = getScheduler();
    const transient = isCloudTransientServerError(err);
    const rate429 = Number(err && typeof err === 'object' ? err.status : 0) === 429;
    const msg = rate429
      ? 'Nube ocupada (límite de peticiones). Reintento automático más lento.'
      : transient
        ? 'Servidor Nube saturado. Reintento automático en breve.'
        : cloudSyncErrorMessage(err, 'Error de sincronización con la nube.');
    const backoff = transient || rate429 || scheduler.isRateLimitedError(err);
    if (backoff) {
      recordCloudSyncTrace('rate_limit', { message: msg });
    } else {
      recordCloudSyncError({
        op: 'cycle',
        code: cloudSyncErrorCode(err),
        message: msg,
      });
    }
    const pending = pendingCount() > 0;
    if (backoff && pending) {
      // Ops are still sitting in the outbox, not lost — "Pendiente" (with the
      // saturation reason as detail) is honest here; "Error" would read as a
      // sync failure the owner needs to act on.
      setStatus('pending', msg);
    } else if (pending && isCloudUnreachableError(err)) {
      // Same reasoning: queued ops go out on reconnect, nothing for the owner to fix.
      setStatus('pending', 'Sin conexión con el servidor Nube. Se enviará al reconectar.');
    } else if (transient && !pending) {
      setStatus('idle');
    } else {
      setStatus('error', msg);
    }
    scheduler.noteFailure(err);
    noteCloudSyncCycle(false);
    if (getRoomId) rejoinIfNotMember(err, getRoomId());
  };
}

/** Room deleted or left elsewhere: ask once for this month's room (ensure-turn-room.mjs). */
function rejoinIfNotMember(err, roomId) {
  if (cloudSyncErrorCode(err) !== 'not_member') return;
  void import('./ensure-turn-room.mjs')
    .then(async (m) => m.rejoinTurnRoomAfterNotMember(roomId, (await import('../../ui-toast.mjs')).showToast))
    .catch(() => {});
}

/**
 * Applies ops the WS broadcast carried directly (Part C) — same apply path a
 * normal pull already uses, decrypted the same way. Bumping the local revision
 * on success is what makes the debounced revision-hint queued alongside this
 * same message a no-op instead of a redundant extra pull (see
 * room-sync-ws-internals.mjs's handleMessage). Any failure here (bad/missing
 * DEK, apply error) is swallowed — that debounced signal is the safety net and
 * still fires a normal pullLatest() a moment later.
 * @param {object} deps @param {object} ctx @param {unknown[]} ops @param {number} revision
 */
async function applyRoomWsOpsMessage(deps, ctx, ops, revision) {
  const local = Number(deps.getRevision() ?? 0);
  if (!Number.isFinite(revision) || revision <= local) return;
  // One broadcast carries one revision's ops. After a missed one (reconnect, or
  // our own push answered with needPull) the ops still apply — last-writer-wins,
  // safe to see again — but the revision stays put so the next pull asks for the gap.
  const contiguous = revision === local + 1;
  try {
    const roomId = ctx.getRoomId();
    const dek = roomId ? getCachedRoomDek(roomId) : null;
    notePulledPlaintext(roomId, dek, { ops });
    const decrypted = await decryptOpsFromPull(dek, ops);
    // gap: past local + 1, so the copy may lack a missed change (repush waits, cloud-clinical-ops-sala).
    const wsResult = { ops: decrypted, revision, gap: !contiguous, roomId };
    dropPullValuesOlderThanPending(wsResult, deps.outbox?.list?.());
    if (deps.applyPullResult) await deps.applyPullResult(wsResult);
    // Ops this device could not open were dropped by pull-apply, so the local
    // revision must stay behind: it is what keeps the debounced hint and the
    // next pull asking for them again. Bumping it here would satisfy
    // flushSignal's `rev > local` check and lose them until a full resync.
    if (hasLockedOpValue(decrypted)) {
      if (roomId) markRoomUnprotected(roomId);
      recordCloudSyncTrace('ws_ops_locked', { revision, opsCount: decrypted.length });
      return;
    }
    if (contiguous) deps.setRevision(revision);
    recordCloudSyncTrace('ws_ops_applied', { revision, opsCount: decrypted.length, contiguous });
  } catch (err) {
    recordCloudSyncTrace('ws_ops_apply_failed', { message: String(err?.message || err) });
  }
}

/**
 * @param {object} deps
 * @param {object} ctx
 */
function startLiveRoomSyncWs(deps, ctx) {
  if (!deps.liveRoomWs) return null;
  // One message at a time: each apply reads the local revision the previous one set.
  let applyChain = Promise.resolve();
  const roomWs = createRoomSyncWs({
    getBaseUrl: deps.liveRoomWs.getBaseUrl,
    getToken: deps.liveRoomWs.getToken,
    getRoomId: ctx.getRoomId,
    getRevision: deps.getRevision,
    onRevisionHint: function (revision) {
      noteCloudSyncWsSignal(revision);
      const local = Number(deps.getRevision() ?? 0);
      if (revision > local) void ctx.syncCycle();
      ctx.scheduler.armNextTimer(false);
    },
    onOpsMessage: function (ops, revision) {
      applyChain = applyChain.then(() => applyRoomWsOpsMessage(deps, ctx, ops, revision)).catch(() => {});
    },
    onTransportChange: function (transport) {
      noteCloudSyncTransport(transport);
      // Socket (back) up = Worker reachable: run one cycle now, not after the error
      // backoff the outage left armed. It pushes work queued offline AND pulls what
      // other devices pushed while this socket was down — the socket only signals
      // changes made after it opened. (This used to check ctx.outboxSync, which was
      // never passed in, so it never ran; and a device with nothing queued never
      // caught up until its next idle poll, 30-90 s later.)
      if (transport === 'ws') void ctx.syncCycle();
      ctx.scheduler.armNextTimer(false);
      ctx.onStatus?.(ctx.getCurrentStatus(), ctx.getLastDetail() || undefined);
    },
  });
  roomWs.start();
  return roomWs;
}

/**
 * @param {object} args
 */
function buildSyncRuntimeHandle(args) {
  const {
    deps,
    stoppedRef,
    getCurrentStatus,
    getLastDetail,
    flushOutbox,
    syncCycle,
    noteLocalMutation,
    roomWs,
    scheduler,
    listeners,
  } = args;
  const handle = {
    getStatus: getCurrentStatus,
    getDetail: getLastDetail,
    getTransportState: function () {
      return roomWs?.getTransportState() ?? 'poll';
    },
    flushOutbox,
    syncCycle,
    noteLocalMutation,
    stop() {
      stoppedRef.stopped = true;
      roomWs?.stop();
      scheduler.stop();
      listeners.detach();
      deps.onStop?.(handle);
    },
  };
  return handle;
}

/**
 * @param {{
 *   api: ReturnType<import('./api-client.mjs').createCloudSyncApi>,
 *   outbox: ReturnType<import('./outbox.mjs').createOutbox>,
 *   getRoomId: () => string,
 *   getRevision: () => number,
 *   setRevision: (revision: number) => void,
 *   onStatus?: (status: CloudSyncStatus, detail?: string) => void,
 *   applyPullResult?: (result: unknown) => void | Promise<void>,
 *   onStop?: (handle: { stop: () => void }) => void,
 *   pollMobile?: boolean,
 *   liveRoomWs?: { getBaseUrl: () => string, getToken: () => string },
 *   deferBootCycle?: boolean,
 * }} deps
 */
export function createSyncRuntimeCycle(deps) {
  const { outbox, getRoomId, onStatus } = deps;
  const stoppedRef = { stopped: false };
  const cycleInflightRef = { current: null };
  /** @type {CloudSyncStatus} */
  let currentStatus = 'idle';
  /** @type {string} */
  let lastDetail = '';
  let lastLocalWriteAt = 0;

  /** @param {CloudSyncStatus} status @param {string} [detail] */
  function setStatus(status, detail) {
    currentStatus = status;
    if (status === 'error') lastDetail = String(detail || lastDetail || '').trim();
    else if (status === 'idle') lastDetail = '';
    else lastDetail = String(detail || '').trim();
    onStatus?.(status, lastDetail || undefined);
  }

  const pace = { markLocalWrite() { lastLocalWriteAt = Date.now(); } };
  const outboxSync = createOutboxSync(outbox, setStatus);
  const { pullLatest, flushOutbox } = createPullPush(deps, setStatus, outboxSync, pace);

  /** @type {ReturnType<typeof createCloudPollScheduler>} */
  let scheduler;

  const failCycle = createSyncFailCycle(
    () => scheduler,
    setStatus,
    outboxSync.pendingCount,
    getRoomId
  );

  const cycleController = createSyncCycleController({
    stopped: () => stoppedRef.stopped,
    getRoomId,
    setStatus,
    outboxSync,
    flushOutbox,
    pullLatest,
    failCycle,
    getScheduler: () => scheduler,
    cycleInflightRef,
    onCycleOk: deps.onCycleOk,
  });

  /** @type {ReturnType<typeof createRoomSyncWs> | null} */
  let roomWs = null;

  scheduler = createCloudPollScheduler({
    syncCycle: cycleController.syncCycle,
    pendingCount: outboxSync.pendingCount,
    getLastLocalWriteAt: function () { return lastLocalWriteAt; },
    pollMobile: deps.pollMobile,
    probe: deps.api && typeof deps.api.ping === 'function' ? () => deps.api.ping() : undefined,
    // Back from an outage = a fresh connect for the sala rooms too: team
    // directories and patient→team assignments made offline only go out here
    // (otherwise at the next app start), and a peer's census hides a patient
    // whose assignment it has not pulled.
    onRecovered: function () {
      void import('./cloud-clinical-ops-sala.mjs')
        .then(function (m) { return m.syncCloudClinicalOpsOnConnect(); })
        .catch(function () { /* next recovery or app start retries */ });
    },
    getTransportState: function () {
      if (roomWs) return roomWs.getTransportState();
      return typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'poll';
    },
  });

  roomWs = startLiveRoomSyncWs(deps, {
    getRoomId,
    syncCycle: cycleController.syncCycle,
    scheduler,
    outboxSync,
    onStatus,
    getCurrentStatus: () => currentStatus,
    getLastDetail: () => lastDetail,
  });

  const listeners = attachSyncRuntimeListeners(
    {
      syncCycle: cycleController.syncCycle,
      scheduler,
      pace,
      outboxSync,
      roomWs,
      setStatus,
      getCurrentStatus: () => currentStatus,
    },
    { deferBootCycle: deps.deferBootCycle }
  );

  return buildSyncRuntimeHandle({
    deps,
    stoppedRef,
    getCurrentStatus: () => currentStatus,
    getLastDetail: () => lastDetail,
    flushOutbox,
    syncCycle: cycleController.syncCycle,
    noteLocalMutation: listeners.noteLocalMutation,
    roomWs,
    scheduler,
    listeners,
  });
}
