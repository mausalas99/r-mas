/**
 * Resolve the user's active Nube room (server pointer + membership fallback).
 */
import { createCloudSyncApi } from '../cloud-sync/api-client.mjs';
import { loadRoomDek } from '../cloud-sync/room-dek.mjs';
import { getPatients } from '../../app-state.mjs';
import {
  getCloudSyncUrl,
  getCloudSyncToken,
  setCloudSyncRoomSnapshot,
  persistCloudMobilePairingFromRoom,
  readCloudMobileJoinUser,
  readCloudMobileJoinCode,
} from './session.mjs';

function createApi() {
  return createCloudSyncApi({
    getBaseUrl: getCloudSyncUrl,
    getToken: getCloudSyncToken,
  });
}

/**
 * Busiest room, but only among the newest month's turn rooms (plus manual rooms with
 * no turnKey). On day 1 the new month's room is empty and last month's is full; the
 * iPad must not fall back to last month.
 * @param {object[]} rooms
 */
export function pickBestCloudMobileRoom(rooms) {
  const all = Array.isArray(rooms) ? rooms.filter(Boolean) : [];
  if (!all.length) return null;
  const newest = newestTurnKey(all);
  const list = all.filter((r) => !r.turnKey || r.turnKey === newest);
  list.sort(function (a, b) {
    const month = Number(b?.turnKey === newest) - Number(a?.turnKey === newest);
    if (month !== 0) return month;
    const rev = Number(b?.revision || 0) - Number(a?.revision || 0);
    if (rev !== 0) return rev;
    const bytes = Number(b?.storageBytes || 0) - Number(a?.storageBytes || 0);
    if (bytes !== 0) return bytes;
    return String(b?.updatedAt || '').localeCompare(String(a?.updatedAt || ''));
  });
  return list[0] || null;
}

/** @param {object[]} rooms @returns {string} '' when no room has a turnKey */
function newestTurnKey(rooms) {
  return rooms.reduce((max, r) => (r?.turnKey && r.turnKey > max ? r.turnKey : max), '');
}

/**
 * @param {string} code
 * @returns {Promise<object|null>}
 */
export async function joinCloudMobileRoomByCodeSilent(code) {
  const trimmed = String(code || '').trim();
  if (!trimmed || !getCloudSyncToken()) return null;
  const api = createApi();
  try {
    const data = await api.joinRoom({ code: trimmed });
    const room = data?.room || null;
    return applyResolvedRoom(room, api);
  } catch {
    return null;
  }
}

async function applyResolvedRoom(room, api) {
  if (!room?.id) return null;
  setCloudSyncRoomSnapshot(room);
  persistCloudMobilePairingFromRoom(room, readCloudMobileJoinUser());
  // Best-effort: an iPad session with no decryption key would show every
  // patient as empty, with no error — see the desktop join handler in
  // panel-conexion-handlers.mjs for the same load-after-join step.
  try {
    await loadRoomDek(api, room.id, room.code);
  } catch {
    /* patient identity still renders; clinical content stays locked */
  }
  return room;
}

/**
 * @param {ReturnType<typeof createCloudSyncApi>} [api]
 * @returns {Promise<object|null>}
 */
export async function resolveCloudMobileActiveRoom(api) {
  const client = api || createApi();
  if (!getCloudSyncToken()) return null;
  try {
    const data = await client.activeRoom();
    const active = data?.room || null;
    const listed = await client.listRooms().catch(() => null);
    const newest = newestTurnKey(listed?.rooms || []);
    // The server's pointer wins unless it is an older month than one we belong to.
    const activeIsCurrent = active?.id && (!active.turnKey || !newest || active.turnKey >= newest);
    if (activeIsCurrent && (Number(active.revision) > 0 || (newest && active.turnKey === newest))) {
      return await applyResolvedRoom(active, client);
    }
    const best = pickBestCloudMobileRoom(listed?.rooms);
    if (best?.id) return await applyResolvedRoom(best, client);
    if (active?.id) return await applyResolvedRoom(active, client);
  } catch {
    /* legacy fallback */
  }
  return joinCloudMobileRoomByCodeSilent(readCloudMobileJoinCode());
}

/** @param {(msg: string, kind?: string) => void} [toast] */
export async function notifyIfCloudMobileCensusEmpty(toast) {
  if (!getPatients()?.length) {
    toast?.(
      'Censo vacío en la nube. En Mac abre ⇄ → Conexión y confirma que la sala tenga pacientes sincronizados.',
      'info'
    );
  }
}

export function showCloudMobileEmptyCensusBanner() {
  if (getPatients()?.length) {
    const existing = document.getElementById('rpc-cloud-mobile-empty-census');
    if (existing) existing.hidden = true;
    return;
  }
  if (typeof document === 'undefined') return;
  let banner = document.getElementById('rpc-cloud-mobile-empty-census');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'rpc-cloud-mobile-empty-census';
    banner.className = 'rpc-cloud-mobile-empty-census';
    banner.setAttribute('role', 'status');
    document.body.appendChild(banner);
  }
  banner.textContent =
    'Sin pacientes en Nube. En la computadora del turno deja R+ abierto unos 20 s (misma cuenta) y recarga aquí.';
  banner.hidden = false;
}
