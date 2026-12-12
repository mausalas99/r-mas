import { precreateMonthRooms } from './precreate-month-rooms.js';
import { applyCors, corsPreflight } from './cors.js';
import { withEdgeCache } from './cache-api.mjs';
import { runScheduledPurge } from './cron-purge.mjs';
import { isD1OverloadError } from './d1-errors.js';
import { syncErrorStatus } from './errors.js';
import { salaFromSlug } from './interno/sala-slug.js';
import { API_PREFIX, handleApiRoute, normalizePath } from './routes.js';
// Namespace import: R+ core loads the ward list from D1; HF/Neumo copies of
// sala-allowlist.js have no loadCloudSalas, so the call below is a no-op there.
import * as salaAllowlist from './sala-allowlist.js';

/** @param {Request} request @param {import('@cloudflare/workers-types').ExecutionContext} env */
export async function handleSyncWorkerRequest(request, env, ctx) {
  const preflight = corsPreflight(request);
  if (preflight) return applyCors(request, preflight);

  const url = new URL(request.url);
  const path = normalizePath(url.pathname);

  if (path === `${API_PREFIX}/ping` && request.method === 'GET') {
    const ping = await withEdgeCache(
      request,
      async () => Response.json({ ok: true, service: 'rplus-sync' }),
      60
    );
    return applyCors(request, ping);
  }

  await salaAllowlist.loadCloudSalas?.(env);
  const apiResponse = await handleApiRoute(request, env, ctx);
  if (apiResponse) return applyCors(request, apiResponse);

  if (env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(request);
    if (assetRes.status !== 404) return applyCors(request, assetRes);
    if (url.pathname !== path) {
      const slashless = new Request(new URL(path + url.search, url.origin), request);
      const retryRes = await env.ASSETS.fetch(slashless);
      if (retryRes.status !== 404) return applyCors(request, retryRes);
    }
  }

  if (path === '/mobile' || path === '/mobile/join') {
    const indexReq = new Request(new URL('/mobile/index.html', url.origin), request);
    const indexRes = env.ASSETS
      ? await env.ASSETS.fetch(indexReq)
      : new Response('Not found', { status: 404 });
    return applyCors(request, indexRes);
  }

  const internoSlugMatch = /^\/interno\/([^/]+)$/.exec(path);
  if (internoSlugMatch && request.method === 'GET') {
    const slug = internoSlugMatch[1].toLowerCase();
    if (!salaFromSlug(slug)) {
      return applyCors(request, Response.json({ error: 'invalid_slug' }, { status: 404 }));
    }
    const indexReq = new Request(new URL('/interno/index.html', url.origin), request);
    const indexRes = env.ASSETS
      ? await env.ASSETS.fetch(indexReq)
      : new Response('Not found', { status: 404 });
    return applyCors(request, indexRes);
  }

  if ((path === '/' || path === '') && url.searchParams.get('auth')) {
    const mobileUrl = new URL('/mobile/' + url.search, url.origin);
    return applyCors(request, Response.redirect(mobileUrl.toString(), 302));
  }

  return applyCors(request, Response.json({ error: 'not_found' }, { status: 404 }));
}

/**
 * What a 500 tells the client. The raw message stays in the Worker log only: a D1 error
 * can carry SQL, row values or a dump of stored ciphertext. The D1_ERROR marker is kept
 * because the app retries those as transient (cloud-sync-timing.mjs isCloudOverloadError).
 * @param {string} raw
 */
export function publicServerErrorMessage(raw) {
  return /D1_ERROR/i.test(String(raw || ''))
    ? 'Error interno del servidor (D1_ERROR). Se reintentará.'
    : 'Error interno del servidor.';
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleSyncWorkerRequest(request, env, ctx);
    } catch (err) {
      const message = err && err.message ? String(err.message) : 'error';
      console.error('rplus-sync unhandled', message);
      if (isD1OverloadError(err)) {
        return applyCors(
          request,
          Response.json(
            { error: 'overloaded', message: 'Servidor ocupado (D1). Se reintenta en unos segundos.' },
            {
              status: syncErrorStatus({ code: 'overloaded' }),
              headers: { 'Retry-After': '5' },
            }
          )
        );
      }
      return applyCors(
        request,
        Response.json({ error: 'internal_error', message: publicServerErrorMessage(message) }, { status: 500 })
      );
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(
      runScheduledPurge(env).catch((err) => {
        console.error('[rplus-sync] scheduled purge failed:', err?.message || err);
      })
    );
    // 06:00 UTC = 00:00 Mexico City: on days 1–3 make the month's sala rooms.
    ctx.waitUntil(
      precreateMonthRooms(env)
        .then((r) => {
          if (r.created.length) console.log('[rplus-sync] month rooms precreated', r.turnKey, r.created.length);
        })
        .catch((err) => {
          console.error('[rplus-sync] month room precreate failed:', err?.message || err);
        })
    );
  },
};
