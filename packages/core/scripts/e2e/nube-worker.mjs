/* global window */
/**
 * Shared Nube pieces for multi-device E2E runs: a LOCAL copy of the real sync
 * Worker (`wrangler dev --local`, fresh D1 + Durable Object state per run,
 * never the real Cloudflare Worker) and the Nube sign-up walk.
 *
 * Also the panel/net helpers shared by nube-sync and nube-sync-merge (`openConexion`, `createTeam`, …).
 *
 * Importing this module points the app at the local Worker
 * (R_PLUS_CLOUD_SYNC_URL) and applies the D1 migrations.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { until, removeTempDir, closeToasts, dismissLearnHub, goArea } from './harness.mjs';
export { until };

// Always core's Worker, also when E2E_APP_ROOT points the app at HF or Neumo
// (they vendor this same Worker code).
const WORKER_DIR = path.resolve(import.meta.dirname, '../../cloud/sync-worker');
const WRANGLER = path.join(WORKER_DIR, 'node_modules/.bin/wrangler');
// E2E_WRANGLER_CONFIG=wrangler.staging.toml runs the same local Worker with staging's config and vars.
const CFG = process.env.E2E_WRANGLER_CONFIG ? ['-c', process.env.E2E_WRANGLER_CONFIG] : [];
const DB_NAME = CFG.length ? 'rplus-sync-staging' : 'rplus-sync';
// run-all.mjs gives each parallel slot its own 100-port block (E2E_PORT_OFFSET = slot * 10).
const PORT = 8790 + (Number(process.env.E2E_PORT_OFFSET) || 0) * 10 + Math.floor(Math.random() * 60);
export const BASE = `http://127.0.0.1:${PORT}`;
const API = `${BASE}/api/sync/v1`;
export const PASSWORD = 'Demo-e2e-Pass-2026!';

export const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-e2e-nube-'));
const wEnv = { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' };
let worker = null;
export const workerLog = [];

/**
 * `wrangler dev`'s own dev proxy sometimes dies when a client connection drops
 * ("Error inside ProxyWorker … Network connection lost", exit code 1), taking
 * the local Worker down mid-scenario: every device then gets
 * ERR_CONNECTION_REFUSED. That is dev tooling, not R+, so an exit nobody asked
 * for (not stopWorker) restarts it on the same port and the same persisted
 * data — the outage the app already rides out in the "Worker down" steps.
 */
function spawnWorker() {
  const w = spawn(
    WRANGLER,
    ['dev', ...CFG, '--local', '--persist-to', stateDir, '--port', String(PORT), '--ip', '127.0.0.1',
      '--var', 'SYNC_ADMIN_KEY:e2e-admin-key', '--var', 'WORKER_DATA_KEY:' + 'ab'.repeat(32)],
    // Own process group: wrangler runs workerd as grandchildren, so kill the whole group.
    { cwd: WORKER_DIR, env: wEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: true },
  );
  w.stdout.on('data', (b) => workerLog.push(...String(b).split('\n').filter((l) => /\] (GET|POST|PUT|DELETE)|rror/.test(l))));
  // stderr unfiltered + how it ended, for diagnosis.
  w.stderr.on('data', (b) => workerLog.push(...String(b).split('\n').filter((l) => l.trim())));
  w.on('exit', (code, signal) => {
    const unexpected = w === worker;
    workerLog.push(`[e2e] wrangler (pid ${w.pid}) exited code=${code} signal=${signal} at ${new Date().toISOString()}${unexpected ? ' — restarting' : ' (stopWorker)'}`);
    if (!unexpected) return;
    killGroup(w, 'SIGKILL'); // leftover workerd would keep the port
    worker = spawnWorker();
  });
  return w;
}
export function startWorker() {
  worker = spawnWorker();
  return until(() => fetch(`${API}/ping`).then((res) => res.ok), 60000);
}
function killGroup(w, sig) {
  try { process.kill(-w.pid, sig); } catch { /* already gone */ }
}
export function stopWorker() {
  if (!worker) return Promise.resolve();
  const w = worker;
  worker = null;
  return new Promise((res) => {
    const force = setTimeout(() => { killGroup(w, 'SIGKILL'); res(); }, 8000);
    w.once('exit', () => { clearTimeout(force); setTimeout(res, 500); });
    killGroup(w, 'SIGTERM');
  });
}
/** Read-only look at the Worker's D1, straight from the local sqlite file. */
export function d1Query(sql) {
  for (let left = 4; ; left--) {
    try {
      return String(execFileSync(WRANGLER, ['d1', 'execute', DB_NAME, ...CFG, '--local', '--persist-to', stateDir, '--json',
        '--command', sql], { cwd: WORKER_DIR, env: wEnv, maxBuffer: 64 << 20 }));
    } catch (e) {
      // The running local Worker can hold the sqlite lock for a moment: wait and ask again.
      if (!left || !/SQLITE_BUSY|database is locked/.test(`${e.message}${e.stdout}${e.stderr}`)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
    }
  }
}

/**
 * r.launch with each device's renderer console kept for diagnosis; on exit the
 * consoles + Worker log land in <artifactDir>/console.json and the Worker dies.
 */
export function nubeDevices(r) {
  const consoleLogs = {};
  process.on('exit', () => {
    fs.writeFileSync(path.join(r.artifactDir, 'console.json'), JSON.stringify({ ...consoleLogs, worker: workerLog }, null, 1));
    if (worker) killGroup(worker, 'SIGKILL');
    removeTempDir(stateDir); // sync on purpose: this is an exit handler
  });
  return async function launchDevice(profile, lanPort) {
    const d = await r.launch({ profile, lanPort });
    const log = (consoleLogs[profile] ||= []);
    d.consoleLog = log; // a failing check can print this device's recent lines
    d.page.on('console', (m) => {
      if (m.type() !== 'debug' && !/\[perf\]/.test(m.text())) log.push(m.type() + ' ' + m.text().replace(/access_token=[^&\s]+/g, 'access_token=…').slice(0, 400));
    });
    return d;
  };
}

/** Fresh install → Nube → @usuario, name, rank, Sala 1, password → recovery code → app. */
export async function onboardNube(page, user) {
  await page.locator('[data-sync-mode="nube"]').click();
  await page.locator('#onboard-username').fill(user.username);
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await page.locator('#onboard-clinical-name').fill(user.name);
  await page.getByRole('button', { name: 'Siguiente' }).click();
  await page.locator('#onboard-rank').selectOption(user.rank || 'R2');
  await page.locator('#onboard-sala').selectOption(user.sala || 'Sala 1');
  await page.locator('#onboard-nube-password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Guardar perfil' }).click();
  const cont = page.locator('button:visible', { hasText: /^Continuar/ });
  await cont.waitFor({ timeout: 20000 });
  const recovery = flat(await page.locator('body').innerText());
  const lockedBeforeCheck = await cont.isDisabled();
  await page.getByText('Lo guardé en un lugar seguro').click();
  await cont.click();
  // R4/admin skip the "join a team" gate and land in the app.
  const landing = user.rank === 'R4' ? page.locator('.topbar-area-btn') : page.getByRole('button', { name: 'Abrir Equipo' });
  await landing.waitFor({ timeout: 15000 });
  const done = flat(await page.locator('body').innerText());
  return { recovery, lockedBeforeCheck, done };
}

/**
 * Header ⇄ icon → the full Nube panel. Signed in with a sala, the icon first
 * opens the quick look (board «Nube C»); press its «Abrir panel».
 */
export async function openNubePanel(page) {
  await page.locator('#btn-header-team-sync').click();
  const openPanel = page.locator('#nube-popover [data-nube-pop="open-panel"]');
  const panel = page.locator('#connection-dropdown.open');
  await until(async () => (await openPanel.isVisible().catch(() => false)) || (await panel.isVisible().catch(() => false)), 5000);
  if (await openPanel.isVisible().catch(() => false)) await openPanel.click();
}

/** ⇄ → panel → Opciones → one sub-view (equipo/cuenta/mobile/admin/nube/advanced). */
export async function openNubeView(page, view) {
  await openNubePanel(page);
  const navOptions = page.locator('[data-cloud-action="nav-options"]');
  // The panel can still be rebuilding its home view (e.g. right after a join).
  if (await until(() => navOptions.isVisible().catch(() => false), 5000)) await navOptions.click();
  await page.locator(`.cloud-sync-view[data-cloud-view="options"] [data-cloud-action="nav-view"][data-cloud-view="${view}"]`).click();
}

export const roomMeta = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rpc-cloud-sync-room-meta') || 'null'));
export const patientVisible = (page, p) =>
  page.locator(`.p-name[title*="${p.exp}"]`).evaluateAll((els) => els.some((e) => e.getBoundingClientRect().width > 0));

process.env.R_PLUS_CLOUD_SYNC_URL = BASE;
execFileSync(WRANGLER, ['d1', 'migrations', 'apply', DB_NAME, ...CFG, '--local', '--persist-to', stateDir],
  { cwd: WORKER_DIR, env: wEnv, stdio: 'ignore' });
// The tours' stand-in for the admin (account approval, assertApproved): a sign-up's ward
// request is approved as it is made, so its first ensure-turn passes. The app asks right after
// register, so approving later would be a race. Writes what /admin/sala-requests/:id/approve writes.
d1Query(`CREATE TRIGGER e2e_approve AFTER UPDATE OF approval_status ON users WHEN NEW.approval_status = 'pending' BEGIN
  UPDATE sala_requests SET status = 'approved', assigned_sala = requested_sala, decided_at = datetime('now') WHERE user_id = NEW.id AND status = 'pending';
  UPDATE users SET approval_status = 'approved' WHERE id = NEW.id;
END`);
/** One more ward for an account that already exists: the approved request an admin would leave. */
export const approveSala = (username, sala) => d1Query(`INSERT INTO sala_requests (id, user_id, requested_sala, assigned_sala, status, created_at, decided_at)
  SELECT lower(hex(randomblob(16))), id, '${sala}', '${sala}', 'approved', datetime('now'), datetime('now') FROM users WHERE username = '${username}'`);

/** Header ⇄ button → Opciones → one named sub-view (mobile/equipo/cuenta/admin/nube/advanced). */
export const openConexion = async (page, view) => {
  await openNubePanel(page);
  const navOptions = page.locator('[data-cloud-action="nav-options"]');
  // The panel can still be rebuilding its home view (e.g. right after a room switch).
  if (await until(() => navOptions.isVisible().catch(() => false), 15000)) await navOptions.click();
  // The status home has its own «Detalles técnicos» row to the same view; use the Opciones one.
  if (view) await page.locator(`.cloud-sync-view[data-cloud-view="options"] [data-cloud-action="nav-view"][data-cloud-view="${view}"]`).click();
};
export const closeConexion = (page) => page.locator('#btn-connection-dropdown-close').click().catch(() => {});
/**
 * All Nube HTTP runs in the main process ('cloud-sync-fetch' IPC → net), so renderer
 * routes never see it. Wrap that handler to log pushed paths or fail requests by "METHOD /path".
 */
export const tapNet = (d, { serverDate = true } = {}) => d.app.evaluate(({ ipcMain }, withDate) => {
  const g = (globalThis.__e2e ||= {});
  // A second tap only changes the date option: the wrapper is already there.
  if (g.netTapped) { g.withDate = withDate; return; }
  const orig = ipcMain._invokeHandlers.get('cloud-sync-fetch');
  if (!orig) throw new Error('cloud-sync-fetch handler not found');
  Object.assign(g, { netTapped: true, net: [], block: null, blockStatus: 0, withDate });
  ipcMain.removeHandler('cloud-sync-fetch');
  ipcMain.handle('cloud-sync-fetch', async (e, payload) => {
    const key = `${payload?.method || 'GET'} ${new URL(String(payload?.url || ''), 'http://x').pathname}`;
    const body = typeof payload?.body === 'string' ? payload.body : '';
    const entry = { at: Date.now(), key, bytes: body.length, paths: [...body.matchAll(/"path":"([^"]+)"/g)].map((m) => m[1]) };
    g.net.push(entry);
    if (g.block && new RegExp(g.block).test(key)) return { ok: false, status: g.blockStatus, statusText: 'e2e blocked', data: { error: 'e2e blocked' }, retryAfterMs: null };
    const res = await orig(e, payload);
    // For a red run's log: the status, and for room calls the answer's shape (no id, no code).
    entry.status = res?.status;
    if (/\/rooms\//.test(key)) entry.answer = { fields: Object.keys(res?.data || {}), error: res?.data?.error, message: res?.data?.message };
    // wrangler dev sends no Date header (Cloudflare's edge does): stand in for it so the app can learn its clock offset.
    if (g.withDate && res && !res.serverDate) res.serverDate = new Date().toUTCString();
    return res;
  });
}, serverDate);
/** Fail matching requests: status 0 = network down, or an HTTP status (503, 404…). null lifts it. */
export const netBlock = (d, block, status = 0) => d.app.evaluate((_, [b, st]) => { Object.assign(globalThis.__e2e, { block: b, blockStatus: st }); }, [block, status]);
export const patientIdOf = (page, p) =>
  page.locator(`.p-name[title*="${p.exp}"]`).first().evaluate((el) => el.closest('[data-patient-id]')?.dataset.patientId || null);
export const deleteCard = async (page, p) => {
  await closeToasts(page);
  const card = page.locator('.patient-card, [class*=patient-card]', { has: page.locator(`.p-name[title*="${p.exp}"]`) }).first();
  await card.hover();
  await card.locator('.btn-delete-card').click();
  await page.locator('.wb-confirm-modal [data-wb-confirm-ok]').click();
};
export const clinicalOpsOf = (page) => page.evaluate(() => window.electronAPI.dbClinicalOpsExport({})).then((res) => res?.snapshot || res || {});
/** Conexión › Opciones › Equipo › «Crear equipo» (⇄ can open a quick-look popover first: openConexion rides it out). */
/** «Crear equipo» offers next month in the last 5 days of a month; a next-month team takes no patients today. */
export const pickThisMonth = (page) => page.locator('#clinical-team-create-rotation').selectOption('current');
export const createTeam = async (page, name, sala = 'Sala 1') => {
  await openConexion(page, 'equipo');
  await page.locator('#btn-clinical-team-create-open').click();
  await page.locator('#clinical-team-create-name').fill(name);
  await page.locator('#clinical-team-create-sala').selectOption(sala).catch(() => {});
  await pickThisMonth(page);
  await page.locator('#clinical-team-create-form [type="submit"]').click();
};
export const backToLabs = async (page) => {
  await closeToasts(page);
  await page.locator('#btn-connection-dropdown-close').click().catch(() => {});
  await page.keyboard.press('Escape');
  await dismissLearnHub(page);
  await goArea(page, 'lab');
};
