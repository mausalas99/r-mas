/**
 * Server admin PIN (docs/core/33-server-admin-pin.md, "Contract"). Main process only.
 *
 * Mode, decided here and never by the renderer:
 * - `admin_pin_server = 1` in app_meta (one-way, written the first time Nube says `set: true`)
 *   → every admin check goes to Nube, whatever the payload says.
 * - flag absent, Nube off → 'local': the caller keeps the local PIN (lib/admin-access-code.mjs).
 * - flag absent, Nube on → Nube decides; no server PIN yet → admin actions are refused.
 * The base URL is main's own: the built-in default or R_PLUS_CLOUD_SYNC_URL. Never the payload.
 * The PIN is never logged.
 */
import { ADMIN_PIN_SERVER_META_KEY, getAppMeta, setAppMeta } from './db/db-manager-app-meta.mjs';
import { hasAdminAccessCode } from './admin-access-code.mjs';

/** Same value as the renderer's DEFAULT_CLOUD_SYNC_URL (a unit test keeps them equal). */
export const DEFAULT_CLOUD_SYNC_URL = 'https://rplus-sync.rmas-workersdev.workers.dev';
const PREFIX = '/api/sync/v1/admin-pin';
const SERVER_FLAG = ADMIN_PIN_SERVER_META_KEY;
const TIMEOUT_MS = 10_000;
const OFFLINE = 'Sin conexión: el PIN se verifica en Nube.';
const SIGNED_OUT = 'Inicia sesión en Nube.';
const NOT_SET = 'Falta crear el PIN del servicio.';

/**
 * @typedef {{ on?: boolean, token?: string }} NubeAuth what the renderer knows: Nube on, session token
 * @typedef {{ withDb: (fn: (db: import('better-sqlite3').Database) => any) => Promise<any>,
 *   nube?: NubeAuth, fetchImpl?: typeof fetch, env?: Record<string, string|undefined> }} PinCtx
 */

/**
 * Context for one IPC call. Only `nube.on` and `nube.token` are read from the payload:
 * any URL in it is ignored.
 * @param {{ withTransaction: PinCtx['withDb'] }} dbManager
 * @param {{ nube?: NubeAuth }} [payload]
 * @returns {PinCtx}
 */
export function pinCtxFor(dbManager, payload) {
  const nube = payload?.nube;
  return {
    withDb: (fn) => dbManager.withTransaction(fn),
    nube: { on: !!nube?.on, token: String(nube?.token || '') },
  };
}

export function adminPinServerBase(env = process.env) {
  const raw = String(env.R_PLUS_CLOUD_SYNC_URL || '').trim();
  return (raw || DEFAULT_CLOUD_SYNC_URL).replace(/\/+$/, '');
}

const refuse = (message) => Object.assign(new Error(message), { code: 'ADMIN_PIN_REFUSED' });
const cleanPin = (pin) => String(pin ?? '').trim();

/** The Worker's own Spanish text when it sent one; else a short status line. */
function refusalFor(status, data) {
  const msg = typeof data?.message === 'string' ? data.message.trim() : '';
  return refuse(msg || `Nube no pudo revisar el PIN (${status}).`);
}

/** @param {PinCtx} ctx @param {string} path @param {string} token @param {unknown} [body] */
async function callServer(ctx, path, token, body) {
  const fetchImpl = ctx.fetchImpl || fetch;
  let res;
  let data = null;
  try {
    res = await fetchImpl(adminPinServerBase(ctx.env) + PREFIX + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      // A 3xx could carry the token and PIN to another host: refuse it (fetch throws → refusal).
      redirect: 'error',
    });
    data = await res.json().catch(() => null);
  } catch {
    throw refuse(OFFLINE);
  }
  return { status: res.status, data };
}

/**
 * @param {PinCtx} ctx
 * @param {{ needStatus?: boolean }} [opts]
 * @returns {Promise<{ mode: 'local' } | { mode: 'server', token: string, set: boolean|null }>}
 *   set is null when the flag is on and no status was asked.
 */
async function resolveMode(ctx, { needStatus = false } = {}) {
  const flag = await ctx.withDb((db) => getAppMeta(db, SERVER_FLAG) === '1');
  if (!flag && !ctx.nube?.on) return { mode: 'local' };
  const token = String(ctx.nube?.token || '').trim();
  if (!token) throw refuse(SIGNED_OUT);
  if (flag && !needStatus) return { mode: 'server', token, set: null };
  return { mode: 'server', token, set: await serverPinSet(ctx, token, flag) };
}

/**
 * GET /status. The first `set: true` turns the one-way flag on.
 * @param {PinCtx} ctx @param {string} token @param {boolean} flag
 * @returns {Promise<boolean>}
 */
async function serverPinSet(ctx, token, flag) {
  const { status, data } = await callServer(ctx, '/status', token);
  if (status !== 200 || typeof data?.set !== 'boolean') throw refusalFor(status, data);
  if (data.set && !flag) await markServerMode(ctx);
  return data.set;
}

/** @param {PinCtx} ctx */
const markServerMode = (ctx) => ctx.withDb((db) => setAppMeta(db, SERVER_FLAG, '1'));

/**
 * @param {PinCtx} ctx
 * @returns {Promise<{ isSet: boolean, server: boolean }>}
 */
export async function adminPinStatus(ctx) {
  const mode = await resolveMode(ctx, { needStatus: true });
  if (mode.mode === 'local') return { isSet: await ctx.withDb((db) => hasAdminAccessCode(db)), server: false };
  return { isSet: !!mode.set, server: true };
}

/**
 * Throws a refusal (offline, signed out, no server PIN, rate limit, any odd answer).
 * @param {PinCtx} ctx
 * @param {unknown} pin
 * @returns {Promise<{ mode: 'local' } | { mode: 'server', valid: boolean }>}
 *   'local' → the caller checks the local PIN, inside its own transaction.
 */
export async function checkAdminPin(ctx, pin) {
  const mode = await resolveMode(ctx);
  if (mode.mode === 'local') return mode;
  if (mode.set === false) throw refuse(NOT_SET);
  const code = cleanPin(pin);
  if (!code) return { mode: 'server', valid: false };
  const { status, data } = await callServer(ctx, '/verify', mode.token, { pin: code });
  // Only an explicit ok === true passes. A wrong PIN is 200 ok:false.
  if (status === 200 && data?.ok === true) return { mode: 'server', valid: true };
  if (status === 200 && data?.ok === false) return { mode: 'server', valid: false };
  throw refusalFor(status, data);
}

/**
 * No server PIN yet → POST /set-first (a Nube admin role only, the Worker checks).
 * A server PIN → POST /change with the current one.
 * @param {PinCtx} ctx
 * @param {{ currentCode?: unknown, newCode: unknown }} codes
 * @returns {Promise<{ mode: 'local' } | { mode: 'server' }>}
 */
export async function setAdminPin(ctx, { currentCode, newCode }) {
  const mode = await resolveMode(ctx, { needStatus: true });
  if (mode.mode === 'local') return mode;
  const next = cleanPin(newCode);
  const { status, data } = mode.set
    ? await callServer(ctx, '/change', mode.token, { current: cleanPin(currentCode), next })
    : await callServer(ctx, '/set-first', mode.token, { pin: next });
  if (status !== 200 || data?.ok !== true) throw refusalFor(status, data);
  await markServerMode(ctx);
  return { mode: 'server' };
}
