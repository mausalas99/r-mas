/**
 * Clinical durability via clinical-repo (P5).
 *
 * When IPC is available, always uses clinical.persistSnapshot — do NOT gate on
 * isClinicalRepoPersistEnabled (that flag may remain for other experiments, but
 * must not block durability on the new persistClinicalState path).
 *
 * Debounces non-immediate calls (~400ms). Immediate calls coalesce: if a persist
 * is in-flight, at most one follow-up runs and re-snapshots at follow-up start
 * (avoids stale full-snapshot last-write-wins).
 */

import { canExecuteClinicalCommand, executeClinicalCommand } from './clinical-repo-client.mjs';
import { _applyRepoSnapshot } from './clinical-read-model.mjs';
import { isWebClinicalClient } from './db-storage-bridge.mjs';
import { storage } from './storage.js';
import {
  getClinicalPersistSnapshot,
  holdClinicalPersist,
  isClinicalPersistHeld,
  invokeBeforeSaveHook,
  invokeAfterSaveHook,
  notifySaveResultHook,
} from './app-state.mjs';

/** @type {ReturnType<typeof setTimeout>|null} */
let _persistTimer = null;
/** @type {Promise<unknown>|null} */
let _persistInFlight = null;
/** Shared tail promise for coalesced follow-up (one re-snapshot). */
let _coalesceTail = null;
let _flushQueued = false;
/** @type {Array<(value: unknown) => void>} */
let _debounceResolvers = [];
const PERSIST_DEBOUNCE_MS = 400;
const IDLE_FULL_PERSIST_MS = 8000;

let _idleFullPersistQueued = false;
/**
 * Domains asked for since the last run started: undefined = none, null = all.
 * A later domain-limited call (a sync pull's `['patients']`) must not replace a
 * pending full save it cancels — that left receta/notes only in memory.
 * @type {Set<string>|null|undefined}
 */
let _pendingDomains;

/** @param {{ domains?: string[] }} opts */
function addPendingDomains(opts) {
  const d = Array.isArray(opts?.domains) && opts.domains.length ? opts.domains : null;
  _pendingDomains = d && _pendingDomains !== null ? new Set([...(_pendingDomains || []), ...d]) : null;
}

/** @template T @param {T} opts @returns {T & { domains?: string[] }} */
function takePendingDomains(opts) {
  const d = _pendingDomains;
  _pendingDomains = undefined;
  return { ...opts, domains: d ? [...d] : undefined };
}

/**
 * @param {{ domains?: string[] }} [opts]
 * @returns {Record<string, unknown>}
 */
function snapshotForPersist(opts = {}) {
  const full = getClinicalPersistSnapshot();
  const domains = opts && Array.isArray(opts.domains) ? opts.domains : null;
  if (!domains || !domains.length) return full;
  /** @type {Record<string, unknown>} */
  const out = {};
  for (let i = 0; i < domains.length; i += 1) {
    const key = String(domains[i] || '');
    if (!key || full[key] === undefined) continue;
    out[key] = full[key];
  }
  return Object.keys(out).length ? out : full;
}

/**
 * @param {Record<string, unknown>} snapshot
 * @returns {Promise<unknown>}
 */
function legacySaveAll(snapshot) {
  return storage.saveAll(
    snapshot.patients,
    snapshot.notes,
    snapshot.indicaciones,
    snapshot.labHistory,
    snapshot.medRecetaByPatient,
    snapshot.listadoProblemas,
    snapshot.vpoByPatient,
    snapshot.medPharmProfileByPatient
  );
}

function clearPersistTimer() {
  if (_persistTimer) {
    clearTimeout(_persistTimer);
    _persistTimer = null;
  }
}

/** @param {Promise<unknown>|unknown} resultPromise */
function resolveDebounceWaiters(resultPromise) {
  const resolvers = _debounceResolvers.splice(0);
  if (!resolvers.length) return;
  Promise.resolve(resultPromise).then((result) => {
    for (let i = 0; i < resolvers.length; i += 1) resolvers[i](result);
  });
}

/**
 * @param {{ immediate?: boolean, source?: string }} [opts]
 * @returns {Promise<{ ok: boolean, error?: string } & Record<string, unknown>>}
 */
async function runPersistNow(opts = {}) {
  if (isClinicalPersistHeld()) return { ok: true, held: true };
  invokeBeforeSaveHook();
  // Snapshot at start of the actual run (not when a coalesced call was queued).
  const snapshot = snapshotForPersist(opts);
  const source = opts.source || 'ui';

  /** @type {Promise<{ ok: boolean, error?: string } & Record<string, unknown>>} */
  let promise;

  if (canExecuteClinicalCommand()) {
    promise = executeClinicalCommand(
      { type: 'clinical.persistSnapshot', ...snapshot },
      { source, echoSnapshot: false }
    ).then((res) => {
      if (!res || res.ok === false) {
        return { ok: false, error: String(res?.error || 'persist_failed') };
      }
      // echoSnapshot is off (avoids clobbering local edits with a round-tripped
      // server copy), but the read model still needs to see what we just persisted —
      // otherwise getPatients()/getLabHistory() stay frozen at boot forever.
      _applyRepoSnapshot(snapshot);
      return { ok: true, ...res };
    });
  } else {
    // Web / no IPC: keep read model in sync. Prefer not writing CLINICAL_LS_KEYS
    // when session-scoped web client (in-memory path).
    _applyRepoSnapshot(snapshot);
    if (isWebClinicalClient()) {
      promise = Promise.resolve({ ok: true, memoryOnly: true });
    } else {
      promise = Promise.resolve(legacySaveAll(snapshot)).then((result) => {
        if (result && result.ok === false) {
          return { ok: false, error: String(result.error || 'save_failed'), ...result };
        }
        return { ok: true, ...(result && typeof result === 'object' ? result : {}) };
      });
    }
  }

  // Contract above is to resolve { ok: false }, never to reject. Callers are
  // fire-and-forget, so a throw here lands as an unhandledRejection instead of
  // reaching notifySaveResultHook.
  const settled = promise.catch((err) => ({
    ok: false,
    error: String((err && err.message) || err || 'persist_threw'),
  }));

  _persistInFlight = settled;
  try {
    const result = await settled;
    notifySaveResultHook(result);
    invokeAfterSaveHook();
    return result;
  } finally {
    if (_persistInFlight === settled) _persistInFlight = null;
  }
}

/**
 * Queue at most one follow-up that re-snapshots when the in-flight persist finishes.
 * @param {{ immediate?: boolean, source?: string }} [opts]
 */
function enqueueCoalescedFollowUp(opts = {}) {
  _flushQueued = true;
  if (!_coalesceTail) {
    const inFlight = _persistInFlight;
    _coalesceTail = Promise.resolve(inFlight).then(async () => {
      _coalesceTail = null;
      if (!_flushQueued) return { ok: true };
      _flushQueued = false;
      return runPersistNow(takePendingDomains({ ...opts, immediate: true }));
    });
  }
  return _coalesceTail;
}

/**
 * Persist current clinical domains.
 *
 * @param {{ immediate?: boolean, source?: string, domains?: string[] }} [opts]
 * @returns {Promise<{ ok: boolean, error?: string } & Record<string, unknown>>}
 */
export function persistClinicalState(opts = {}) {
  const immediate = !!(opts && opts.immediate);
  addPendingDomains(opts);

  if (_persistTimer) {
    clearTimeout(_persistTimer);
    _persistTimer = null;
  }

  if (immediate) {
    const run = _persistInFlight
      ? enqueueCoalescedFollowUp(opts)
      : runPersistNow(takePendingDomains(opts));
    resolveDebounceWaiters(run);
    return run;
  }

  return new Promise((resolve) => {
    _debounceResolvers.push(resolve);
    _persistTimer = setTimeout(() => {
      _persistTimer = null;
      const run = _persistInFlight
        ? enqueueCoalescedFollowUp(opts)
        : runPersistNow(takePendingDomains(opts));
      resolveDebounceWaiters(run);
    }, PERSIST_DEBOUNCE_MS);
  });
}

/**
 * Persist immediately; clears debounce and coalesces with any in-flight persist.
 * @returns {Promise<{ ok: boolean, error?: string } & Record<string, unknown>>}
 */
export async function flushPersistClinicalState() {
  clearPersistTimer();
  _pendingDomains = null;
  const run = _persistInFlight
    ? enqueueCoalescedFollowUp({ immediate: true, source: 'flush' })
    : runPersistNow(takePendingDomains({ immediate: true, source: 'flush' }));
  resolveDebounceWaiters(run);
  return run;
}

/**
 * Full snapshot persist on idle so census apply does not clone labHistory
 * on the first click after patients load (~1s INP).
 */
export function scheduleIdleClinicalPersist() {
  if (_idleFullPersistQueued) return;
  _idleFullPersistQueued = true;
  // Plain timer, not scheduleIdle: a tab / patient switch cancels scheduleIdle work,
  // which dropped this save and left the flag stuck — synced data never hit disk.
  setTimeout(function () {
    _idleFullPersistQueued = false;
    persistClinicalState();
  }, IDLE_FULL_PERSIST_MS);
}

/** @internal */
export function resetPersistClinicalStateForTests() {
  clearPersistTimer();
  holdClinicalPersist(false);
  _persistInFlight = null;
  _coalesceTail = null;
  _flushQueued = false;
  _debounceResolvers = [];
  _idleFullPersistQueued = false;
  _pendingDomains = undefined;
}
