#!/usr/bin/env node
/**
 * A device with an expired Nube token opens on the Nube login form (throwaway
 * profile). Runs on the local Worker; STAGING_URL=https://…staging… runs it on
 * the staging Worker instead (never the real one).
 *   node scripts/e2e/nube-session-expired.e2e.mjs
 * Steps: sign up → spoil the stored token → reload → the Nube panel opens by
 * itself, the dead token is gone, the login fields are empty.
 */
/* global document, window, MutationObserver */
import { createRun, dismissLearnHub, closeToasts } from './harness.mjs';
import { startWorker, nubeDevices, onboardNube, until } from './nube-worker.mjs';

const STAGING = String(globalThis.process.env.STAGING_URL || '').replace(/\/$/, '');
if (STAGING) {
  if (!/staging/i.test(STAGING)) { globalThis.console.error('STAGING_URL host must contain "staging".'); globalThis.process.exit(1); }
  globalThis.process.env.R_PLUS_CLOUD_SYNC_URL = STAGING;
}

const tag = Date.now().toString(36).slice(-6);
const USER = { username: `demo_x_${tag}`, name: 'Dr. Demo Expira', sala: globalThis.process.env.STAGING_SALA || 'Sala 2' };
const TOKEN_KEY = 'rpc-cloud-sync-token';

const r = createRun('nube-session-expired');
const { check } = r;
const launchDevice = nubeDevices(r);

await r.finish('Expired Nube session opens the login panel', async () => {
  if (!STAGING) check('local Worker answers /ping', await startWorker());
  const A = await launchDevice('a', 3793);
  const { page } = A;
  await onboardNube(page, USER);
  await closeToasts(page);
  await page.locator('#btn-connection-dropdown-close').click().catch(() => {});
  await dismissLearnHub(page);
  const hasToken = () => page.evaluate((k) => !!(globalThis.localStorage.getItem(k) || globalThis.sessionStorage.getItem(k)), TOKEN_KEY);
  check('signed in: token stored', await until(hasToken, 15000));
  check('panel closed before expiry', !(await page.evaluate(() => globalThis.document.body.classList.contains('connection-dropdown-open'))));
  await r.shot(page, '1-signed-in');

  // Spoil the token everywhere the app reads it, including the Recuérdame copy on disk.
  await page.evaluate(async (k) => {
    globalThis.localStorage.setItem(k, 'expired-demo-token');
    globalThis.sessionStorage.setItem(k, 'expired-demo-token');
    const api = globalThis.electronAPI;
    const snap = api.cloudSyncRememberGetSync?.();
    if (snap?.token) await api.cloudSyncRememberSet({ ...snap, remember: true, token: 'expired-demo-token' });
  }, TOKEN_KEY);
  // Evidence for a red run: every Nube API call after the reload (path, status, ms since the reload).
  const calls = [];
  const tReload = Date.now();
  const ms = () => Date.now() - tReload;
  const apiPath = (u) => { try { return new URL(u).pathname; } catch { return String(u); } };
  page.on('response', (res) => { if (res.url().includes('/api/sync/v1/')) calls.push(`${ms()}ms ${res.request().method()} ${apiPath(res.url())} ${res.status()}`); });
  // Panel timeline in the page itself: each change of the panel's open state and each focus or visibility event,
  // in ms since the document started. Installed before the reload so nothing is missed.
  await page.addInitScript(() => {
    const log = [];
    globalThis.__panelLog = log;
    const t = () => Math.round(performance.now());
    const state = () => `focus=${document.hasFocus()} vis=${document.visibilityState}`;
    let was = null;
    const seen = () => {
      const open = !!document.body?.classList.contains('connection-dropdown-open');
      if (open !== was) { was = open; log.push(`${t()}ms panel ${open ? 'OPEN' : 'CLOSED'} ${state()}`); }
    };
    new MutationObserver(seen).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
    for (const ev of ['blur', 'focus']) window.addEventListener(ev, () => log.push(`${t()}ms window ${ev} ${state()}`));
    document.addEventListener('visibilitychange', () => log.push(`${t()}ms visibilitychange ${state()}`));
  });
  const panelLog = () => page.evaluate(() => globalThis.__panelLog || []).catch((e) => [`panel log unreadable: ${e.message}`]);
  page.on('requestfailed', (req) => { if (req.url().includes('/api/sync/v1/')) calls.push(`${ms()}ms ${req.method()} ${apiPath(req.url())} FAILED ${req.failure()?.errorText || ''}`); });
  await page.reload();
  const opened = await until(() => page.evaluate(() => globalThis.document.body.classList.contains('connection-dropdown-open')), 40000);
  // The detail is the call list: on green it is the info line, on red it says what the page did.
  check('Nube panel opened by itself', opened, { openedAfterMs: opened ? ms() : null, calls: calls.slice(0, 25), panel: (await panelLog()).slice(0, 40) });
  check('dead token removed', !(await hasToken()));
  await page.waitForTimeout(1500);
  await r.shot(page, '2-login-panel');
  const fields = await page.evaluate(() => [...globalThis.document.querySelectorAll('#connection-dropdown input[id^="cloud-sync-login"]')]
    .filter((i) => i.offsetParent && i.type !== 'hidden' && i.type !== 'checkbox')
    .map((i) => ({ id: i.id, type: i.type, empty: !i.value })));
  const fieldsOk = fields.length > 0 && fields.every((f) => f.empty);
  check('login fields shown and empty', fieldsOk, fieldsOk ? fields : { fields, calls: calls.slice(0, 25), panel: (await panelLog()).slice(0, 40) });
  check('no red expiry bar on the main app', await page.evaluate(() => !globalThis.document.getElementById('nube-session-banner')));
});
