const API_PREFIX = '/api/sync/v1';

import { cloudSyncHttpFetch } from './api-transport.mjs';
import { getCachedAppVersion } from './app-version.mjs';
import { getCachedRoomDek, loadActiveRoomDek, markRoomUnprotected, notePulledPlaintext } from './room-dek.mjs';
import { isEncryptedEnvelope } from './crypto.mjs';
import {
  encryptOpsForPush,
  decryptOpsFromPull,
  decryptRoomStateFromPull,
  decryptUserSettingsMap,
  hasLockedOpValue,
  describeLockedOps,
  listContentFieldEntries,
} from './cloud-sync-crypto-wire.mjs';
import { canonicalizeOpClocks, noteServerDate } from './cloud-sync-clock.mjs';
import { noteNubeAuthResponse } from './session-expired-prompt.mjs';
import { CLOUD_OVERLOAD_USER_MESSAGE, isCloudOverloadError } from './cloud-sync-timing.mjs';

/** GET retries on D1 overload before surfacing an error (ms between attempts). */
const OVERLOAD_GET_RETRY_DELAYS_MS = [800, 2000];

/** @param {Response} res @param {Record<string, unknown>} data */
function httpErrorFromResponse(res, data) {
  const message =
    data.error === 'cloud_sync_timeout'
      ? 'La Nube no respondió a tiempo. Intenta de nuevo.'
      : data.message || data.error || res.statusText;
  const err = new Error(message);
  err.status = res.status;
  err.data = data;
  // «D1_ERROR: D1 DB is overloaded…» is Cloudflare jargon — never toast it raw.
  if (isCloudOverloadError(err)) {
    err.message = CLOUD_OVERLOAD_USER_MESSAGE;
    err.data = {
      ...data,
      error: 'overloaded',
      message: CLOUD_OVERLOAD_USER_MESSAGE,
      rawMessage: String(data.message || data.error || res.statusText || ''),
    };
  }
  if (res.status === 429 || res.status === 503) {
    const sec = Number(res.headers.get('Retry-After'));
    if (Number.isFinite(sec) && sec >= 0) {
      err.retryAfterMs = sec <= 1000 ? sec * 1000 : sec;
    }
  }
  return err;
}

/** @param {string} baseUrl */
function assertCloudBaseUrl(baseUrl) {
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    const err = new Error('URL nube no configurada');
    err.status = 0;
    err.data = {
      error: 'missing_url',
      message: 'Configura la dirección del servidor en ⇄ → Avanzado.',
    };
    throw err;
  }
}

/**
 * @param {{
 *   getBaseUrl: () => string,
 *   getToken: () => string,
 *   getAdminKey?: () => string,
 *   getRoomDek?: (roomId: string) => CryptoKey | null,
 * }} deps
 */
function pullQuery(since, opts) {
  const q = new URLSearchParams({ since: String(since ?? 0) });
  if (opts?.mobile) q.set('mobile', '1');
  // Team directory only: the Worker reads one core row instead of every patient + lab set.
  if (opts?.scope === 'clinicalOps') q.set('scope', 'clinicalOps');
  if (Array.isArray(opts?.labsHave)) {
    q.set('labsHave', opts.labsHave.join(','));
    // Snapshot apply is additive (pull-apply.mjs never drops a patient absent
    // from `entries`), so a catch-up snapshot may skip the unchanged ones we hold.
    q.set('patientsDelta', '1');
  }
  return q;
}

/**
 * Decrypt a pull's ops, state and own user settings in place with the room DEK.
 * @returns {Promise<boolean>} true when ciphertext is left (the cursor must hold back)
 */
async function decryptPulledPayload(dek, data) {
  let locked = false;
  if (Array.isArray(data?.ops)) {
    data.ops = await decryptOpsFromPull(dek, data.ops);
    if (hasLockedOpValue(data.ops)) {
      locked = true;
      data.lockedOps = [{ hasKey: !!dek }, ...describeLockedOps(data.ops)];
    }
  }
  if (data?.state) {
    data.state = await decryptRoomStateFromPull(dek, data.state);
    const lockedEntries = listContentFieldEntries(data.state).filter((e) => isEncryptedEnvelope(e.value));
    if (lockedEntries.length) {
      locked = true;
      // Paths only, never values: names what pins the cursor in the diagnostics trace.
      data.lockedOps = [
        ...(data.lockedOps || []),
        { count: lockedEntries.length, hasKey: !!dek },
        ...lockedEntries.slice(0, 5).map((e) => ({ path: String(e.path || '') })),
      ];
    }
  }
  // Own per-user settings only (the Worker sends nobody else's). Sealed with the room DEK.
  if (data?.userSettings) data.userSettings = await decryptUserSettingsMap(dek, data.userSettings);
  return locked;
}

export function createCloudSyncApi({
  getBaseUrl,
  getToken,
  getAdminKey,
  getRoomDek = getCachedRoomDek,
  loadRoomKey = loadActiveRoomDek,
}) {
  /**
   * @param {string} path
   * @param {{ method?: string, body?: unknown }} [opts]
   */
  async function req(path, opts = {}) {
    const method = opts.method || 'GET';
    // Reads are idempotent: absorb short D1 overload bursts instead of failing the UI action.
    const delays = method === 'GET' ? OVERLOAD_GET_RETRY_DELAYS_MS : [];
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await reqOnce(path, opts);
      } catch (err) {
        if (attempt >= delays.length || !isCloudOverloadError(err)) throw err;
        const hinted = Number(err?.retryAfterMs);
        const wait = Number.isFinite(hinted) && hinted > 0 ? Math.min(hinted, 3000) : delays[attempt];
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  /**
   * @param {string} path
   * @param {{ method?: string, body?: unknown }} [opts]
   */
  async function reqOnce(path, { method = 'GET', body, headers: extraHeaders } = {}) {
    const baseUrl = String(getBaseUrl() || '').replace(/\/$/, '');
    assertCloudBaseUrl(baseUrl);
    const headers = { Accept: 'application/json' };
    const appVersion = getCachedAppVersion();
    if (appVersion) headers['X-App-Version'] = appVersion;
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const adminKey = getAdminKey?.();
    if (adminKey) headers['X-Sync-Admin-Key'] = adminKey;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    Object.assign(headers, extraHeaders);

    const res = await cloudSyncHttpFetch(`${baseUrl}${API_PREFIX}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    // The Worker edge-caches /ping: a hit carries the Date of when it was stored,
    // which would read as a clock skew of minutes and make every push look stale to the Worker.
    if (path !== '/ping') noteServerDate(res.headers.get('Date'));
    const data = await res.json().catch(() => ({}));
    if (token) noteNubeAuthResponse(res.status, data, token);
    if (!res.ok) throw httpErrorFromResponse(res, data);
    return data;
  }

  const api = {
    ping: () => req('/ping'),
    register: (body) => req('/auth/register', { method: 'POST', body: { ...body, appVersion: getCachedAppVersion() } }),
    login: (body) => req('/auth/login', { method: 'POST', body: { ...body, appVersion: getCachedAppVersion() } }),
    logout: () => req('/auth/logout', { method: 'POST', body: {} }),
    recover: (body) => req('/auth/recover', { method: 'POST', body }),
    regenerateRecovery: () =>
      req('/auth/regenerate-recovery', { method: 'POST', body: {} }),
    me: () => req('/auth/me'),
    changeUsername: (username) => req('/auth/username', { method: 'POST', body: { username } }),
    createRoom: (body) => req('/rooms', { method: 'POST', body }),
    joinRoom: (body) => req('/rooms/join', { method: 'POST', body }),
    ensureTurn: (body) => req('/rooms/ensure-turn', { method: 'POST', body }),
    listRooms: () => req('/rooms'),
    activeRoom: () => req('/rooms/active'),
    getRoom: (roomId) => req(`/rooms/${roomId}`),
    leaveRoom: (roomId) => req(`/rooms/${roomId}/leave`, { method: 'POST', body: {} }),
    getRoomDek: (roomId) => req(`/rooms/${roomId}/dek`),
    setRoomDek: (roomId, body) => req(`/rooms/${roomId}/dek`, { method: 'PUT', body }),
    rotateRoomDek: (roomId, body) => req(`/rooms/${roomId}/dek/rotate`, { method: 'PUT', body }),
    getAdminRoomDek: (roomId) => req(`/rooms/${roomId}/dek/admin`),
    setAdminRoomDek: (roomId, body) => req(`/rooms/${roomId}/dek/admin`, { method: 'PUT', body }),
    pull: async (roomId, since, opts) => {
      const q = pullQuery(since, opts);
      const t0 = Date.now();
      const data = await req(`/rooms/${roomId}/pull?${q.toString()}`);
      if (data && typeof data === 'object') data.pullMs = Date.now() - t0;
      // The backfill sweep must judge what is stored, not what this device can read.
      if (opts?.raw) return data;
      if (data && typeof data === 'object') data.roomId = roomId; // pull-apply tags what it sets aside
      const dek = getRoomDek(roomId);
      notePulledPlaintext(roomId, dek, data);
      // `locked` rides back on the result so the runtime can hold the local
      // revision back. Anything still ciphertext here is dropped by pull-apply;
      // advancing past it would make the next `since` pull skip it forever.
      const locked = await decryptPulledPayload(dek, data);
      // Ciphertext that survives a loaded key is a wrong-key envelope: a retry gives the
      // same bytes, and holding the cursor back re-pulls the whole state forever.
      if (locked && !dek) {
        markRoomUnprotected(roomId);
        data.locked = true;
      }
      return data;
    },
    push: async (roomId, rawBody) => {
      const dek = getRoomDek(roomId);
      // The Worker refuses clocks not in toISOString form; fix any parseable one here.
      const body = Array.isArray(rawBody?.ops) ? { ...rawBody, ops: canonicalizeOpClocks(rawBody.ops) } : rawBody;
      const encryptedBody =
        dek && Array.isArray(body?.ops)
          ? { ...body, ops: await encryptOpsForPush(dek, body.ops) }
          : body;
      try {
        return await req(`/rooms/${roomId}/mutations`, { method: 'POST', body: encryptedBody });
      } catch (err) {
        // The room got its key after this device loaded it. Load it for the next try,
        // but never resend here: these ops were built without the sealed rows, and a
        // sealed team list replaces the room copy whole. The caller pulls first
        // (pushLocalClinicalOpsToSala) or keeps the ops queued (outbox).
        if (err?.data?.error === 'room_key_required' && !getRoomDek(roomId)) await loadRoomKey(api, roomId);
        throw err;
      }
    },

    // Archive of patients who left (ward/nube-archivo.mjs): sealed text and wrapped keys only.
    archiveList: (since) => req(`/archive?since=${Number(since) || 0}`),
    archiveChart: (id) => req(`/archive/stay/${encodeURIComponent(id)}`),
    archivePut: (id, body) => req(`/archive/stay/${encodeURIComponent(id)}`, { method: 'PUT', body }),
    archiveRemove: (id) => req(`/archive/stay/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    archiveKeys: () => req('/archive/keys'),
    archivePutKey: (body) => req('/archive/keys', { method: 'PUT', body }),
    adminArchiveBackup: (body) => req('/admin/archive-backup', { method: 'POST', body }),

    adminOverview: () => req('/admin/overview'),
    adminRooms: () => req('/admin/rooms'),
    adminNetworkCensus: () => req('/admin/network-census'),
    adminRoom: (roomId) => req(`/admin/rooms/${roomId}`),
    adminRotateCode: (roomId, body = {}) => req(`/admin/rooms/${roomId}/rotate-code`, { method: 'POST', body }),
    adminPurgeRoom: (roomId) => req(`/admin/rooms/${roomId}/purge`, { method: 'POST', body: {} }),
    adminMutations: (roomId, limit = 50) =>
      req(`/admin/rooms/${roomId}/mutations?limit=${encodeURIComponent(String(limit))}`),
    adminUsers: (q, opts) => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (opts?.limit) params.set('limit', String(opts.limit));
      const qs = params.toString();
      return req(`/admin/users${qs ? `?${qs}` : ''}`);
    },
    adminRevokeSessions: (userId) =>
      req(`/admin/users/${userId}/revoke-sessions`, { method: 'POST', body: {} }),
    adminPromote: (userId, role) =>
      req(`/admin/users/${userId}/promote`, { method: 'POST', body: role ? { role } : {} }),
    adminDisable: (userId) => req(`/admin/users/${userId}/disable`, { method: 'POST', body: {} }),
    adminResetPassword: (userId, body) =>
      req(`/admin/users/${userId}/reset-password`, { method: 'POST', body }),
    adminDeleteUser: (userId) => req(`/admin/users/${userId}`, { method: 'DELETE' }),
    adminSalaRequests: (status = 'pending') =>
      req(`/admin/sala-requests?status=${encodeURIComponent(status)}`),
    adminApproveSalaRequest: (id, sala) =>
      req(`/admin/sala-requests/${id}/approve`, { method: 'POST', body: sala ? { sala } : {} }),
    adminRejectSalaRequest: (id, reason) =>
      req(`/admin/sala-requests/${id}/reject`, { method: 'POST', body: reason ? { reason } : {} }),
    // X-Admin-Pin: needed once Nube holds the service PIN (with the session bearer, not the admin key alone).
    adminPutServiceConfig: (config, { adminPin } = {}) =>
      req('/admin/service-config', { method: 'PUT', body: { config }, headers: adminPin ? { 'X-Admin-Pin': adminPin } : undefined }),
    adminVersionStats: () => req('/admin/version-stats'),
  };
  return api;
}
