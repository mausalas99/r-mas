/**
 * Month rollover watch (desktop). One Nube room per sala per calendar month: on day 1
 * every device must move to the new month's room. ensure-turn used to run only at
 * boot, when opening Conexión or after joining a team, so a Mac left open overnight
 * kept syncing into last month's room and its patients never reached the new one.
 *
 * While the shared runtime runs, this checks once a minute (and on focus / back
 * online) whether the room this device syncs is from an earlier month than now in
 * Mexico City. If so it calls ensure-turn (spread over a random delay so every open
 * Mac does not hit the Worker at 00:00), and the switch restarts the runtime on the
 * new room. Failures back off; a device clock that runs ahead of the server's month
 * (ensure-turn returns the same room) backs off too, so it never hammers.
 */
import { currentTurnKey } from './ensure-turn-room.mjs';
import { formatTurnMonth } from './panel-conexion-html.mjs';

const CHECK_EVERY_MS = 60_000;
const JITTER_MAX_MS = 90_000;
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 15 * 60_000;

/**
 * Pure: does a room of `roomTurnKey` need replacing at `now`?
 * @param {string|null|undefined} roomTurnKey the stored room's month (YYYY-MM), '' for manual rooms
 * @param {Date} now
 */
export function turnRolloverDue(roomTurnKey, now = new Date()) {
  const key = String(roomTurnKey || '');
  if (!/^\d{4}-\d{2}$/.test(key)) return false; // manual room or unknown: never auto-move
  return currentTurnKey(now) > key;
}

/**
 * The month of a stored room. Snapshots saved by older versions have no turnKey, but
 * turn rooms are named «<sala> YYYY-MM» by the Worker.
 * @param {{ turnKey?: string, name?: string } | null | undefined} snap
 */
export function roomTurnKeyOf(snap) {
  if (snap?.turnKey) return String(snap.turnKey);
  const m = /(\d{4}-\d{2})$/.exec(String(snap?.name || '').trim());
  return m ? m[1] : '';
}

/** Pure: wait before the next attempt after `failures` consecutive misses. */
export function rolloverBackoffMs(failures) {
  if (failures <= 0) return 0;
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
}

/**
 * The check itself, with injected effects so it can be tested.
 * @param {{
 *   now: () => Date,
 *   getRoomTurnKey: () => string,
 *   ensure: () => Promise<object|null>,
 *   state: { inFlight: boolean, failures: number, nextAt: number },
 *   random?: () => number,
 *   sleep?: (ms: number) => Promise<void>,
 *   jitter?: boolean,
 * }} deps
 * @returns {Promise<'not-due'|'waiting'|'busy'|'moved'|'same'|'failed'>}
 */
export async function runTurnRolloverCheck(deps) {
  const { state } = deps;
  const now = deps.now();
  if (!turnRolloverDue(deps.getRoomTurnKey(), now)) {
    state.failures = 0;
    return 'not-due';
  }
  if (state.inFlight) return 'busy';
  if (now.getTime() < state.nextAt) return 'waiting';
  state.inFlight = true;
  try {
    if (deps.jitter !== false && state.failures === 0) {
      const wait = Math.floor((deps.random || Math.random)() * JITTER_MAX_MS);
      await (deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))))(wait);
    }
    const before = deps.getRoomTurnKey();
    const room = await deps.ensure();
    if (room && !turnRolloverDue(deps.getRoomTurnKey(), deps.now())) {
      state.failures = 0;
      state.nextAt = 0;
      return 'moved';
    }
    state.failures += 1;
    state.nextAt = deps.now().getTime() + rolloverBackoffMs(state.failures);
    return room && deps.getRoomTurnKey() === before ? 'same' : 'failed';
  } catch {
    state.failures += 1;
    state.nextAt = deps.now().getTime() + rolloverBackoffMs(state.failures);
    return 'failed';
  } finally {
    state.inFlight = false;
  }
}

let watchTimer = null;
const watchState = { inFlight: false, failures: 0, nextAt: 0 };

/**
 * Last flush + pull on last month's room before leaving it: the new room is seeded
 * from this device's local copy, so peers' deletions there must be applied first,
 * or discharged patients come back in the new month. A failed sync throws, so
 * runTurnRolloverCheck backs off and tries again. With no runtime (boot on a past
 * month's room) there is nothing to sync with: move anyway; the Worker's new room
 * holds last month's tombstones and refuses the deleted patients.
 * @param {{ hasCloudSyncRuntime: () => boolean, syncCloudRuntimeNow: () => Promise<boolean> }} [deps] injectable for tests
 */
export async function finalSyncOnOldRoom(deps) {
  const { hasCloudSyncRuntime, syncCloudRuntimeNow } = deps || (await import('./sync-runtime.mjs'));
  if (!hasCloudSyncRuntime()) return;
  if (!(await syncCloudRuntimeNow())) throw new Error('Última sincronización de la sala del mes pasado falló');
}

/** Start the watch once per window. @param {{ toast?: Function }} [opts] */
export function startTurnRolloverWatch(opts = {}) {
  if (watchTimer || typeof window === 'undefined') return;
  const toast = typeof opts.toast === 'function' ? opts.toast : () => {};
  let firstCheck = true;
  const check = async () => {
    const [{ getCloudSyncRoomSnapshot, getCloudSyncToken }, { ensureTurnRoomFromSettings }] = await Promise.all([
      import('./settings.mjs'),
      import('./ensure-turn-room.mjs'),
    ]);
    if (!getCloudSyncToken()) return;
    // The check right at start (boot on a past month's room) needs no spread: devices
    // do not boot in lockstep. Only the minute ticks at midnight do.
    const jitter = !firstCheck;
    firstCheck = false;
    await runTurnRolloverCheck({
      now: () => new Date(),
      getRoomTurnKey: () => roomTurnKeyOf(getCloudSyncRoomSnapshot()),
      jitter,
      ensure: () =>
        finalSyncOnOldRoom().then(() => ensureTurnRoomFromSettings(function () {}, {
          successToast: 'Nuevo mes: R+ ya está en la sala de este mes.',
        })).then(async (room) => {
          if (room) {
            const { getSharedNubeRuntime } = await import('./panel-conexion-runtime.mjs');
            if (!getSharedNubeRuntime()) {
              const { autostartCloudSyncIfConfigured } = await import('./autostart.mjs');
              await autostartCloudSyncIfConfigured({ toast });
            }
          }
          return room;
        }),
      state: watchState,
    });
  };
  onTurnRoomChanged((room) => showTurnRoomBanner(room));
  const safeCheck = () => void check().catch(() => {});
  watchTimer = setInterval(safeCheck, CHECK_EVERY_MS);
  window.addEventListener('focus', safeCheck);
  window.addEventListener('online', safeCheck);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') safeCheck();
  });
  safeCheck();
}

/** @type {Set<(room: object) => void>} */
const roomChangeListeners = new Set();

/** Subscribe to «this device moved to another turn room». @returns {() => void} unsubscribe */
export function onTurnRoomChanged(fn) {
  roomChangeListeners.add(fn);
  return () => roomChangeListeners.delete(fn);
}

/** Called by ensure-turn when the room id changed. @param {object} room */
export function noteTurnRoomChanged(room) {
  for (const fn of roomChangeListeners) {
    try {
      fn(room);
    } catch {
      /* a listener must not break the switch */
    }
  }
}

/**
 * Pure: the banner shown after this device moved to another turn room. The code changes
 * every month, so invitations and the interno QR of the old room stop working.
 * @param {{ code?: string, turnKey?: string, sala?: string } | null | undefined} room
 * @returns {{ title: string, body: string } | null}
 */
export function turnRoomBannerText(room) {
  const code = String(room?.code || '').trim();
  if (!code) return null;
  const month = formatTurnMonth(room?.turnKey);
  const sala = String(room?.sala || '').trim();
  return {
    title: 'Sala nube' + (month ? ' de ' + month : ' nueva') + (sala ? ' · ' + sala : '') + ': código ' + code,
    body:
      'El código cambia cada mes. Comparte este a quien se una a la sala y genera de nuevo los QR internos ' +
      '(Conexión → Opciones → QR internos); los del mes pasado ya no sirven.',
  };
}

const BANNER_ID = 'cloud-turn-room-banner';

/** Show (or replace) the dismissible banner. No-op outside a browser. @param {object} room */
export function showTurnRoomBanner(room) {
  if (typeof document === 'undefined' || !document.body) return;
  const text = turnRoomBannerText(room);
  if (!text) return;
  document.getElementById(BANNER_ID)?.remove();
  const el = document.createElement('div');
  el.id = BANNER_ID;
  el.className = 'cloud-turn-room-banner';
  el.setAttribute('role', 'status');
  const msg = document.createElement('div');
  msg.className = 'cloud-turn-room-banner-text';
  const strong = document.createElement('strong');
  strong.textContent = text.title;
  const p = document.createElement('p');
  p.textContent = text.body;
  msg.append(strong, p);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'cloud-sync-btn cloud-sync-btn--ghost';
  close.textContent = 'Entendido';
  close.addEventListener('click', () => el.remove());
  el.append(msg, close);
  document.body.append(el);
}

const movedHintsFollowed = new Set();

/**
 * Pull/push answered with `movedTo`: the Worker knows a newer month's room of this
 * sala, so this device is still on last month's. Works even when this machine's
 * clock is behind (the minute watch trusts the local clock). Once per target room;
 * «Salir de la sala» still holds (ensure-turn is not explicit).
 * @param {string|null} _fromRoomId
 * @param {{ roomId?: string, code?: string, turnKey?: string } | null | undefined} movedTo
 * @param {{ ensure?: () => Promise<object|null> }} [deps] injectable for tests
 * @returns {Promise<object|null>}
 */
export async function followServerMovedHint(_fromRoomId, movedTo, deps = {}) {
  const target = String(movedTo?.roomId || '');
  if (!target || movedHintsFollowed.has(target)) return null;
  movedHintsFollowed.add(target);
  const ensure =
    deps.ensure ||
    (async () => {
      const { ensureTurnRoomFromSettings } = await import('./ensure-turn-room.mjs');
      return ensureTurnRoomFromSettings(function () {}, {
        successToast: 'Nuevo mes: R+ ya está en la sala de este mes.',
      });
    });
  try {
    const room = await ensure();
    if (!room) movedHintsFollowed.delete(target); // try again on the next hint
    return room;
  } catch {
    movedHintsFollowed.delete(target);
    return null;
  }
}
