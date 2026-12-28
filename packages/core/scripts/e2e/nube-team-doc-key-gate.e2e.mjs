#!/usr/bin/env node
/* global window */
/**
 * E2E: a desktop that holds no room key cannot push its team list plain over the
 * sealed one, and its team edit is not lost: the edit stays in its local DB (the
 * team list goes out by the direct sala push, not the outbox). Once it has the
 * key it pulls the sealed list, merges it and pushes the union sealed, so rows
 * written after the keying survive (Worker team-doc gate,
 * docs/core/29-clinical-ops-stale-guard.md "Mixed versions"; IM room
 * 2026-12-11). DEMO users only.
 *
 * Setup: A (owner) and B (member) share the Sala 1 room while it has no key (A's
 * first key upload is held). A makes a team, so the team list is plain. Then A's
 * key upload is released: A keys the room and pushes the team list sealed. B
 * still sees no key (its GET /dek is answered "no key"), as a desktop that was
 * open before the keying.
 *
 * Ways it can go wrong (each one is a check below):
 *   - the Worker merges B's plain team list into the sealed one (A never sees B's
 *     team, or the room copy turns plain)
 *   - B drops the refused edit (it never arrives, even after B gets the key)
 *   - B retries in a tight loop while it has no key
 *   - B's edit arrives as a blind sealed replace and wipes A's team made AFTER
 *     the keying (B never saw it)
 */
import { createRun, closeToasts } from './harness.mjs';
import { startWorker, nubeDevices, onboardNube, roomMeta, until, BASE, openNubePanel, pickThisMonth } from './nube-worker.mjs';

globalThis.__RPC_CLOUD_MOBILE_APP_VERSION__ = '8.6.2';
const { createCloudSyncApi } = await import('../../public/js/features/cloud-sync/api-client.mjs');

const tag = Date.now().toString(36).slice(-6);
const OWNER = { username: `demo_kgo_${tag}`, name: 'Dra. Demo Dueña', rank: 'R1' };
const MEMBER = { username: `demo_kgm_${tag}`, name: 'Dr. Demo Miembro', rank: 'R1' };
const TEAM_A = 'EQUIPO DEMO LLAVE A';
const TEAM_B = 'EQUIPO DEMO LLAVE B';
const TEAM_A2 = 'EQUIPO DEMO LLAVE A DOS'; // made after the keying: B never saw it
const LOOP_WINDOW_MS = 20_000;
/**
 * Retry pace with no user input, from the code: team-directory pull + background
 * push at most every 12 s (CLOUD_CLINICAL_OPS_PULL_MIN_MS, teams-guardia-bridge.mjs:55)
 * → 2 in 20 s; the room repush once per 60 s (CLINICAL_OPS_REPUSH_COOLDOWN_MS,
 * cloud-clinical-ops-sala.mjs:273) → 1; the activity push once per 60 s
 * (CLINICAL_ACTIVITY_TOUCH_MIN_MS, clinical-access-runtime/state.mjs:24) → 1. Sum: 4.
 * More is a tight loop.
 */
const LOOP_MAX_REFUSED = 4;

const r = createRun('nube-team-doc-key-gate');
const { check } = r;
const launchDevice = nubeDevices(r);

/**
 * Wrap a device's main-process Nube fetch. `holdKeyPut`: the owner's first
 * PUT /dek waits until released. `noKey`: GET /dek answers "no key". Every
 * refused push (409 room_key_required) is counted.
 */
async function wrapFetch(dev, { holdKeyPut = false, noKey = false } = {}) {
  await dev.app.evaluate(({ ipcMain }, opts) => {
    const orig = ipcMain._invokeHandlers.get('cloud-sync-fetch');
    let release;
    const gate = new Promise((res) => { release = res; });
    globalThis.__e2eKey = { ...opts, release, keyRequired: 0, pushes: 0, refusedAt: [] };
    ipcMain.removeHandler('cloud-sync-fetch');
    ipcMain.handle('cloud-sync-fetch', async (e, p) => {
      const url = String(p?.url || '');
      const method = String(p?.method || 'GET');
      const s = globalThis.__e2eKey;
      if (/\/rooms\/[^/]+\/dek$/.test(url)) {
        if (method === 'PUT' && s.holdKeyPut) await gate;
        if (method === 'GET' && s.noKey) return { ok: true, status: 200, statusText: 'OK', data: { dek: null } };
      }
      const res = await orig(e, p);
      if (method === 'POST' && url.endsWith('/mutations')) {
        s.pushes += 1;
        if (res?.status === 409 && res?.data?.error === 'room_key_required') {
          s.keyRequired += 1;
          s.refusedAt.push(Date.now());
        }
      }
      return res;
    });
  }, { holdKeyPut, noKey });
}
const keyState = (dev) => dev.app.evaluate(() => ({ ...globalThis.__e2eKey, release: undefined }));

/** Header ⇄ → Opciones → one sub-view (as nube-sync.e2e.mjs). */
const openConexion = async (page, view) => {
  await openNubePanel(page);
  const navOptions = page.locator('[data-cloud-action="nav-options"]');
  if (await until(() => navOptions.isVisible().catch(() => false), 15000)) await navOptions.click();
  if (view) await page.locator(`.cloud-sync-view[data-cloud-view="options"] [data-cloud-action="nav-view"][data-cloud-view="${view}"]`).click();
};
/** Onboarding «Paso 3 de 3 · Equipo» can cover the page: use its «Abrir Equipo», else Conexión › Equipo. */
async function createTeam(page, name) {
  const createOpen = page.locator('#btn-clinical-team-create-open');
  const openEquipo = page.getByRole('button', { name: 'Abrir Equipo' });
  // Equipo still open from an earlier call: the open panel covers the header ⇄.
  if (await createOpen.isVisible().catch(() => false)) {
    /* already there */
  } else if (await openEquipo.isVisible().catch(() => false)) await openEquipo.click();
  else await openConexion(page, 'equipo');
  await page.locator('#btn-clinical-team-create-open').click();
  await until(() => page.locator('#clinical-team-create-panel[open]').isVisible(), 4000);
  await page.locator('#clinical-team-create-name').fill(name);
  await page.locator('#clinical-team-create-sala').selectOption('Sala 1').catch(() => {});
  await pickThisMonth(page);
  await page.locator('#clinical-team-create-form [type="submit"]').click();
  await page.waitForTimeout(1500);
  await closeToasts(page);
}
/** The device's own team list (local DB), whatever screen it shows. */
const holdsTeam = (dev, name) =>
  dev.page
    .evaluate(() => window.electronAPI.dbClinicalOpsExport({}))
    .then((res) => JSON.stringify((res?.snapshot || res || {}).teams || []).includes(name));

await r.finish('Team list: a keyless desktop never pushes it plain over the sealed one', async () => {
  check('local Worker answers /ping', await startWorker(), BASE);

  const A = await launchDevice('a', 3795);
  await wrapFetch(A, { holdKeyPut: true });
  await onboardNube(A.page, OWNER);
  const room = await until(() => roomMeta(A.page), 15000, 500);
  check('A owns the Sala 1 room', room?.role === 'owner', room);

  const B = await launchDevice('b', 3796);
  await wrapFetch(B, { noKey: true });
  await onboardNube(B.page, MEMBER);
  check('B: same room as A', (await until(() => roomMeta(B.page), 15000, 500))?.id === room?.id);

  const token = await A.page.evaluate(() => globalThis.localStorage.getItem('rpc-cloud-sync-token') || globalThis.sessionStorage.getItem('rpc-cloud-sync-token'));
  const serverView = createCloudSyncApi({ getBaseUrl: () => BASE, getToken: () => token, getRoomDek: () => null });
  const roomTeamDoc = async () => (await serverView.pull(room.id, 0, { scope: 'clinicalOps' }))?.state?.clinicalOps ?? null;

  await createTeam(A.page, TEAM_A);
  check('B sees A’s team while the room has no key (setup)', await until(() => holdsTeam(B, TEAM_A), 30000, 1000));

  await A.app.evaluate(() => globalThis.__e2eKey.release());
  check('A keys the room and the team list on the server turns sealed', await until(async () => (await roomTeamDoc())?.enc === 1, 90000, 2000));

  // A team that exists only in the sealed list: a blind sealed resend from B would erase it.
  await createTeam(A.page, TEAM_A2);
  await A.page.waitForTimeout(5000);
  check('A’s second team is in the sealed list (setup)', (await roomTeamDoc())?.enc === 1 && (await holdsTeam(A, TEAM_A2)));

  await createTeam(B.page, TEAM_B);
  check('B’s plain team push is refused (409 room_key_required)', await until(async () => (await keyState(B)).keyRequired >= 1, 30000, 1000));
  // Main-process clock, the same one that stamps refusedAt.
  const waitFrom = await B.app.evaluate(() => Date.now());
  await B.page.waitForTimeout(LOOP_WINDOW_MS);
  const waitTo = await B.app.evaluate(() => Date.now());
  check('the team list on the server stays sealed', (await roomTeamDoc())?.enc === 1);
  check('A does not get B’s team while B has no key', !(await holdsTeam(A, TEAM_B)));
  const held = await keyState(B);
  const inWindow = held.refusedAt.filter((t) => t >= waitFrom && t <= waitTo);
  const gapsS = held.refusedAt.slice(1).map((t, i) => ((t - held.refusedAt[i]) / 1000).toFixed(1));
  check(
    `B does not retry in a tight loop (≤ ${LOOP_MAX_REFUSED} refused pushes in the ${LOOP_WINDOW_MS / 1000} s wait)`,
    inWindow.length <= LOOP_MAX_REFUSED,
    { inWindow: inWindow.length, total: held.refusedAt.length, gapsS, pushes: held.pushes }
  );

  await B.app.evaluate(() => { globalThis.__e2eKey.noKey = false; });
  check('B’s team edit (kept in B’s local DB) arrives at A after B gets the key', await until(() => holdsTeam(A, TEAM_B), 120000, 2000));
  check('A still has its own team', await holdsTeam(A, TEAM_A));
  check('A’s team made after the keying survives B’s sealed push', await holdsTeam(A, TEAM_A2));
  check('B now sees A’s team made after the keying', await until(() => holdsTeam(B, TEAM_A2), 30000, 1000));
  check('the team list on the server is still sealed', (await roomTeamDoc())?.enc === 1);
  await r.shot(A.page, 'owner-sees-both-teams');

  check('no uncaught page errors', !A.pageErrors.length && !B.pageErrors.length, [...A.pageErrors, ...B.pageErrors].slice(0, 5));
  await B.app.close();
  await A.app.close();
});
