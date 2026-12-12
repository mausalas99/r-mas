/* global URL, Headers, Response */
// Shared by cloud/sync-worker/src/cors.js and cloud/equipos-worker/src/cors.js. Pure: no node: imports.

/** Desktop renderer origin. Loopback dev servers are allowed by the hostname rule below. */
const DESKTOP_ORIGINS = new Set(['app://rplus']);

/**
 * Origins that may read API responses from a browser: this worker's own pages
 * (mobile/interno), the desktop app, and loopback dev servers. Any other site
 * gets no Access-Control-Allow-Origin, so it cannot read token-bearing replies.
 * @param {string} origin @param {Request} req
 */
export function isAllowedOrigin(origin, req) {
  if (DESKTOP_ORIGINS.has(origin)) return true;
  if (origin === new URL(req.url).origin) return true;
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

/**
 * Set on every worker response, API and served pages alike:
 * - nosniff: a JSON reply or an uploaded photo is never run as script or HTML;
 * - no-referrer: a page opened from a ?t= link does not send that token onward;
 * - no framing (clickjacking): nothing embeds these pages;
 * - HSTS: browsers stay on HTTPS once they have seen it.
 * A page's own <meta> Content-Security-Policy still applies; this header only adds frame-ancestors.
 * @param {Headers} headers
 */
export function applySecurityHeaders(headers) {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('X-Frame-Options', 'DENY');
  if (!headers.has('Content-Security-Policy')) headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  headers.set('Strict-Transport-Security', 'max-age=31536000');
}

/**
 * @param {string} allowHeaders value of Access-Control-Allow-Headers
 * @returns {(req: Request, res: Response) => Response}
 */
export function makeApplyCors(allowHeaders) {
  return function applyCors(req, res) {
    const rawOrigin = req.headers.get('Origin');
    const headers = new Headers(res.headers);
    headers.set('Vary', 'Origin');
    if (!rawOrigin) {
      // No Origin → not a browser cross-origin read (desktop main process, curl).
      headers.set('Access-Control-Allow-Origin', '*');
    } else if (isAllowedOrigin(rawOrigin, req)) {
      headers.set('Access-Control-Allow-Origin', rawOrigin);
    }
    headers.set('Access-Control-Allow-Methods', 'GET,PUT,POST,PATCH,DELETE,OPTIONS');
    headers.set('Access-Control-Allow-Headers', allowHeaders);
    applySecurityHeaders(headers);

    // WebSocket upgrade: never rebuild — copying body drops `webSocket` (client code 1006).
    // Cross-origin WS handshakes do not need CORS headers on the 101 response.
    if (res.webSocket) return res;

    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  };
}

/** @param {Request} req */
export function corsPreflight(req) {
  if (req.method !== 'OPTIONS') return null;
  return new Response(null, { status: 204 });
}
