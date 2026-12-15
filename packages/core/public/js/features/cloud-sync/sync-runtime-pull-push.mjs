import { cloudPullProgress } from '../../clinical-session-context.mjs';
import { getCachedRoomDek, isRoomUnprotected, loadActiveRoomDek } from './room-dek.mjs';
import { sanitizeOpsForCloudPush } from './cloud-op-slim.mjs';
import { isEncryptedEnvelope } from './crypto.mjs';
import { drainCloudOps, recordRejectedCloudOps, MAX_OPS_PER_CHUNK } from './cloud-push-direct.mjs';
import { nextWireIdStamp, resolveCloudPushMutationId } from './push-mutation-id.mjs';
import { cloudSyncErrorMessage } from './cloud-sync-error-text.mjs';
import {
  noteCloudLabSidecarsFromPullResult,
  noteCloudLabSidecarOpsSent,
  isLabSidecarOutboxMutationId,
} from './cloud-lab-sidecar-index.mjs';
import {
  noteCloudMedRecetaFromPullResult,
  noteCloudMedRecetaOpsSent,
} from './cloud-med-receta-index.mjs';
import { drainSyncedLabSidecarsFromOutbox, splitLabBackfillInOutbox } from './outbox-lab.mjs';
import { noteCloudOpsAttempted } from './cloud-sync-echo-guard.mjs';
import { jitterMs } from './cloud-sync-timing.mjs';
import { monitoreoUpdatedAt } from '../../patient-merge.mjs';
import { medAdminOpClock, medAdminToWire } from './cloud-sync-clock.mjs';
import {
  cloudSyncErrorCode,
  noteCloudSyncPull,
  noteCloudSyncPush,
  recordCloudSyncError,
  recordCloudSyncTrace,
} from './cloud-sync-diagnostics.mjs';

/** Concurrent Nube writers; Worker returns 409 revision_stale / conflict. */
const PUSH_STALE_RETRIES = 3;

/**
 * @param {unknown} err
 * @returns {boolean}
 */
export function isCloudRevisionStaleError(err) {
  const data = err && typeof err === 'object' ? /** @type {{ data?: { error?: string } }} */ (err) : null;
  const code = String(data?.data?.error || '').trim();
  return code === 'revision_stale' || code === 'conflict';
}

/**
 * @param {object} deps
 * @param {(status: import('./sync-runtime-cycle.mjs').CloudSyncStatus, detail?: string) => void} setStatus
 * @param {{ pendingCount: () => number, refreshIdleStatus: () => void }} outboxSync
 * @param {{ markLocalWrite: () => void }} pace
 */
export function createPullPush(deps, setStatus, outboxSync, pace) {
  const { api, outbox, getRoomId, getRevision, setRevision, applyPullResult, pollMobile } = deps;

  const applyServerRevision = (revision) => applyServerRevisionImpl(getRevision, setRevision, revision);
  const pullLatest = () =>
    runPullLatest({
      api,
      outbox,
      getRoomId,
      getRevision,
      setRevision,
      applyPullResult,
      pollMobile,
      outboxSync,
      applyServerRevision,
    });

  return createPullPushOps({
    api,
    outbox,
    getRoomId,
    getRevision,
    setStatus,
    outboxSync,
    pace,
    pullLatest,
    applyServerRevision,
  });
}

/**
 * @param {() => number} getRevision
 * @param {(revision: number) => void} setRevision
 * @param {number} revision
 */
function applyServerRevisionImpl(getRevision, setRevision, revision) {
  const next = Number(revision);
  if (!Number.isFinite(next) || next <= 0) return;
  const current = Number(getRevision() ?? 0);
  if (next <= current) return;
  setRevision(next);
}

/**
 * A push answers with the room's revision after its commit. `needPull` means
 * other devices committed after our cursor: taking that revision would skip
 * their ops for good (the next pull asks only for newer ones) — a peer's
 * newer receta, or the delete of a patient we still show. Keep the cursor
 * and let the pull move it.
 * @param {(revision: number) => void} applyServerRevision
 * @param {{ revision?: unknown, needPull?: unknown } | null | undefined} pushResult
 */
function applyPushRevision(applyServerRevision, pushResult) {
  if (pushResult?.revision == null || pushResult.needPull) return;
  applyServerRevision(Number(pushResult.revision));
}

/**
 * `locked` (set by api-client) means this device could not open part of the
 * payload, so pull-apply dropped it. Holding the revision back is what keeps
 * those ops inside the next pull's `since` window — they come back on their
 * own once the room DEK loads. Advancing would lose them for good.
 * @param {object} pctx
 * @param {number} revision
 * @param {number} since
 * @param {number} opsCount
 * @param {boolean} [locked]
 */
function reconcileServerRevision(pctx, revision, since, opsCount, locked, lockedOps, pullMs) {
  if (locked) {
    recordCloudSyncTrace('pull_locked', { since, opsCount, pullMs, lockedOps: lockedOps ?? null });
    // lastErrors outlives the trace, which WebSocket revision signals push out in seconds.
    if (lockedOps?.length) {
      recordCloudSyncError({ op: 'pull', code: 'pull_locked', message: JSON.stringify(lockedOps) });
    }
    return;
  }
  const next = Number(revision);
  if (!Number.isFinite(next) || next <= 0) return;
  const sinceNum = Number(since) || 0;
  if (opsCount === 0 && sinceNum >= next) {
    pctx.setRevision(next);
    return;
  }
  pctx.applyServerRevision(next);
}

/** @param {unknown} result */
async function recordLabPullIngress(result) {
  try {
    const labDiag = await import('../cloud-mobile/lab-sync-diagnostics.mjs');
    const raw = result?.state ? labDiag.countLabSidecarsInState(result.state) : { patients: 0, sets: 0 };
    const labOpsInPayload = labDiag.countLabOpsInPullResult(result);
    const labIngress = {
      needSnapshot: !!result?.needSnapshot,
      revision: result?.revision != null ? Number(result.revision) : null,
      opsCount: Array.isArray(result?.ops) ? result.ops.length : 0,
      labOpsInPayload: labOpsInPayload,
      rawSidecars: raw,
      filteredSidecars: raw,
    };
    labDiag.recordLabPullIngress(labIngress);
    return labIngress;
  } catch {
    return null;
  }
}

/** @param {unknown} result */
function pullOpsCount(result) {
  return Array.isArray(result?.ops) ? result.ops.length : 0;
}

/**
 * @param {object} pctx
 * @param {unknown} result
 * @param {number} since
 * @param {number} opsCount
 * @param {unknown} labIngress
 */
async function finalizePull(pctx, result, since, opsCount, labIngress) {
  const { applyPullResult, outbox, outboxSync } = pctx;
  dropPullValuesOlderThanPending(result, outbox?.list?.());
  if (applyPullResult) await applyPullResult(result);
  noteCloudLabSidecarsFromPullResult(result);
  noteCloudMedRecetaFromPullResult(result);
  drainSyncedLabSidecarsFromOutbox(outbox);
  outboxSync.refreshIdleStatus();
  noteCloudSyncPull();
  recordCloudSyncTrace('pull', {
    since,
    revision: result?.revision != null ? Number(result.revision) : null,
    opsCount,
    labOpsInPayload: labIngress?.labOpsInPayload ?? null,
  });
}

const KEYED_REPULL_KEY = 'rpc-cloud-keyed-repull-v1';

function keyedRepullDone() {
  try {
    const list = JSON.parse(globalThis.localStorage?.getItem(KEYED_REPULL_KEY) || '[]');
    return new Set(Array.isArray(list) ? list.map(String) : []);
  } catch {
    return new Set();
  }
}

/**
 * A locked re-pull stays "not done" (the content may open later), but every
 * retry is a whole-room pull from 0. Wait between tries instead of doing one
 * per cycle / per WebSocket signal. In-memory: an app restart tries again.
 */
const KEYED_REPULL_RETRY_MS = 10 * 60_000;
/** @type {Map<string, number>} roomId → time of the last locked re-pull */
const keyedRepullLockedAt = new Map();

/** Needed once per sala, and only when this device holds its key. @param {string} roomId */
function needsKeyedRepull(roomId) {
  if (!getCachedRoomDek(roomId) || keyedRepullDone().has(String(roomId))) return false;
  const lockedAt = keyedRepullLockedAt.get(String(roomId));
  return lockedAt == null || Date.now() - lockedAt >= KEYED_REPULL_RETRY_MS;
}

/** @param {string} roomId */
function markKeyedRepullDone(roomId) {
  keyedRepullLockedAt.delete(String(roomId));
  try {
    const done = keyedRepullDone();
    done.add(String(roomId));
    globalThis.localStorage?.setItem(KEYED_REPULL_KEY, JSON.stringify([...done]));
  } catch {
    /* storage full or unavailable: it simply runs again next time */
  }
}

/** «Descargando pacientes…» instead of «Sin pacientes aún» while a whole-sala pull runs. */
async function beginFreshPull() {
  cloudPullProgress.freshInFlight = true;
  if (typeof document === 'undefined') return;
  try {
    const { showPatientListDownloadingIfEmpty } = await import('../patients-list.mjs');
    showPatientListDownloadingIfEmpty();
  } catch {
    /* list optional during boot */
  }
}

/** Above this the id list would bloat every pull URL; the server then sends the full snapshot. */
const LABS_HAVE_MAX_IDS = 300;

/**
 * Patient ids this device already holds. A catch-up snapshot then carries only
 * lab sets newer than `since`, plus all labs of patients not listed here.
 * Lab merge never drops a local set, so the omitted ones stay as they are.
 */
async function localPatientIdsForPull() {
  const { getSyncablePatients } = await import('../../app-state.mjs');
  const ids = getSyncablePatients()
    .map((p) => String(p?.id || ''))
    .filter(Boolean);
  return ids.length <= LABS_HAVE_MAX_IDS ? ids : undefined;
}

/** One pull; if it came back locked and the room's key was missing, fetch the key and pull again. */
async function pullWithKeyRetry(api, roomId, since, pollMobile) {
  const labsHave = since > 0 ? await localPatientIdsForPull() : undefined;
  const opts = pollMobile || labsHave ? { mobile: !!pollMobile, labsHave } : undefined;
  const result = await api.pull(roomId, since, opts);
  if (!result?.locked || !(await loadActiveRoomDek(api, roomId))) return result;
  return api.pull(roomId, since, opts);
}

/** First pull finished: clear the flag and let the list settle on its real message. */
function settleFreshPull() {
  cloudPullProgress.freshInFlight = false;
  if (typeof document === 'undefined') return;
  void import('../patients-list.mjs').then((m) => m.settlePatientListAfterDownload()).catch(() => {});
}

function traceFreshPull(freshJoin, result, applyStart, opsCount) {
  if (!freshJoin) return;
  const applyMs = Date.now() - applyStart;
  recordCloudSyncTrace('pull_fresh', { pullMs: result?.pullMs ?? null, applyMs, opsCount, snapshot: !!result?.needSnapshot });
}

/** The Worker says this room is from an earlier month (turn-rollover.mjs moves us). */
function noteMovedHint(roomId, movedTo) {
  void import('./turn-rollover.mjs')
    .then((m) => m.followServerMovedHint(roomId, movedTo))
    .catch(() => {});
}

/** @param {object} pctx */
async function runPullLatest(pctx) {
  const { api, getRoomId, getRevision, pollMobile } = pctx;
  const roomId = getRoomId();
  if (!roomId) return;
  if (!api || typeof api.pull !== 'function') {
    throw new Error('Cliente Nube no configurado');
  }
  // One full re-pull per keyed sala after the 8.4.1 onboarding bug: a device
  // that joined before its key loaded dropped encrypted fields for good.
  const keyedRepull = needsKeyedRepull(roomId);
  const since = keyedRepull ? 0 : (getRevision() ?? 0);
  // since === 0 means this client has no local revision yet — a fresh room
  // join, about to pull the whole history. The sidebar sits empty for that
  // whole round trip; "Descargando pacientes…" replaces "Sin pacientes aún"
  // for real reasons while this is true, not because there truly are none.
  const freshJoin = since === 0;
  if (freshJoin) await beginFreshPull();
  try {
    const result = await pullWithKeyRetry(api, roomId, since, pollMobile);
    const opsCount = pullOpsCount(result);
    if (result?.revision != null) {
      reconcileServerRevision(pctx, Number(result.revision), since, opsCount, !!result.locked, result.lockedOps, result.pullMs);
    }
    const labIngress = pollMobile ? await recordLabPullIngress(result) : null;
    const applyStart = Date.now();
    await finalizePull(pctx, result, since, opsCount, labIngress);
    if (result?.movedTo && !pollMobile) noteMovedHint(roomId, result.movedTo);
    // Fresh download: log fetch vs apply time so a slow first load shows where it went.
    traceFreshPull(freshJoin, result, applyStart, opsCount);
    if (keyedRepull && !result?.locked) markKeyedRepullDone(roomId);
    else if (keyedRepull) keyedRepullLockedAt.set(String(roomId), Date.now());
  } finally {
    if (freshJoin) settleFreshPull();
  }
}

/**
 * @param {object} ctx
 */
function createPullPushOps(ctx) {
  async function flushOutbox() {
    return runFlushOutbox(ctx);
  }

  return { pullLatest: ctx.pullLatest, flushOutbox };
}

/**
 * Push one already-sized chunk. Stale/conflict (409) retries here after a
 * 100-200 ms jitter, with no pull: the Worker re-reads the room revision on
 * every commit attempt and uses baseRevision only to set needPull, so a pull
 * cannot make the retry land — a backoff-class error (503/D1-overload/429) is NOT retried
 * here; it throws back to drainCloudOps, which re-cuts the whole drain smaller
 * via the AIMD pacer instead of hammering the same oversized chunk.
 *
 * @param {object} ctx
 * @param {string} roomId
 * @param {{ clientMutationId: string, baseRevision?: number, enqueuedAt?: number }} item
 * @param {unknown[]} chunk raw (pre-sanitize) ops for this chunk
 * @param {number} attempt running attempt count across the whole drain
 */
async function pushSingleWithStaleRetry(ctx, roomId, item, chunk, attempt) {
  const { api, getRevision } = ctx;
  if (!api || typeof api.push !== 'function') {
    throw new Error('Cliente Nube no configurado');
  }
  const sanitized = sanitizeOpsForCloudPush(chunk);
  if (!sanitized.ops.length) return { sanitized, pushResult: null };
  let lastErr;
  for (let staleAttempt = 0; staleAttempt <= PUSH_STALE_RETRIES; staleAttempt += 1) {
    try {
      const pushResult = await api.push(roomId, {
        // Unique per drain attempt — a chunk re-cut smaller after congestion
        // never collides with the Worker's cached response for an earlier one.
        clientMutationId: `${resolveCloudPushMutationId(item)}:a${attempt}:${nextWireIdStamp()}`,
        ops: sanitized.ops,
        baseRevision: getRevision() ?? item.baseRevision ?? 0,
      });
      return { sanitized, pushResult };
    } catch (err) {
      lastErr = err;
      if (!isCloudRevisionStaleError(err) || staleAttempt >= PUSH_STALE_RETRIES) throw err;
      await new Promise((resolve) => setTimeout(resolve, jitterMs(200)));
    }
  }
  throw lastErr;
}

/**
 * Drain a group of outbox rows' ops through the Worker, AIMD-paced. Each chunk
 * is removed from the outbox as soon as it's acked (or dropped by the
 * sanitizer) — a later chunk's failure leaves only the unsent ops behind,
 * not the whole group.
 *
 * @param {object} ctx
 * @param {string} roomId
 * @param {{ clientMutationId: string, baseRevision?: number, enqueuedAt?: number }} item wire-id source
 * @param {unknown[]} ops raw ops for the whole group
 * @param {(sent: number, total: number) => void} [onProgress]
 * @param {(chunk: unknown[]) => void} removeAcked drops a chunk's ops from their own rows
 */
async function pushWithStaleRetry(ctx, roomId, item, ops, onProgress, removeAcked) {
  const { applyServerRevision } = ctx;
  if (!Array.isArray(ops) || !ops.length) return null;
  let lastResult = null;
  let totalDropped = 0;
  await drainCloudOps({
    ops,
    sendChunk: (chunk, attempt) => pushSingleWithStaleRetry(ctx, roomId, item, chunk, attempt),
    onProgress,
    async onChunkAcked(chunk, { sanitized, pushResult }) {
      totalDropped += sanitized.dropped;
      // Removed whether it was actually sent or fully dropped by the
      // sanitizer (echoed/poison ops must not come back forever).
      removeAcked(chunk);
      if (!pushResult) return;
      noteCloudOpsAttempted(sanitized.ops);
      recordRejectedCloudOps(pushResult);
      applyPushRevision(applyServerRevision, pushResult);
      noteCloudLabSidecarOpsSent(chunk, sanitized.ops);
      noteCloudMedRecetaOpsSent(sanitized.ops);
      lastResult = pushResult;
      // One pull after the whole flush (runFlushOutbox), not one per chunk:
      // the cursor stays put on needPull, so that pull still gets every
      // peer op, and the Worker applies LWW without it.
      if (pushResult.needPull) ctx.pullAfterFlush = true;
      if (pushResult.movedTo) noteMovedHint(null, pushResult.movedTo);
    },
  });
  if (totalDropped > 0) {
    recordCloudSyncTrace('push_drop', {
      clientMutationId: item.clientMutationId,
      dropped: totalDropped,
    });
  }
  return lastResult;
}

/** @param {{ ops?: unknown[] }} row */
const rowOps = (row) => (Array.isArray(row?.ops) ? row.ops : []);

/**
 * Push several outbox rows as one op stream, so a burst of small rows (bulk
 * paste: census, clinicalOps, per-patient labs) shares POSTs instead of one
 * POST each against the Worker's per-room rate limit. Chunk size stays with
 * the AIMD pacer; acked ops are removed from their own row.
 *
 * @param {object} ctx
 * @param {string} roomId
 * @param {{ clientMutationId: string, baseRevision?: number, enqueuedAt?: number, ops: unknown[] }[]} rows
 * @param {(sent: number, total: number) => void} [onProgress]
 * @returns {Promise<unknown>} error, if any row is still pending after the attempt
 */
async function flushOutboxRows(ctx, roomId, rows, onProgress) {
  const { outbox, pace, applyServerRevision } = ctx;
  const item = rows[0];
  const owner = new Map();
  for (const row of rows) for (const op of rowOps(row)) owner.set(op, row.clientMutationId);
  /** @param {unknown[]} chunk */
  function removeAcked(chunk) {
    const byRow = new Map();
    for (const op of chunk) {
      const id = owner.get(op);
      if (!byRow.has(id)) byRow.set(id, []);
      byRow.get(id).push(op);
    }
    for (const [id, ops] of byRow) outbox.removeOps(id, ops);
  }
  try {
    const result = await pushWithStaleRetry(ctx, roomId, item, rows.flatMap(rowOps), onProgress, removeAcked);
    // Matches the row snapshots taken at the start of this flush — ops merged
    // into the same clientMutationId while this drain was in flight have a
    // different (path, updatedAt) and are not touched, so they survive.
    for (const row of rows) outbox.removeOps(row.clientMutationId, rowOps(row));
    pace.markLocalWrite();
    applyPushRevision(applyServerRevision, result);
    noteCloudSyncPush();
    recordCloudSyncTrace('push', {
      clientMutationId: item.clientMutationId,
      rows: rows.length,
      opCount: rows.reduce((sum, row) => sum + rowOps(row).length, 0),
      revision: result?.revision != null ? Number(result.revision) : null,
    });
    return null;
  } catch (err) {
    drainSyncedLabSidecarsFromOutbox(outbox);
    if (err?.data?.error === 'room_key_required') dropRefusedClinicalOps(ctx, rows);
    const ids = new Set(rows.map((row) => String(row?.clientMutationId || '')));
    const stillPending = outbox.list().some(function (row) {
      return ids.has(String(row?.clientMutationId || ''));
    });
    if (!stillPending) return null;
    recordCloudSyncError({
      op: 'push',
      code: cloudSyncErrorCode(err),
      message: cloudSyncErrorMessage(err, 'No se pudo enviar un cambio a la nube.'),
    });
    return err;
  }
}

/**
 * The Worker refused a plain team list over its sealed one. Never resend it:
 * it was built without the sealed rows, and a sealed team list replaces the
 * room copy whole. Drop only the team op (patient ops in the row stay queued);
 * the local DB keeps the truth and reexportClinicalOpsOnceKeyed sends a fresh,
 * merged export once the key is held.
 * @param {object} ctx @param {{ clientMutationId: string, ops?: unknown[] }[]} rows
 */
function dropRefusedClinicalOps(ctx, rows) {
  for (const row of rows) {
    const teamOps = rowOps(row).filter((op) => op?.path === 'clinicalOps');
    if (!teamOps.length) continue;
    ctx.outbox.removeOps(row.clientMutationId, teamOps);
    ctx.reexportClinicalOps = true;
    // api.push just loaded the key: no other queued team op goes out in this loop unmerged.
    ctx.holdClinicalOps = true;
  }
}

/** @param {{ path?: unknown, updatedAt?: unknown }} op */
const teamOpKey = (op) => `${op?.updatedAt ?? ''}`;

/**
 * Queued team-list ops this device built before it merged the room's list.
 * A keyed device sends clinicalOps sealed, and a sealed team list replaces the
 * room copy whole with any fresh baseRevision: one queued while keyless (the
 * key loaded later on a locked pull, or a refused 409) would erase peers' rows.
 * The export this flush just made from the merged DB is not one of them.
 * @param {object} ctx
 */
function queuedUnmergedClinicalOps(ctx) {
  const fresh = ctx.freshClinicalOps || new Set();
  return ctx.outbox.list().flatMap((row) =>
    rowOps(row)
      .filter((op) => op?.path === 'clinicalOps' && !fresh.has(teamOpKey(op)))
      .map((op) => ({ row, op }))
  );
}

/**
 * The room's whole team list (scope=clinicalOps), merged into the local DB.
 * @param {object} ctx @param {string} roomId @returns {Promise<boolean>} false: not merged
 */
async function pullAndMergeRoomTeamList(ctx, roomId) {
  try {
    const doc = (await ctx.api.pull(roomId, 0, { scope: 'clinicalOps' }))?.state?.clinicalOps;
    if (doc == null) return true; // the room has no team list yet: nothing to lose
    if (isEncryptedEnvelope(doc)) return false; // the key still cannot open it
    const { applyClinicalOpsSnapshot } = await import('../../clinical-ops-sync.mjs');
    return (await applyClinicalOpsSnapshot(doc))?.ok === true;
  } catch {
    return false;
  }
}

/**
 * Before a keyed device sends a queued team list (or after dropRefusedClinicalOps):
 * pull the room's team list (scope=clinicalOps, the whole doc whatever the
 * cursor), merge it into the local DB, drop the queued team ops and export again
 * (pushCloudClinicalOpsNow). The only trigger for a device with no team sala and
 * no room sala: pull-apply's repushClinicalOpsIfRoomLacksLocal needs a sala.
 * Pull or merge fails → the queued team ops are held out of this flush (never
 * dropped, never pushed unmerged); the next flush tries again.
 * At the end of a flush only a refusal in this flush triggers it (afterRefusal),
 * so a failing pull costs one try per flush.
 * @param {object} ctx @param {string} roomId @param {{ afterRefusal?: boolean }} [o]
 */
async function reexportClinicalOpsOnceKeyed(ctx, roomId, o = {}) {
  if (o.afterRefusal && !ctx.reexportClinicalOps) return;
  ctx.holdClinicalOps = false;
  if (!getCachedRoomDek(roomId)) return;
  const stale = queuedUnmergedClinicalOps(ctx);
  if (!ctx.reexportClinicalOps && !stale.length) return;
  ctx.reexportClinicalOps = false;
  if (!(await pullAndMergeRoomTeamList(ctx, roomId))) {
    ctx.holdClinicalOps = stale.length > 0;
    return;
  }
  for (const { row, op } of queuedUnmergedClinicalOps(ctx)) ctx.outbox.removeOps(row.clientMutationId, [op]);
  try {
    const { pushCloudClinicalOpsNow } = await import('./mutate-bridge-clinical-ops.mjs');
    await pushCloudClinicalOpsNow();
  } catch {
    /* the local DB keeps the team list; the next team change exports it */
  }
  ctx.freshClinicalOps = new Set(
    ctx.outbox.list().flatMap((row) => rowOps(row).filter((op) => op?.path === 'clinicalOps').map(teamOpKey))
  );
}

/** @param {{ clientMutationId?: string, enqueuedAt?: number }} row */
function outboxRowKey(row) {
  return `${row?.clientMutationId ?? ''}@${row?.enqueuedAt ?? ''}`;
}

/**
 * Rows for this turn: not-yet-tried non-lab rows first, so a live edit never
 * waits behind a lab backfill, then lab rows. Small rows are grouped up to one
 * chunk's worth of ops (one POST); the list is re-read every turn, so a live
 * edit enqueued mid-backfill still goes next. `solo` returns one row only —
 * used after a grouped push failed, so one stuck row can't block the rest.
 * @param {{ clientMutationId?: string, enqueuedAt?: number, ops?: unknown[] }[]} pending
 * @param {Set<string>} tried
 * @param {boolean} solo
 */
function pickNextOutboxRows(pending, tried, solo) {
  const live = [];
  const lab = [];
  for (const row of pending) {
    if (tried.has(outboxRowKey(row))) continue;
    (isLabSidecarOutboxMutationId(row.clientMutationId) ? lab : live).push(row);
  }
  const group = [];
  let ops = 0;
  for (const row of [...live, ...lab]) {
    if (group.length && (solo || ops + rowOps(row).length > MAX_OPS_PER_CHUNK)) break;
    group.push(row);
    ops += rowOps(row).length;
  }
  return group;
}

/** Blobs this client must merge with the room's before a push: estado actual and Meds grid marks. */
const MONITOREO_OP_PATH = /^entries\/([^/]+)\/(monitoreo|medAdmin)$/;

/** @param {{ ops?: unknown[] }} row */
function rowHasMonitoreoOp(row) {
  return rowOps(row).some((op) => MONITOREO_OP_PATH.test(String(op?.path || '')));
}

/**
 * Point each queued monitoreo / medAdmin op at this device's current blob, which a pull has
 * just merged with the room's (historial union by row id, see mergeMonitoreo; marks, see mergeMedAdmin).
 * Clock = newest clock in that blob, never below the queued one.
 * @param {{ ops?: unknown[] }[]} rows outbox rows
 * @param {(patientId: string, field: string) => unknown} getLocalMonitoreo monitoreo, or the medAdmin sidecar
 * @returns {{ ops?: unknown[] }[] | null} new rows, or null when no op changed
 */
export function rebuildMonitoreoOps(rows, getLocalMonitoreo) {
  let changed = false;
  const next = rows.map((row) => {
    if (!rowHasMonitoreoOp(row)) return row;
    const ops = rowOps(row).map((op) => {
      const m = MONITOREO_OP_PATH.exec(String(op?.path || ''));
      const mon = m ? getLocalMonitoreo(m[1], m[2]) : null;
      if (!mon || typeof mon !== 'object') return op;
      const queuedAt = String(op.updatedAt || '');
      const marks = m[2] === 'medAdmin';
      const rowsAt = marks ? medAdminOpClock(mon) : monitoreoUpdatedAt(mon);
      changed = true;
      return { ...op, value: structuredClone(marks ? medAdminToWire({ medAdminSync: mon }) : mon), updatedAt: rowsAt > queuedAt ? rowsAt : queuedAt };
    });
    return { ...row, ops };
  });
  return changed ? next : null;
}

/**
 * The Worker keeps one monitoreo blob per patient, last writer wins by clock, and
 * cannot merge. A queued copy built before the iOS app added rows would erase
 * them. So: pull (pull-apply unions historial into local state), resend the
 * union, and pull once more after the flush — if the room still lacks our rows,
 * pull-apply re-pushes the merged blob (monitoreoAddsToIncoming).
 * @param {object} ctx
 */
async function pullThenRebuildMonitoreoOps(ctx) {
  ctx.holdMonitoreo = false;
  if (!ctx.outbox.list().some(rowHasMonitoreoOp)) return;
  try {
    await ctx.pullLatest();
  } catch (err) {
    // The push never runs, so record it here: Diagnóstico must show «Envío a Nube»
    // failed whether or not the queue held monitoreo.
    const message = cloudSyncErrorMessage(err, 'No se pudo enviar un cambio a la nube.');
    recordCloudSyncError({ op: 'push', code: cloudSyncErrorCode(err), message });
    ctx.setStatus('error', message);
    throw err;
  }
  // No room key and the pull came back locked: the phone's blob never reached the
  // merge, and without a key we push plaintext over it. Hold monitoreo until the key loads.
  const roomId = ctx.getRoomId();
  ctx.holdMonitoreo = isRoomUnprotected(roomId) && !getCachedRoomDek(roomId);
  if (ctx.holdMonitoreo) return;
  const { getPatients } = await import('../../app-state.mjs');
  const byId = new Map(getPatients().map((p) => [String(p?.id ?? ''), p]));
  // list → replaceAll with no await between: an enqueue cannot slip in and be lost.
  const next = rebuildMonitoreoOps(ctx.outbox.list(), (pid, field) => byId.get(pid)?.[field === 'medAdmin' ? 'medAdminSync' : 'monitoreo']);
  if (next) ctx.outbox.replaceAll(next);
  ctx.pullAfterFlush = true;
}

/**
 * Outbox rows this flush may send. While monitoreo is held, its ops are left out;
 * flushOutboxRows only removes the ops it sent, so they stay queued.
 * @param {object} ctx
 */
export function sendableOutboxRows(ctx) {
  const rows = ctx.outbox.list();
  if (!ctx.holdMonitoreo && !ctx.holdClinicalOps) return rows;
  /** @param {{ path?: unknown }} op */
  const held = (op) =>
    (ctx.holdMonitoreo && MONITOREO_OP_PATH.test(String(op?.path || ''))) ||
    (ctx.holdClinicalOps && op?.path === 'clinicalOps');
  return rows.map((row) => ({ ...row, ops: rowOps(row).filter((op) => !held(op)) })).filter((row) => row.ops.length);
}

/** @param {object} ctx */
async function runFlushOutbox(ctx) {
  const { getRoomId, setStatus, outboxSync, outbox } = ctx;
  const roomId = getRoomId();
  if (!roomId) return;
  if (!navigator.onLine) {
    setStatus(outboxSync.pendingCount() > 0 ? 'pending' : 'offline');
    return;
  }
  splitLabBackfillInOutbox(outbox);
  // A refusal in an earlier flush, key loaded since: re-export even when nothing else is queued.
  await reexportClinicalOpsOnceKeyed(ctx, roomId, { afterRefusal: true });
  if (outbox.list().length === 0) return;
  setStatus('syncing');
  await pullThenRebuildMonitoreoOps(ctx);
  // That pull can load the room key (pullWithKeyRetry): merge a team list queued keyless before the send loop.
  await reexportClinicalOpsOnceKeyed(ctx, roomId);
  /** One stuck row (e.g. one patient's oversized batch) must not block every other row. */
  let firstErr = null;
  let doneOps = 0;
  // Re-list and re-pick every turn, instead of looping one snapshot, so a row
  // enqueued (or merged with new ops) after this flush started is seen and
  // preferred on the very next turn — not only after a lab backfill drains.
  const tried = new Set();
  let solo = false;
  for (;;) {
    const pending = sendableOutboxRows(ctx);
    const rows = pickNextOutboxRows(pending, tried, solo);
    if (!rows.length) break;
    const total = doneOps + pending.reduce((sum, row) => sum + rowOps(row).length, 0);
    const baseDone = doneOps;
    const err = await flushOutboxRows(ctx, roomId, rows, (sent) => {
      setStatus('syncing', `Enviando ${baseDone + sent}/${total} cambios`);
    });
    doneOps = baseDone + rows.reduce((sum, row) => sum + rowOps(row).length, 0);
    if (err && rows.length > 1) {
      // Retry the group's rows one by one, so the rest still go out.
      solo = true;
      continue;
    }
    for (const row of rows) tried.add(outboxRowKey(row));
    if (err && !firstErr) firstErr = err;
  }
  if (ctx.pullAfterFlush) {
    ctx.pullAfterFlush = false;
    try {
      await ctx.pullLatest();
    } catch (err) {
      if (!firstErr) throw err;
    }
  }
  await reexportClinicalOpsOnceKeyed(ctx, roomId, { afterRefusal: true });
  if (firstErr) {
    setStatus('error', cloudSyncErrorMessage(firstErr, 'No se pudo enviar un cambio a la nube.'));
    throw firstErr;
  }
}

/**
 * A pull must not overwrite a chart field this device still has a newer, unsent
 * write for in the outbox. Without this, a pull that lands between a save and its
 * push (a pull in flight, or the stale-retry pull inside a push) puts the room's
 * older value back on screen — and if the push re-collects from local state, the
 * edit is gone for good.
 *
 * Only whole-value fields with no merge of their own. `fields` merges per field
 * clock; monitoreo/eventualidades/medAdmin merge and re-push; labs never drop local sets.
 * An incoming value newer than the pending one still applies: the Worker will
 * reject our push as stale, so the room's value is the one that wins.
 */
const PENDING_WINS_FIELDS = ['note', 'indicaciones', 'medReceta', 'vpo', 'listadoProblemas', 'medPharmProfile'];
const ENTRY_FIELD_PATH = /^entries\/[^/]+\/([^/]+)$/;

/** @param {Array<{ ops?: unknown[] }>} outboxRows @returns {Map<string, string>} path → newest pending updatedAt */
function pendingAtByPath(outboxRows) {
  const out = new Map();
  for (const row of outboxRows || []) {
    for (const op of Array.isArray(row?.ops) ? row.ops : []) {
      const path = String(op?.path || '');
      const m = ENTRY_FIELD_PATH.exec(path);
      if (!m || !PENDING_WINS_FIELDS.includes(m[1])) continue;
      const at = String(op.updatedAt || '');
      if (at > (out.get(path) || '')) out.set(path, at);
    }
  }
  return out;
}

/**
 * Drop pulled values older than a pending local write, in place (ops and snapshot).
 * @param {{ ops?: unknown[], state?: { entries?: unknown[], entityVersions?: Record<string, { updatedAt?: string }> } } | null} result
 * @param {Array<{ ops?: unknown[] }>} outboxRows
 * @returns {number} values dropped
 */
export function dropPullValuesOlderThanPending(result, outboxRows) {
  const pending = pendingAtByPath(outboxRows);
  if (!pending.size || !result || typeof result !== 'object') return 0;
  const olderThanPending = (path, at) => pending.has(path) && String(at || '') < pending.get(path);
  let dropped = 0;
  if (Array.isArray(result.ops)) {
    const before = result.ops.length;
    result.ops = result.ops.filter((op) => !olderThanPending(String(op?.path || ''), op?.updatedAt));
    dropped = before - result.ops.length;
  }
  return dropped + dropSnapshotFieldsOlderThanPending(result.state, olderThanPending);
}

/**
 * @param {{ entries?: unknown[], entityVersions?: Record<string, { updatedAt?: string }> } | undefined} state
 * @param {(path: string, at: unknown) => boolean} olderThanPending
 */
function dropSnapshotFieldsOlderThanPending(state, olderThanPending) {
  let dropped = 0;
  const entries = Array.isArray(state?.entries) ? state.entries : [];
  const versions = state?.entityVersions || {};
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    for (const field of PENDING_WINS_FIELDS) {
      const path = `entries/${entry.id}/${field}`;
      // No version on record → keep today's behavior and apply it.
      if (!Object.hasOwn(entry, field) || !versions[path]) continue;
      if (!olderThanPending(path, versions[path].updatedAt)) continue;
      // Absent key = "not in this pull" for pull-apply (hasOwnProperty guards).
      delete entry[field];
      dropped += 1;
    }
  }
  return dropped;
}
