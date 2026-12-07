import { isCloudSala, normalizeCloudSala } from './sala-allowlist.mjs';
import { setCloudRoomConnected } from './nube-sync-policy.mjs';
import { loadRoomDek, exportCachedDeksForPersistence, getCachedRoomDek } from './room-dek.mjs';
import { getCloudSyncRoomId, getCloudSyncRevision, getLeftTurnRoom, setLeftTurnRoom } from './settings.mjs';

/** Same month key as the Worker's defaultTurnKey (cloud/sync-worker/src/turn-key.js). */
export function currentTurnKey(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit' })
    .format(now)
    .slice(0, 7);
}

/** A leave this recent still holds after the month changes (left on the 30th ≠ rejoin on the 1st). */
export const LEFT_TURN_ROOM_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * True when the user left this sala's room («Salir de la sala»), so an automatic
 * ensure-turn must not re-add them. The marker holds for the month it was set in and,
 * across a month change, for LEFT_TURN_ROOM_GRACE_MS after the leave: before, it was
 * dropped on day 1 and the user was silently put back. A marker for another sala, or an
 * older one, is stale (profile sala changed, rotation over) and is dropped here.
 * An explicit call (the user chose this sala now) clears it instead.
 * @param {{ explicit?: boolean }} deps @param {string} sala normalized @param {number} [nowMs]
 */
function skipLeftTurnRoom(deps, sala, nowMs = Date.now()) {
  const left = getLeftTurnRoom();
  if (!left) return false;
  if (!deps.explicit && normalizeCloudSala(left.sala) === sala) {
    if (left.turnKey === currentTurnKey(new Date(nowMs))) return true;
    if (left.leftAt && nowMs - left.leftAt < LEFT_TURN_ROOM_GRACE_MS) return true;
  }
  setLeftTurnRoom(null);
  return false;
}

/**
 * Every connect to a turn room must have its DEK loaded — otherwise this device
 * silently applies the room's encrypted fields as empty (see MISTAKES.md 2026-09-17).
 * `loadRoomDek` returns the cached key instantly when already loaded, so this is
 * safe to call on every reconnect, not just the first join. Never blocks or throws
 * into the connect flow — a failed fetch just leaves the room flagged unprotected.
 *
 * The sync runtime's own first pull on connect fires immediately, racing this
 * fetch — on a device that has never had this room's key before, that first
 * pull can land before the key does and silently drop real data as ciphertext.
 * Only when this call is the one that fetched the key for the first time on
 * this device (not just returning an already-cached key) does it nudge the
 * runtime to re-pull right away, instead of waiting out the next scheduled
 * poll — a cheap, one-time correction, not a recurring extra request.
 * @param {object} deps @param {object} room
 */
function loadDekAfterTurnConnect(deps, room) {
  if (!deps.api?.getRoomDek || !room?.id) return;
  const hadDekAlready = !!getCachedRoomDek(room.id);
  void loadRoomDek(deps.api, room.id, room.code)
    .then(async (dek) => {
      const { setStoredRoomDeks } = await import('./settings.mjs');
      setStoredRoomDeks(await exportCachedDeksForPersistence());
      if (dek && !hadDekAlready) {
        const { nudgeCloudSyncRuntime } = await import('./sync-runtime.mjs');
        nudgeCloudSyncRuntime();
      }
    })
    .catch(() => {});
}

/**
 * The revision to keep for the turn room. Same room: this device's own — taking
 * the server's would skip every op it has not pulled yet. Another room: 0, so
 * the first pull brings its whole history.
 * @param {object} room
 */
function turnRoomRevision(room) {
  return String(room.id) === String(getCloudSyncRoomId() || '') ? Number(getCloudSyncRevision()) || 0 : 0;
}

/** @param {object} deps @param {object} turnRoom */
function applyEnsureTurnSuccess(deps, turnRoom) {
  const roomChanged = String(turnRoom.id) !== String(getCloudSyncRoomId() || '');
  const room = { ...turnRoom, revision: turnRoomRevision(turnRoom) };
  if (typeof deps.setCloudSyncRoomSnapshot === 'function') {
    deps.setCloudSyncRoomSnapshot(room);
  } else {
    deps.setCloudSyncRoomId(String(room.id));
    deps.setCloudSyncRevision(Number(room.revision) || 0);
  }
  loadDekAfterTurnConnect(deps, room);
  setCloudRoomConnected(true);
  deps.onConnected?.(room);
  if (deps.startSyncRuntime) deps.startSyncRuntime();
  else if (roomChanged) {
    // A running runtime is still on the old room (open socket, old seed): restart it.
    void import('./panel-conexion-runtime.mjs').then((m) => m.restartSharedNubeRuntimeForRoomChange()).catch(() => {});
  }
  if (roomChanged) void import('./turn-rollover.mjs').then((m) => m.noteTurnRoomChanged(room)).catch(() => {});
  deps.toast?.(deps.successToast || 'Sala nube lista', 'success');
}


/** @param {object} deps @returns {string} the sala to ensure, or '' to skip */
function turnSalaToEnsure(deps) {
  const sala = normalizeCloudSala(deps.getSala());
  if (!isCloudSala(sala) || !deps.getToken()) return '';
  return skipLeftTurnRoom(deps, sala) ? '' : sala;
}

/**
 * @param {{
 *   api: { ensureTurn: (body: { sala: string }) => Promise<{ room: object }> },
 *   getSala: () => string,
 *   getToken: () => string,
 *   setCloudSyncRoomId: (id: string) => void,
 *   setCloudSyncRevision: (revision: number) => void,
 *   onConnected?: (room: object) => void,
 *   startSyncRuntime?: () => void,
 *   toast?: (msg: string, kind?: string) => void,
 *   explicit?: boolean,
 * }} deps `explicit`: the user chose this sala now — clears a «Salir» marker.
 *   Without it (autostart, Conexión bootstrap, after team join) a left room is skipped.
 * @returns {Promise<object | null>}
 */
export async function ensureTurnRoom(deps) {
  const sala = turnSalaToEnsure(deps);
  if (!sala) return null;

  try {
    const data = await deps.api.ensureTurn({ sala });
    const room = data?.room;
    if (!room?.id) throw new Error('Respuesta inválida del servidor.');
    // Moving to another room (new sala or new month): edits still queued for
    // the old room must reach it first, or they would drain into the new one.
    // A room the server no longer has us in cannot take them: they go to the new one.
    if (!deps.oldRoomGone && String(room.id) !== String(getCloudSyncRoomId() || '')) {
      const { flushOutboxBeforeRoomSwitch } = await import('./panel-conexion-handlers.mjs');
      await flushOutboxBeforeRoomSwitch(deps);
    }
    applyEnsureTurnSuccess(deps, room);
    return room;
  } catch (err) {
    deps.toast?.(
      err?.data?.message || err?.message || 'No se pudo preparar la sala nube.',
      'error'
    );
    return null;
  }
}

/** ensureTurnRoom wired to the stored Nube settings. @param {Function} toast @param {object} extra */
export async function ensureTurnRoomFromSettings(toast, extra) {
  const [settings, { createCloudSyncApi }] = await Promise.all([
    import('./settings.mjs'),
    import('./api-client.mjs'),
  ]);
  const api = createCloudSyncApi({
    getBaseUrl: settings.getCloudSyncUrl,
    getToken: settings.getCloudSyncToken,
  });
  const { getUserSala } = await import('./panel-clinical-context.mjs');
  return ensureTurnRoom({
    api,
    getSala: getUserSala,
    getToken: settings.getCloudSyncToken,
    setCloudSyncRoomId: settings.setCloudSyncRoomId,
    setCloudSyncRoomSnapshot: settings.setCloudSyncRoomSnapshot,
    setCloudSyncRevision: settings.setCloudSyncRevision,
    toast,
    ...extra,
  });
}

const rejoinTriedRoomIds = new Set();

/**
 * The server answered `not_member` for this device's room: the room was deleted
 * (admin) or this account left it on another device. Without this the runtime
 * retries the dead room forever («Reconectando»). Ask once per room id for this
 * month's sala room — the Worker re-adds us or makes a new one.
 * @param {string} roomId @param {Function} toast
 */
export async function rejoinTurnRoomAfterNotMember(roomId, toast) {
  const id = String(roomId || '');
  if (!id || rejoinTriedRoomIds.has(id)) return null;
  rejoinTriedRoomIds.add(id);
  const room = await ensureTurnRoomFromSettings(toast, { oldRoomGone: true });
  if (room) {
    const { nudgeCloudSyncRuntime } = await import('./sync-runtime.mjs');
    nudgeCloudSyncRuntime();
  }
  return room;
}

export async function ensureTurnRoomAfterTeamJoin(toast) {
  const room = await ensureTurnRoomFromSettings(toast, { explicit: true });
  // A device whose sala was unset at boot (new rotation) never autostarted sync:
  // start it now, so the first join (the room owner, who holds the DEK) syncs at once.
  const { getSharedNubeRuntime } = await import('./panel-conexion-runtime.mjs');
  if (room && !getSharedNubeRuntime()) {
    const { autostartCloudSyncIfConfigured } = await import('./autostart.mjs');
    await autostartCloudSyncIfConfigured({ toast });
  }
  return room;
}
