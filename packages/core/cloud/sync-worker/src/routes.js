import { handleAdmin } from './admin.js';
import { handleAdminPin } from './admin-pin.js';
import { handleAuth } from './auth.js';
import { assertNubeClient } from './auth-util.js';
import { SyncError, jsonSyncError, syncErrorStatus } from './errors.js';
import { handleInternoApiRoute } from './interno/routes.js';
import { handleRooms } from './rooms.js';
import { handleSalaRequest } from './sala-requests.js';
import { stampAppVersionFromRequest } from './session.js';
import { handleWardArchive } from './ward-archive.js';

export const API_PREFIX = '/api/sync/v1';

/** @param {string} pathname */
export function normalizePath(pathname) {
  if (!pathname || pathname === '/') return '/';
  return pathname.replace(/\/+$/, '') || '/';
}

/**
 * @param {Request} request
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database }} env
 * @returns {Promise<Response | null>}
 */
export async function handleApiRoute(request, env, ctx) {
  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  const internoResponse = await handleInternoApiRoute(request, env);
  if (internoResponse) return internoResponse;

  if (!path.startsWith(API_PREFIX)) {
    return null;
  }

  const subpath = path.slice(API_PREFIX.length) || '/';

  try {
    // Runs on every authenticated request (rooms, admin), not
    // just login — sessions last 14 days, so login-only tracking would
    // leave fleet-adoption data stale for weeks.
    if (env.DB) await stampAppVersionFromRequest(env.DB, request);

    if (subpath === '/auth' || subpath.startsWith('/auth/')) {
      const authSub = subpath === '/auth' ? '/' : subpath.slice('/auth'.length) || '/';
      return await handleAuth(request, env, authSub);
    }

    if (subpath === '/rooms' || subpath.startsWith('/rooms/')) {
      // Re-checked on every room request, not just login: a device already
      // logged in on an old build (password-wrapped room key) must not keep
      // reading/writing room content once the fleet has moved to the
      // room-code method, even mid-session.
      // Gated by NUBE_VERSION_GATE_ENABLED (off by default) — turn on only
      // once 8.2.0 has shipped, otherwise this blocks every current user.
      // Skip for the WebSocket live route: the browser WebSocket API cannot
      // set custom request headers, so X-App-Version is always absent there
      // and this gate would reject every live-sync connection, forever
      // (client sees a non-101 response → close code 1006). Session auth in
      // handleRoomLive already gates that route.
      const isLiveSocketRoute = /^\/[^/]+\/live$/.test(subpath.slice('/rooms'.length) || '/');
      if (env.NUBE_VERSION_GATE_ENABLED && !isLiveSocketRoute) {
        assertNubeClient({
          clientKind: request.headers.get('X-Client-Kind'),
          appVersion: request.headers.get('X-App-Version'),
          iosBuild: request.headers.get('X-iOS-Build'),
        });
      }
      const roomsSub = subpath === '/rooms' ? '/' : subpath.slice('/rooms'.length) || '/';
      return await handleRooms(request, env, roomsSub, ctx);
    }

    if (subpath === '/sala-request' || subpath.startsWith('/sala-request/')) {
      if (!env.DB) throw new SyncError('error', 'Base de datos no configurada.');
      return await handleSalaRequest(env.DB, request, subpath.slice('/sala-request'.length) || '/');
    }

    if (subpath === '/archive' || subpath.startsWith('/archive/')) {
      if (!env.DB) throw new SyncError('error', 'Base de datos no configurada.');
      return await handleWardArchive(env.DB, request, subpath.slice('/archive'.length) || '/');
    }

    if (subpath === '/admin-pin' || subpath.startsWith('/admin-pin/')) {
      return await handleAdminPin(request, env, subpath.slice('/admin-pin'.length) || '/');
    }

    if (subpath === '/admin' || subpath.startsWith('/admin/')) {
      const adminSub = subpath === '/admin' ? '/' : subpath.slice('/admin'.length) || '/';
      return await handleAdmin(request, env, adminSub);
    }

    throw new SyncError('not_found', 'Ruta no encontrada.');
  } catch (err) {
    if (err instanceof SyncError) {
      const headers = err.retryAfterSeconds
        ? { 'Retry-After': String(err.retryAfterSeconds) }
        : undefined;
      const status = syncErrorStatus(err);
      // Tail redacts URLs and never shows bodies: name the 403 reason and room here.
      if (status === 403) console.warn('rplus-sync 403', err.code, subpath.slice(0, 48));
      return Response.json(jsonSyncError(err), { status, headers });
    }
    throw err;
  }
}
