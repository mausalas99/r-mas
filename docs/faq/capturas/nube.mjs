/* global document, window, localStorage, sessionStorage */
/**
 * Nube part of the FAQ screenshots: healthy panel, every sub-view, and the
 * failures a resident can fix alone (no network, server error, changes
 * waiting, expired session, second device, wrong join code, R+ Móvil).
 * Failures are injected on the device's own Nube requests (local Worker only).
 */
import { closeToasts, dismissLearnHub, waitForBoot, goArea, pasteAndSave, openPatient } from '../../../packages/core/scripts/e2e/harness.mjs';
import { fullLabs } from '../../../packages/core/scripts/e2e/some-fixtures.mjs';
import { chromium, devices } from 'playwright';
import { snap, step, sizeWindow, IMG_DIR } from './lib.mjs';

const POP = '#nube-popover';
const HOME = '#connection-dropdown .cloud-sync-view[data-cloud-view="status"]';

/** Wrap the main-process Nube fetch so requests can be failed on purpose. */
const tapNet = (d) => d.app.evaluate(({ ipcMain }) => {
  const g = (globalThis.__e2e ||= {});
  if (g.netTapped) return;
  const orig = ipcMain._invokeHandlers.get('cloud-sync-fetch');
  Object.assign(g, { netTapped: true, block: null, blockStatus: 0 });
  ipcMain.removeHandler('cloud-sync-fetch');
  ipcMain.handle('cloud-sync-fetch', async (e, payload) => {
    const key = `${payload?.method || 'GET'} ${new URL(String(payload?.url || ''), 'http://x').pathname}`;
    if (g.block && new RegExp(g.block).test(key)) {
      if (!g.blockStatus) throw new Error('net::ERR_INTERNET_DISCONNECTED');
      return { ok: false, status: g.blockStatus, statusText: 'blocked', data: { error: 'service_unavailable' }, retryAfterMs: null };
    }
    const res = await orig(e, payload);
    if (res && !res.serverDate) res.serverDate = new Date().toUTCString();
    return res;
  });
});
const netBlock = (d, block, status = 0) => d.app.evaluate((_, [b, st]) => { Object.assign(globalThis.__e2e, { block: b, blockStatus: st }); }, [block, status]);

async function openPanel(page) {
  await closeToasts(page);
  if (await page.locator('#connection-dropdown.open').count()) return;
  await page.locator('#btn-header-team-sync').click();
  const open = page.locator(`${POP} [data-nube-pop="open-panel"]`);
  await page.waitForTimeout(600);
  if (await open.isVisible().catch(() => false)) await open.click();
  await page.locator('#connection-dropdown.open').waitFor({ timeout: 8000 });
  await page.waitForTimeout(500);
}
async function closePanel(page) {
  await closeToasts(page);
  await page.locator('#btn-connection-dropdown-close').click().catch(() => {});
  await page.waitForTimeout(500);
}
async function openView(page, view) {
  await openPanel(page);
  const nav = page.locator('[data-cloud-action="nav-options"]').locator('visible=true').first();
  if (await nav.isVisible().catch(() => false)) await nav.click();
  await page.waitForTimeout(300);
  await page.locator(`.cloud-sync-view[data-cloud-view="options"] [data-cloud-action="nav-view"][data-cloud-view="${view}"]`).click();
  await page.waitForTimeout(900);
}
const heroTitle = (page) => page.locator('#connection-dropdown .cloud-sync-hero-title').locator('visible=true').first().innerText().catch(() => '');
const diagLevel = (page) => page.locator('#connection-dropdown .cloud-nube-dashboard').first().getAttribute('data-level').catch(() => '');

export async function runNube(ctx, h) {
  const { A, launchDevice } = ctx;
  const { page } = A;
  const { until, P1, P2, USER_B, onboardWithShots } = h;

  await step(page, 'nube-ok', async () => {
    await closePanel(page);
    await page.keyboard.press('Escape');
    await closeToasts(page);
    await page.locator('#btn-header-team-sync').click();
    await until(async () => /Todo al día/.test(await page.locator(POP).innerText().catch(() => '')), 20000);
    await snap(page, '90-nube-01-vistazo', [
      { loc: page.locator('#btn-header-team-sync'), n: 1 },
      { loc: page.locator(`${POP} .nube-pop-title`), n: 2 },
      { loc: page.locator(`${POP} [data-nube-pop="sync"], ${POP} .cloud-sync-btn--primary`), n: 3 },
      { loc: page.locator(`${POP} [data-nube-pop="open-panel"]`), n: 4 },
    ]);
    await page.locator(`${POP} [data-nube-pop="open-panel"]`).click();
    await until(async () => (await heroTitle(page)) === 'Todo al día', 15000);
    await page.waitForTimeout(600);
    await snap(page, '90-nube-02-panel', [
      { loc: page.locator('#connection-dropdown .cloud-sync-chain').first(), n: 1 },
      { loc: page.locator(`${HOME} .cloud-sync-room`), n: 2 },
      { loc: page.locator('#connection-dropdown [data-cloud-action="sync-now"]').locator('visible=true'), n: 3 },
    ]);
    await page.locator(`${HOME} .cloud-sync-room`).scrollIntoViewIfNeeded().catch(() => {});
    await snap(page, '90-nube-03-tu-sala', [
      { loc: page.locator(`${HOME} [data-cloud-room-code]`), n: 1 },
      { loc: page.locator(`${HOME} [data-cloud-action="nav-options"]`), n: 2 },
      { loc: page.locator(`${HOME} [data-cloud-view="nube"]`), n: 3 },
    ]);
    await page.locator(`${HOME} [data-cloud-action="nav-options"]`).click();
    await page.waitForTimeout(600);
    await snap(page, '90-nube-04-opciones');
    await closePanel(page);
  });

  for (const [view, name] of [['equipo', '90-nube-05-equipo'], ['mobile', '90-nube-06-movil'], ['cuenta', '90-nube-07-cuenta'], ['nube', '90-nube-08-diagnostico-ok'], ['advanced', '90-nube-09-avanzado']]) {
    await step(page, name, async () => {
      await openView(page, view);
      if (view === 'nube') await until(async () => (await diagLevel(page)) === 'ok', 10000);
      await snap(page, name);
      await closePanel(page);
    });
  }

  await tapNet(A);

  // ── Sin internet ────────────────────────────────────────────────────────
  await step(page, 'err-sin-red', async () => {
    await netBlock(A, '/api/sync/', 0);
    await openView(page, 'nube');
    await page.locator('#connection-dropdown [data-cloud-diag-action="sync"]').first().click().catch(() => {});
    await until(async () => ['warn', 'error'].includes(await diagLevel(page)), 60000);
    await page.waitForTimeout(1500);
    await snap(page, '91-err-red-03-diagnostico', [
      { loc: page.locator('#connection-dropdown .cloud-sync-chain').locator('visible=true').first(), n: 1 },
      { loc: page.locator('#connection-dropdown .cloud-sync-hero-sync').locator('visible=true').first(), n: 2 },
    ]);
    // Expand the first «Cómo arreglar»
    const how = page.locator('#connection-dropdown').getByText('Cómo arreglar').locator('visible=true').first();
    if (await how.isVisible().catch(() => false)) {
      await how.scrollIntoViewIfNeeded();
      await snap(page, '91-err-red-04-problemas', [{ loc: how, n: 3 }]);
      await how.click();
      await page.waitForTimeout(700);
      await snap(page, '91-err-red-05-como-arreglar');
      await page.keyboard.press('Escape');
    }
    await closePanel(page);
    await page.keyboard.press('Escape');
    await closeToasts(page);
    await page.waitForTimeout(800);
    const errDlg = page.getByText('Error de sincronización', { exact: true }).locator('visible=true').first();
    if (await errDlg.isVisible().catch(() => false)) {
      const cerrar = page.getByRole('button', { name: 'Cerrar', exact: true }).locator('visible=true').first();
      await snap(page, '91-err-red-00-aviso', [{ loc: cerrar, n: 1 }], { toasts: true });
      await cerrar.click().catch(() => {});
      await page.waitForTimeout(500);
    }
    await snap(page, '91-err-red-01-icono', [{ loc: page.locator('#btn-header-team-sync'), n: 1 }, { loc: page.locator('#lan-connection-banner'), n: 2 }]);
    await page.locator('#btn-header-team-sync').click();
    await page.waitForTimeout(900);
    await snap(page, '91-err-red-02-vistazo', [{ loc: page.locator(POP), n: '!' }]);
    await page.keyboard.press('Escape');
  });

  // ── Cambios en espera mientras no hay red ──────────────────────────────
  await step(page, 'err-en-espera', async () => {
    await closeToasts(page);
    await goArea(page, 'nota');
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(600);
    const fc = page.locator('#patient-dashboard-mount input').nth(1);
    await fc.fill('96').catch(() => {});
    await fc.press('Tab').catch(() => {});
    await page.waitForTimeout(2500);
    await openPanel(page);
    await page.waitForTimeout(1000);
    await snap(page, '92-espera-01-panel', [{ loc: page.locator('#connection-dropdown [data-cloud-hero]').locator('visible=true').first(), n: 1 }]);
    await openView(page, 'nube');
    await page.waitForTimeout(800);
    await snap(page, '92-espera-02-diagnostico', [{ loc: page.locator('#connection-dropdown').getByText(/EN ESPERA DE ENV/i).first(), n: 1 }]);
    // Network back: «Reintentar ahora» empties the queue.
    await netBlock(A, null);
    const retry = page.locator('#connection-dropdown .cloud-sync-hero-sync').locator('visible=true').first();
    await snap(page, '92-espera-03-reintentar', [{ loc: retry, n: 2 }]);
    await retry.click().catch(() => {});
    await until(async () => (await diagLevel(page)) === 'ok', 60000);
    await page.waitForTimeout(800);
    await snap(page, '92-espera-04-al-dia');
    await closePanel(page);
  });

  // ── Servidor con error (503) ───────────────────────────────────────────
  await step(page, 'err-503', async () => {
    await netBlock(A, '/api/sync/', 503);
    await openView(page, 'nube');
    await page.locator('#connection-dropdown [data-cloud-diag-action="sync"]').first().click().catch(() => {});
    await until(async () => ['warn', 'error'].includes(await diagLevel(page)), 60000);
    await page.waitForTimeout(1200);
    await snap(page, '93-err-503-01-diagnostico');
    const copy = page.locator('#connection-dropdown').getByRole('button', { name: /Copiar informe|Informe técnico/ }).locator('visible=true').first();
    await copy.scrollIntoViewIfNeeded().catch(() => {});
    await snap(page, '93-err-503-02-copiar-informe', [{ loc: copy, n: 1 }]);
    await netBlock(A, null);
    await page.locator('#connection-dropdown .cloud-sync-hero-sync').locator('visible=true').first().click().catch(() => {});
    await until(async () => (await diagLevel(page)) === 'ok', 60000);
    await closePanel(page);
  });

  // ── Segundo dispositivo: un compañero entra a la misma sala ───────────
  let B = null;
  await step(page, 'companero', async () => {
    B = await launchDevice('b', 3792);
    await sizeWindow(B.app);
    await B.page.evaluate(() => localStorage.setItem('rplus-sala-view', 'cards'));
    await B.page.reload();
    await onboardWithShots(B.page, USER_B, 'b', { shots: false });
    await B.page.getByRole('button', { name: 'Abrir Mi rotación' }).click();
    const join = B.page.getByRole('button', { name: 'Unirme' }).first();
    await until(() => join.isVisible(), 30000);
    await B.page.waitForTimeout(500);
    await snap(B.page, '94-comp-01-unirme', [{ loc: join, n: 1 }]);
    await join.click();
    await B.page.waitForTimeout(2000);
    await closeToasts(B.page);
    await B.page.locator('#btn-connection-dropdown-close').click().catch(() => {});
    await B.page.keyboard.press('Escape');
    await dismissLearnHub(B.page);
    await until(() => h.patientVisible(B.page, P1).catch(() => false), 45000);
    await B.page.waitForTimeout(2500);
    await snap(B.page, '94-comp-02-llegan-pacientes');
  });

  await step(B ? B.page : page, 'filtros', async () => {
    const bp = B.page;
    await bp.evaluate(() => localStorage.setItem('rplus-sala-view', 'bar'));
    await bp.reload();
    await waitForBoot(bp);
    await dismissLearnHub(bp);
    await bp.waitForTimeout(1500);
    const filt = bp.locator('#btn-patient-filters');
    await snap(bp, '94-comp-03-filtros-boton', [{ loc: filt, n: 1 }]);
    await filt.click();
    await bp.waitForTimeout(700);
    await snap(bp, '94-comp-04-filtros');
    await bp.keyboard.press('Escape');
  });

  // ── Sesión expirada ────────────────────────────────────────────────────
  await step(B ? B.page : page, 'sesion-expirada', async () => {
    const bp = B.page;
    await closeToasts(bp);
    await bp.evaluate(async () => {
      const k = 'rpc-cloud-sync-token';
      localStorage.setItem(k, 'expired-demo-token');
      sessionStorage.setItem(k, 'expired-demo-token');
      const api = window.electronAPI;
      const s = api.cloudSyncRememberGetSync?.();
      if (s?.token) await api.cloudSyncRememberSet({ ...s, remember: true, token: 'expired-demo-token' });
    });
    await bp.reload();
    await until(() => bp.evaluate(() => document.body.classList.contains('connection-dropdown-open')), 40000);
    await bp.waitForTimeout(1500);
    const user = bp.locator('#connection-dropdown input[id^="cloud-sync-login"]').locator('visible=true');
    await user.first().fill(USER_B.username).catch(() => {});
    await snap(bp, '96-sesion-01-login', [
      { loc: user.nth(0), n: 1 }, { loc: user.nth(1), n: 2 },
      { loc: bp.locator('#connection-dropdown [data-cloud-action="login"]').locator('visible=true'), n: 3 },
      { loc: bp.locator('#connection-dropdown').getByText('¿Olvidaste tu contraseña?').locator('visible=true'), n: 4 },
    ]);
    await bp.locator('#connection-dropdown').getByText('¿Olvidaste tu contraseña?').locator('visible=true').first().click();
    await bp.waitForTimeout(600);
    await snap(bp, '96-sesion-02-recuperar');
  });

  // ── R+ Móvil (iPad) ────────────────────────────────────────────────────
  await step(page, 'movil', async () => {
    await openView(page, 'mobile');
    const copyLink = page.getByRole('button', { name: /Copiar enlace/ }).locator('visible=true').first();
    await snap(page, '97-movil-01-enlace', [{ loc: copyLink, n: 1 }, { loc: page.getByRole('button', { name: /Copiar QR/ }).locator('visible=true').first(), n: 2 }]);
    await copyLink.click();
    await page.waitForTimeout(500);
    const url = await A.app.evaluate(({ clipboard }) => clipboard.readText());
    await closePanel(page);
    if (!/^https?:/.test(url)) throw new Error('no mobile url: ' + url.slice(0, 80));
    const browser = await chromium.launch();
    const bctx = await browser.newContext({ ...devices['iPad (gen 7) landscape'] });
    const mp = await bctx.newPage();
    await mp.goto(url);
    await mp.waitForTimeout(9000);
    await mp.screenshot({ path: `${(await import('./lib.mjs')).IMG_DIR}/97-movil-02-ipad.png` });
    const name = mp.locator('.p-name').first();
    if (await name.isVisible().catch(() => false)) {
      await name.click();
      await mp.waitForTimeout(2500);
      await mp.screenshot({ path: `${(await import('./lib.mjs')).IMG_DIR}/97-movil-03-ipad-paciente.png` });
    }
    await browser.close();
  });

  // ── Salir de la sala → código erróneo → código correcto (device B) ─────
  await step(page, 'codigo-erroneo', async () => {
    const bp = page;
    await closeToasts(bp);
    await openPanel(bp);
    const dd = bp.locator('#connection-dropdown');
    const realCode = ((await dd.locator('[data-cloud-room-code]').locator('visible=true').first().textContent({ timeout: 8000 })) || '').replace(/\s+/g, '');
    if (!/^[A-Z0-9]{4,}$/.test(realCode)) throw new Error('room code not found: ' + realCode);
    const leave = dd.locator('[data-cloud-action="leave-room"]').locator('visible=true').first();
    await snap(bp, '95-codigo-00-salir', [{ loc: leave, n: 1 }]);
    await leave.click();
    await bp.waitForTimeout(1800);
    const code = dd.locator('[data-cloud-join-code]').locator('visible=true').first();
    await code.waitFor({ state: 'visible', timeout: 15000 });
    await code.scrollIntoViewIfNeeded();
    await code.fill('ZZZ999');
    const go = dd.locator('[data-cloud-action="join-room"]').locator('visible=true').first();
    await snap(bp, '95-codigo-01-unirse', [{ loc: code, n: 1 }, { loc: go, n: 2 }]);
    await go.click();
    await bp.waitForTimeout(1800);
    await snap(bp, '95-codigo-02-error', [{ loc: bp.locator('.toast').first(), n: '!' }], { toasts: true });
    await closeToasts(bp);
    await code.fill(realCode);
    await go.click();
    await until(async () => (await dd.locator('[data-cloud-action="leave-room"]').locator('visible=true').count()) > 0, 30000);
    await bp.waitForTimeout(1500);
    await snap(bp, '95-codigo-03-dentro', [{ loc: dd.locator('.cloud-sync-chain').locator('visible=true').first(), n: '✓' }]);
    await closePanel(bp);
  });

  if (B) await B.app.close().catch(() => {});
}

export { pasteAndSave, openPatient, fullLabs };
