/* global document, getComputedStyle, requestAnimationFrame, innerWidth, innerHeight, screenX, screenY */
/**
 * Shared E2E harness: launch the real R+ Electron app on a throwaway userData,
 * stub the outside world (hospital lab repository, native dialogs, Downloads),
 * record named checks, and write the run artifact.
 *
 * Artifact: e2e-artifacts/<name>/<run-id>/ with report.json + screenshots.
 */
import { _electron as electron } from 'playwright';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { FEATURE_HINTS } from '../../public/js/feature-hints.mjs';
import { installFakeClipboard } from './fake-clipboard.mjs';
import { TABLE } from './some-fixtures.mjs';

/** App under test. E2E_APP_ROOT=packages/hf (or packages/neumo) runs a spec against a companion app. */
export const repoRoot = process.env.E2E_APP_ROOT
  ? path.resolve(process.env.E2E_APP_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
// A companion app runs on its own Electron (its native DB add-on is built for that version);
// resolution falls back up the tree to the root Electron when the app has none.
const appElectronPath = process.env.E2E_APP_ROOT
  ? createRequire(path.join(repoRoot, 'package.json'))('electron')
  : electronPath;

/** Poll fn until it returns truthy or the timeout passes; returns the last value. */
export const until = async (fn, timeout = 30000, step = 500) => {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn().catch(() => false);
    if (v || Date.now() > end) return v;
    await new Promise((res) => setTimeout(res, step));
  }
};

/**
 * hints: keep the «Guía»/«Nuevo» hint bubbles (per run, or per launch()).
 * Off by default: a bubble over a control swallows the scenario's click on it.
 */
export function createRun(name, { hints: runHints = false } = {}) {
  const runId = new Date().toISOString().replace(/[:.]/g, '-');
  const artifactDir = process.env.E2E_ARTIFACT_DIR || path.join(repoRoot, 'e2e-artifacts', name, runId);
  // One throwaway userData per profile: a second profile is a second device (Nube sync runs).
  const userDataDirs = {};
  const userDataFor = (profile) =>
    (userDataDirs[profile] ||= fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-e2e-ud-')));
  const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-e2e-dl-'));
  fs.mkdirSync(artifactDir, { recursive: true });
  const checks = [];
  // Speed numbers a scenario records (name → ms); printed and saved in report.json.
  const timings = {};
  let shotN = 0;
  const pages = [];
  /** The newest window still open: a tour with many devices closes the last one it launched long before it ends. */
  const openPage = () => pages.findLast((p) => !p.isClosed()) || pages.at(-1) || null;
  let lastCheckAt = Date.now();

  // Each line ends with the seconds since the previous check (the first: since the run started), so a log shows the slow step.
  function check(label, ok, detail) {
    checks.push({ name: label, ok: !!ok, detail: detail === undefined ? null : detail });
    const step = ((Date.now() - lastCheckAt) / 1000).toFixed(1);
    lastCheckAt = Date.now();
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail !== undefined ? '  — ' + JSON.stringify(detail) : ''}  +${step}s`);
  }

  // One accessibility scan per screenshot (see a11y.mjs).
  const a11y = createA11yRecorder(name);

  async function shot(page, label) {
    shotN += 1;
    await page.screenshot({ path: path.join(artifactDir, `${String(shotN).padStart(2, '0')}-${label}.png`) });
    await a11y.scan(page, label);
    if (lintUi) await lintScan(page, label);
  }

  // LINT_UI=1: also run lintapple (ui-policy.json) on every screenshot; findings go to lintapple.json.
  const lintUi = process.env.LINT_UI === '1';
  const lintFindings = [];
  async function lintScan(page, label) {
    const { checkPage } = await import('lintapple');
    const policy = JSON.parse(fs.readFileSync(path.join(repoRoot, 'ui-policy.json'), 'utf8'));
    const r = await checkPage(page, policy).catch(() => null);
    if (r) for (const f of r.findings) lintFindings.push({ screen: label, ...f });
  }

  async function launch({ profile = 'a', lanPort = 3791, fakePortal = false, hints = runHints } = {}) {
    const userDataDir = userDataFor(profile);
    const app = await electron.launch({
      executablePath: appElectronPath,
      args: [repoRoot, `--user-data-dir=${userDataDir}`],
      cwd: repoRoot,
      env: {
        ...process.env,
        R_PLUS_VERIFY_MODE: '1',
        R_PLUS_USER_DATA: userDataDir,
        // run-all.mjs gives each parallel slot its own port block.
        R_PLUS_LAN_HTTP_PORT: String(lanPort + (Number(process.env.E2E_PORT_OFFSET) || 0)),
      },
      timeout: 60000,
    });
    // Offline and deterministic: no hospital repository lookups, no native
    // dialogs, exported files land in a temp "Downloads" dir. fakePortal keeps
    // the real 'lab-repo-fetch' handler and lets setPortalScript() stub
    // main-process globalThis.fetch instead, for lib/lab-repo/* coverage.
    await app.evaluate(({ app: a, ipcMain, dialog }, cfg) => {
      a.setPath('downloads', cfg.dl);
      // repoReplies: queued answers for the next lab-repo-fetch calls (default: nothing found).
      globalThis.__e2e = { repoCalls: [], repoReplies: [], dialogs: [], portalCalls: [] };
      if (!cfg.fakePortal) {
        ipcMain.removeHandler('lab-repo-fetch');
        ipcMain.handle('lab-repo-fetch', (_e, p) => {
          globalThis.__e2e.repoCalls.push(p || null);
          return globalThis.__e2e.repoReplies.shift() || { studies: [] };
        });
      }
      dialog.showOpenDialog = async () => {
        globalThis.__e2e.dialogs.push('open');
        return { canceled: false, filePaths: [cfg.dl] };
      };
      dialog.showSaveDialog = async () => {
        globalThis.__e2e.dialogs.push('save');
        return { canceled: true };
      };
    }, { dl: downloadsDir, fakePortal });
    // Why an app left mid-run: main-process exit code/signal, renderer crash, window close.
    app.process().on('exit', (code, signal) => console.log(`[e2e] ${profile} app exit code=${code} signal=${signal} at ${new Date().toISOString()}`));
    app.process().stderr.on('data', (d) => {
      for (const line of String(d).split('\n')) if (line.includes('[e2e-gone]')) console.log(`[e2e] ${profile} ${line.trim()}`);
    });
    await app.evaluate(({ app: a, BrowserWindow }) => {
      const say = (m) => process.stderr.write(`[e2e-gone] ${m} at ${new Date().toISOString()}\n`);
      a.on('render-process-gone', (_e, _wc, d) => say(`render-process-gone reason=${d.reason} exitCode=${d.exitCode}`));
      a.on('child-process-gone', (_e, d) => say(`child-process-gone type=${d.type} reason=${d.reason} exitCode=${d.exitCode}`));
      a.on('before-quit', () => say(`before-quit ${new Error().stack.split('\n').slice(2, 6).join(' | ')}`));
      const watch = (w) => {
        const id = w.id;
        w.on('closed', () => say(`window ${id} closed`));
        w.webContents.on('destroyed', () => say(`webContents of window ${id} destroyed`));
      };
      BrowserWindow.getAllWindows().forEach(watch);
      a.on('browser-window-created', (_e, w) => watch(w));
    });
    const page = await app.firstWindow();
    // Tours press Meta+<key> for the macOS shortcut. Off macOS the app listens for Control (main.js maps Ctrl), so
    // translate here and the tours stay as they are. On macOS the key string is passed through unchanged.
    if (process.platform !== 'darwin') {
      const press = page.keyboard.press.bind(page.keyboard);
      // Cmd+Arrow moves the caret to the start or end of a text on macOS. On Linux that is Ctrl+Home / Ctrl+End.
      const CARET = { 'Meta+ArrowUp': 'Control+Home', 'Meta+ArrowDown': 'Control+End' };
      page.keyboard.press = (key, options) => press(CARET[key] || String(key).replace(/\bMeta\b/g, 'Control'), options);
    }
    for (const ev of ['crash', 'close']) page.on(ev, () => console.log(`[e2e] ${profile} window ${ev} at ${new Date().toISOString()}`));
    // Sala opens in the card view by default; these scenarios drive the sidebar.
    await page.waitForLoadState('domcontentloaded');
    // E2E_FAKE_CLIPBOARD=1 (set by run-all.mjs): this instance gets its own in-memory clipboard.
    // E2E_CPU_THROTTLE=6 runs the page 6 times slower, to copy a slow CI machine. Off by default.
    if (Number(process.env.E2E_CPU_THROTTLE) > 1) {
      await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.E2E_CPU_THROTTLE) });
    }
    if (process.env.E2E_FAKE_CLIPBOARD === '1') await installFakeClipboard(app, page);
    await applyE2eWindow(app);
    const salaCards = await page.evaluate((hintIds) => {
      globalThis.localStorage.setItem('rplus-sala-view', 'bar');
      // The full-record side panel opens by itself for a patient with no vitals; specs keep it closed.
      globalThis.localStorage.setItem('rpc-registro-autoopen', 'off');
      // Specs click tabs a lot; the «¿Muchos clics entre pestañas?» tip would cover the lab bar.
      globalThis.localStorage.setItem('rpc-keyboard-tab-shortcuts-adopted', '1');
      // R+ asks for the ward's labs by itself each hour; specs count the portal calls, so only ward-features lets it run.
      globalThis.localStorage.setItem('rpc-ward-labs-last', '9e15');
      if (hintIds) globalThis.localStorage.setItem('rpc-feature-hints-done', JSON.stringify(hintIds));
      // The 8.4.5 choice modal asks once; specs answer it up front (hints on only when a spec wants them).
      globalThis.localStorage.setItem('rpc-feature-hints-enabled', hintIds ? '0' : '1');
      return !!globalThis.document.body.dataset.salaView;
    }, hints ? null : FEATURE_HINTS.map((h) => h.id));
    if (salaCards) await page.reload();
    pages.push(page);
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    return { app, page, pageErrors };
  }

  /** Run the scenario, then always write report.json and clean temp dirs. Exits the process. */
  async function finish(scenario, run) {
    try {
      await run();
    } catch (err) {
      const page = openPage();
      if (page) await shot(page, 'crash').catch(() => {});
      const text = String((err && err.stack) || err);
      // The page state goes FIRST: only the first 7 lines print, and Playwright's own call log can fill 6.
      check('scenario ran to the end', false, `${await pageLine(page, text)}\n${text}`.split('\n').slice(0, 7).join('\n'));
    }
    const a11yCheck = a11y.verdict();
    if (a11yCheck) check(a11yCheck.name, a11yCheck.ok, a11yCheck.detail);
    const passed = checks.filter((c) => c.ok).length;
    const report = { scenario, runId, passed, failed: checks.length - passed, checks, timings, a11y: a11y.screens };
    fs.writeFileSync(path.join(artifactDir, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    if (lintUi) fs.writeFileSync(path.join(artifactDir, 'lintapple.json'), JSON.stringify(lintFindings, null, 2) + '\n');
    for (const dir of [...Object.values(userDataDirs), downloadsDir]) removeTempDir(dir);
    if (Object.keys(timings).length) {
      console.log('\nTimings (ms):');
      console.table(timings);
    }
    console.log(`\n${passed}/${checks.length} checks passed. Artifact: ${path.relative(repoRoot, artifactDir)}`);
    process.exit(report.failed === 0 ? 0 : 1);
  }

  return { artifactDir, downloadsDir, check, shot, launch, finish, timings };
}

/**
 * Mark every in-app «Guía» / «Nuevo» hint as seen, so no hint bubble covers a
 * control the scenario clicks. Call right after launch(); it survives restarts.
 */
export async function quietHints(page) {
  const { activeHints } = await import('../../public/js/feature-hints.mjs');
  const ids = activeHints().map((h) => h.id);
  await page.evaluate((a) => globalThis.localStorage.setItem('rpc-feature-hints-done', JSON.stringify(a)), ids);
  // Hints answered "off" up front, so the first-run «Nuevo: pistas en pantalla» choice never covers the page.
  await page.evaluate(() => globalThis.localStorage.setItem('rpc-feature-hints-enabled', '0'));
  // The full-record side panel opens by itself for a patient with no vitals; specs that are not about it keep it closed.
  await page.evaluate(() => globalThis.localStorage.setItem('rpc-registro-autoopen', 'off'));
}

/**
 * Switch the main area (Paciente, Laboratorio, Manejo, Agenda). The top bar
 * folds the areas into one pill that shows the active one: hover it first.
 */
/**
 * Page state for a red run, read in the page itself. Runs only after a scenario threw (see finish()).
 * With a selector (taken from a Playwright «locator('…')» error) it also describes that element.
 */
export async function inPageSnapshot(selector) {
  const css = (el) => { const c = getComputedStyle(el); return { display: c.display, visibility: c.visibility, opacity: c.opacity }; };
  const hides = (el) => { const c = getComputedStyle(el); return c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) === 0 || el.hidden; };
  const name = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}`;
  const out = {
    visibilityState: document.visibilityState,
    hasFocus: document.hasFocus(),
    window: [innerWidth, innerHeight],
    screenPos: [screenX, screenY],
    body: String(document.body?.className || ''),
    patient: document.querySelector('.patient-card.active .p-name, .p-name.active')?.getAttribute('title') || null,
    // Only what is really shown: a box with area, display not none, visibility not hidden.
    open: [...document.querySelectorAll('[class*="backdrop"].open, .modal.open, .modal-backdrop.open, [role="dialog"]:not([hidden])')]
      .filter((e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 0 && r.height > 0 && c.display !== 'none' && c.visibility !== 'hidden'; })
      .slice(0, 8).map(name),
  };
  if (selector) {
    try {
      const els = [...document.querySelectorAll(selector)];
      const el = els[0];
      let hiddenBy = null;
      let anim = 0;
      for (let e = el; e; e = e.parentElement) {
        anim += e.getAnimations ? e.getAnimations().length : 0;
        if (!hiddenBy && hides(e)) hiddenBy = name(e);
      }
      const r = el ? el.getBoundingClientRect() : null;
      // A layer on top of the element is the other way a hover never becomes stable.
      let covered = null;
      if (r && r.width > 0 && r.height > 0 && document.elementFromPoint) {
        const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        if (top && top !== el && !el.contains(top)) covered = name(top);
      }
      out.selector = { selector, count: els.length, box: r && [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)], css: el ? css(el) : null, hiddenBy, covered, animations: anim };
    } catch (e) { out.selector = { selector, note: `not a CSS selector: ${String(e.message).split('\n')[0]}` }; }
  }
  let frames = 0;
  const t0 = Date.now();
  await new Promise((res) => { const tick = () => { frames += 1; if (Date.now() - t0 >= 3000) res(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); setTimeout(res, 3200); });
  out.rafFramesIn3s = frames;
  return out;
}

/** One «PAGE {…}» line for a red run: never throws, 5 s cap, never changes the pass/fail result. */
async function pageLine(page, errorText) {
  if (!page) return 'PAGE unavailable: no page was launched';
  const selector = /locator\('(.+?)'\)/.exec(errorText)?.[1] ?? null;
  try {
    const snap = await Promise.race([page.evaluate(inPageSnapshot, selector), new Promise((res) => setTimeout(() => res(null), 5000))]);
    return snap ? `PAGE ${JSON.stringify(snap)}` : 'PAGE unavailable: no answer in 5 s';
  } catch (e) { return `PAGE unavailable: ${String(e.message).split('\n')[0]}`; }
}

/**
 * E2E_WINDOW=WxH (CI): in verify mode the app sizes its window to the display. A small runner display gave
 * 1024 × 700, and below 1100 px wide the section row (#exp-group-row) is display:none. Give the window the size of a
 * laptop display. Off by default. Tours that call electron.launch themselves must call this too.
 */
export async function applyE2eWindow(app) {
  if (!process.env.E2E_WINDOW) return;
  const [w, h] = process.env.E2E_WINDOW.split('x').map(Number);
  await app.evaluate(async ({ BrowserWindow }, [width, height]) => {
    const win = BrowserWindow.getAllWindows()[0];
    // revealWindow() (main.js) sets the display-sized bounds once; wait for it, then override.
    for (let i = 0; i < 100 && !(win.isVisible() && win.getBounds().x < -10000); i += 1) await new Promise((r) => setTimeout(r, 100));
    win.setBounds({ x: -20000, y: -20000, width, height });
  }, [w, h]);
}

/**
 * Delete a temp dir after a run. The app can still flush into its data dir for a moment after close (ENOTEMPTY
 * in CI, nota-evolucion run 7): retry, and never let the cleanup change the result: one warning line, then go on. The OS clears tmp anyway.
 */
export function removeTempDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) { console.warn(`cleanup of ${dir} skipped: ${e.code || e.message}`); }
}

let trackedPage = null;
/** For tours that start Electron themselves: remember the page, so crashText() can describe it. */
export function trackPage(page) { trackedPage = page; }
/** The text of a tour's crash check: «PAGE {…}» first, then the first 6 lines of the stack. */
export async function crashText(err) {
  const text = String((err && err.stack) || err);
  return `${await pageLine(trackedPage, text)}\n${text}`.split('\n').slice(0, 7).join('\n');
}

/** Hover the «clínico» group pill that opens the Expediente sections menu. */
export async function hoverClinicoPill(page) {
  await page.locator('.exp-group-pill[data-group="clinico"]').hover();
}

export async function goArea(page, id) {
  const tab = page.locator(`#apptab-${id}`);
  // Navigation D (R+): Agenda is a ward screen. Leave it by «‹ Paciente», enter it by the ward row or the button beside Censo.
  const back = page.locator('#ward-nav [data-ward-go="back"]');
  if (id !== 'agenda' && (await back.count()) && (await back.isVisible())) { await back.click(); await back.waitFor({ state: 'hidden' }); }
  if (await tab.evaluate((el) => el.classList.contains('active'))) return;
  if (id === 'agenda' && (await back.count())) {
    const inRow = page.locator('#ward-nav [data-ward-go="agenda"]');
    if (await inRow.isVisible()) await inRow.click();
    else await page.locator('#ward-agenda-btn').click();
    await page.locator('#appcontent-agenda').evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished))).catch(() => {});
    return;
  }
  // Cards board or Interconsulta board: no patient on screen, so no areas in the bar. The shortcut still works.
  if ((await back.count()) && !(await page.locator('.topbar-area').isVisible())) {
    await page.keyboard.press(`ControlOrMeta+${{ nota: 1, lab: 2, med: 3 }[id]}`);
    return;
  }
  // The area menu opens on a click in every app (R+ also opens it on hover).
  // Check the open class, not visibility: a closing menu still looks visible while it fades out.
  const pill = page.locator('.topbar-area-btn');
  if ((await pill.isVisible()) && !(await page.locator('.topbar-area.is-open').count())) await pill.click();
  await tab.click();
  // Let the area panel finish its slide-in before the next click lands on it.
  await page.locator(`#appcontent-${id}`).evaluate((el) => Promise.all(el.getAnimations().map((x) => x.finished))).catch(() => {});
}

/**
 * Fresh install → "Solo esta computadora" → app ready, help sheet closed. An app
 * that opens without onboarding (R+ Neumo) goes straight to the ready check.
 */
export async function onboardLocalOnly(page) {
  const local = page.locator('[data-sync-mode="local"]');
  await local.or(page.locator('.topbar-area')).first().waitFor({ state: 'visible' });
  if (await local.isVisible()) {
    await local.click();
    await page.locator('#clinical-onboard-local-confirm-btn').click();
  }
  await page.locator('.topbar-area').waitFor({ state: 'visible' });
  await dismissLearnHub(page);
}

/**
 * Close the Learn Hub like a user if it is open. Nothing opens it on its own
 * any more (in-app hint dots replaced the first-run pop-up), so no wait.
 */
export async function dismissLearnHub(page) {
  const hub = page.locator('#learn-hub-backdrop.open');
  if (await hub.count()) {
    await page.keyboard.press('Escape');
    await hub.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  }
}

/**
 * A SOME list whose antibiotics carry a DIA# that R+ has no record of opens
 * «Días de antibiótico sin registro» (8.4.2): keep SOME's day, like a user
 * who checks it and presses Guardar. No dialog → returns after `timeout`.
 */
export async function acceptAbxDias(page, timeout = 1500) {
  const ok = page.locator('[data-abx-dia-ok]');
  if (await ok.waitFor({ state: 'visible', timeout }).then(() => true, () => false)) {
    await ok.click();
    await ok.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
  }
}

/**
 * Dismiss toasts without a real mouse click: toasts slide while others close,
 * and a positional click can land on the header mode switch under them.
 */
export async function closeToasts(page) {
  for (const btn of await page.locator('.toast-close').all()) await btn.dispatchEvent('click', undefined, { timeout: 1000 }).catch(() => {});
}

export async function visiblePatientCount(page) {
  return page.locator('.p-name, .ic-line .ic-line__name').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().width > 0).length);
}

/** Open the "Pegar labs" box if needed, paste, press Procesar. */
// "Open" means the window has .open: a closing one stays visible for its 120 ms fade, then clicks on it time out.
export async function pasteAndProcess(page, text) {
  await closeToasts(page);
  // #btn-lab-paste lives on the Laboratorio tab, not the Paciente tab (left
  // active by a prior labsCard()-style read) — switch tabs first.
  const labTab = page.locator('#apptab-lab');
  if ((await labTab.count()) && !(await page.locator('#btn-lab-repo-batch').isVisible().catch(() => false))) {
    await goArea(page, 'lab');
  }
  if (!(await page.locator('#lab-paste-modal-backdrop.open #lab-input').isVisible())) {
    await closeToasts(page);
    await page.locator('#lab-bar-more > summary').click();
    await page.locator('#btn-lab-paste').click();
    await page.locator('#lab-input').waitFor({ state: 'visible' });
  }
  await page.locator('#lab-input').fill(text);
  await closeToasts(page);
  await page.locator('#btn-procesar').click();
}

/** Paste, confirm the preview if one opens, wait for the save. Returns the preview + toast text. */
export async function pasteAndSave(page, text) {
  await closeToasts(page);
  await pasteAndProcess(page, text);
  const confirm = page.locator('#lab-bulk-preview-confirm');
  const saved = page.locator('.toast', { hasText: /guardad/i });
  // A paste with no preview saves in about 100 ms and shows no «guardad» toast: the paste box closes
  // (#lab-input hidden). A refused paste keeps the box open and shows a «✕» toast. Waiting only for the
  // preview or the «guardad» toast cost the full 8 s on every such paste (measured 11.3 s per paste).
  await Promise.race([
    confirm.waitFor({ state: 'visible', timeout: 8000 }),
    saved.waitFor({ state: 'visible', timeout: 8000 }),
    page.locator('#lab-input').waitFor({ state: 'hidden', timeout: 8000 }),
    page.locator('.toast', { hasText: /✕/ }).first().waitFor({ state: 'visible', timeout: 8000 }),
  ]).catch(() => {});
  // The preview opens in the same tick as the paste box closes; give it a moment before deciding there is none.
  await confirm.waitFor({ state: 'visible', timeout: 400 }).catch(() => {});
  let preview = '';
  if (await confirm.isVisible()) {
    preview = await page.locator('.modal-backdrop.open', { has: confirm }).innerText();
    await confirm.click();
    await saved.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  }
  await page.waitForTimeout(300);
  return preview + '\n' + (await page.locator('.toast').allInnerTexts()).join('\n');
}

/**
 * Fake the hospital lab-repository portal at the main-process `fetch` level
 * (launch the app with `{ fakePortal: true }` first, which keeps the real
 * 'lab-repo-fetch' IPC handler). Each call to the stubbed `fetch` consumes
 * the next step in order (the last step repeats once exhausted).
 * @param {{ text?: string, base64?: string, contentType?: string, status?: number, ok?: boolean, setCookie?: string }[]} steps
 */
export async function setPortalScript(app, steps) {
  await app.evaluate((_e, portalSteps) => {
    let i = 0;
    globalThis.__e2e.portalCalls = [];
    globalThis.fetch = async (url, init) => {
      const opts = init || {};
      const step = portalSteps[Math.min(i, portalSteps.length - 1)];
      i += 1;
      globalThis.__e2e.portalCalls.push({
        url: String(url),
        method: opts.method || 'GET',
        body: opts.body || '',
        headers: opts.headers || {},
      });
      const body = step.base64
        ? Buffer.from(step.base64, 'base64')
        : Buffer.from(String(step.text || ''), 'utf8');
      const contentType = step.contentType || 'text/html';
      return {
        ok: step.ok !== false,
        status: step.status || 200,
        headers: {
          get: (name) => {
            const n = String(name).toLowerCase();
            if (n === 'content-type') return contentType;
            if (n === 'set-cookie') return step.setCookie || null;
            return null;
          },
          getSetCookie: () => (step.setCookie ? [step.setCookie] : []),
        },
        text: async () => body.toString('utf8'),
        arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength),
      };
    };
  }, steps);
}

/** Click patient p ({ exp, room }) in the list; fill "Completar ingreso" the first time. */
/** After a relaunch, wait out the «Preparando R+» boot screen that covers the app. */
/** Wait out the «Preparando R+» boot screen. It can appear a moment after
 * the census renders, so it must stay gone for 1.5 s. */
export async function waitForBoot(page) {
  await page.waitForFunction(() => {
    const d = globalThis.document;
    const now = performance.now();
    if (d.documentElement.classList.contains('clinical-onboarding-active') || d.querySelector('.clinical-onboard-boot-loader')) {
      globalThis.__e2eBootClearSince = 0;
      return false;
    }
    globalThis.__e2eBootClearSince ||= now;
    return now - globalThis.__e2eBootClearSince >= 1500;
  }, null, { timeout: 30000, polling: 100 });
}

export async function openPatient(page, p) {
  await closeToasts(page);
  // A refused paste leaves the paste box open over the list: close it like a user.
  if (await page.locator('#lab-input').isVisible()) {
    await page.keyboard.press('Escape');
    await page.locator('#lab-input').waitFor({ state: 'hidden', timeout: 5000 });
  }
  await page.locator(`.p-name[title*="${p.exp}"], .ic-line .ic-line__name[title*="${p.exp}"]`).locator('visible=true').first().click();
  const servicio = page.locator('#m-servicio');
  // Interconsulta «Completar ingreso» (8.5.0) asks for the servicio solicitante instead.
  const icSvc = page.locator('#m-ic-svc button').first();
  await servicio.or(icSvc).first().waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
  const icAdmit = await icSvc.isVisible();
  if (icAdmit || (await servicio.isVisible())) {
    if (icAdmit) await icSvc.click();
    else await servicio.fill('MEDICINA INTERNA');
    await page.locator('#m-cuarto').fill(p.room || '301');
    await page.locator('#m-cama').fill('01');
    await page.locator('#modal-save-btn, [data-onclick="savePatient"]').first().click();
    await page.locator('#m-cuarto').waitFor({ state: 'hidden' });
  }
}

// ── Accessibility ratchet ────────────────────────────────────────────────
// Every screenshot a scenario takes also runs axe-core (WCAG 2.1 A/AA) on that
// screen. Only serious/critical issues count. Issues already recorded in
// a11y-baseline.json are tolerated; a new rule on a screen, or more elements
// failing a rule, fails the scenario's accessibility check. Fixing issues and
// re-recording lowers the baseline.
//   A11Y_UPDATE=1 npm run e2e -- <scenario>   re-record that scenario's baseline
//   E2E_A11Y=0 npm run e2e                    skip the scans
const A11Y_BASELINE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'a11y-baseline.json');
const AXE_SOURCE = createRequire(import.meta.url)('axe-core').source;
const COUNTED_IMPACTS = new Set(['serious', 'critical']);

export const a11yEnabled = process.env.E2E_A11Y !== '0';

/**
 * Serious/critical axe violations on the current screen, as { ruleId: { count, help, sample } }.
 * page.evaluate runs outside the page's CSP, so axe can be injected into the app:// window.
 */
export async function scanA11y(page) {
  const violations = await page.evaluate(async (source) => {
    if (!globalThis.axe) (0, eval)(source);
    // A fade/settle still running blends colors with the page behind and reads as low contrast.
    // Users see the settled screen, so wait for finite animations (spinners never end: skipped).
    const finite = document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity);
    await Promise.race([Promise.all(finite.map((a) => a.finished.catch(() => {}))), new Promise((r) => setTimeout(r, 2000))]);
    // Toasts come and go with timing; scanning them would make counts flaky.
    const res = await globalThis.axe.run({ exclude: [['#toast-stack']] }, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      resultTypes: ['violations'],
    });
    return res.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.map((n) => String(n.target[0])),
    }));
  }, AXE_SOURCE);
  const out = {};
  for (const v of violations) {
    if (!COUNTED_IMPACTS.has(v.impact)) continue;
    out[v.id] = { count: v.targets.length, help: v.help, sample: v.targets.slice(0, 3) };
  }
  return out;
}

function readBaseline() {
  try {
    return JSON.parse(fs.readFileSync(A11Y_BASELINE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * Compare this run's scans with the baseline for `scenario`.
 * @param {string} scenario
 * @param {Record<string, Record<string, { count: number, help: string, sample: string[] }>>} screens
 * @returns {{ ok: boolean, detail: object }}
 */
export function a11yVerdict(scenario, screens) {
  const all = readBaseline();
  if (process.env.A11Y_UPDATE === '1') {
    all[scenario] = Object.fromEntries(
      Object.entries(screens).map(([screen, rules]) => [screen, Object.fromEntries(Object.entries(rules).map(([id, r]) => [id, r.count]))]),
    );
    const sorted = Object.fromEntries(Object.keys(all).sort().map((k) => [k, all[k]]));
    fs.writeFileSync(A11Y_BASELINE_FILE, JSON.stringify(sorted, null, 2) + '\n');
    return { ok: true, detail: { recorded: Object.keys(screens).length } };
  }
  const base = all[scenario] || {};
  const regressions = [];
  for (const [screen, rules] of Object.entries(screens)) {
    for (const [id, r] of Object.entries(rules)) {
      const allowed = base[screen]?.[id] ?? 0;
      if (r.count > allowed) regressions.push({ screen, rule: id, count: r.count, allowed, help: r.help, sample: r.sample });
    }
  }
  return { ok: regressions.length === 0, detail: regressions.length ? regressions : { screens: Object.keys(screens).length } };
}

/**
 * Per-run recorder: scan(page, label) after each screenshot, then verdict()
 * once at the end → { name, ok, detail } for the scenario's report, or null
 * when scans are off or nothing was captured.
 */
export function createA11yRecorder(scenario) {
  const screens = {};
  return {
    screens,
    async scan(page, label) {
      if (!a11yEnabled || label === 'crash') return;
      let screen = label;
      for (let i = 2; screen in screens; i += 1) screen = `${label}#${i}`;
      screens[screen] = await scanA11y(page).catch((err) => ({ 'axe-error': { count: 1, help: String(err).slice(0, 200), sample: [] } }));
    },
    verdict() {
      const n = Object.keys(screens).length;
      if (!a11yEnabled || !n) return null;
      const v = a11yVerdict(scenario, screens);
      return { name: `accessibility: no new serious/critical axe issues on the ${n} screens captured`, ok: v.ok, detail: v.detail };
    },
  };
}

/** Main-process clipboard as {text, html}. Electron 44 dropped readHTML and made reads async. */
export const readClipboard = (app) => app.evaluate(async ({ clipboard }) => {
  let html = '';
  for (const item of await clipboard.read()) {
    if (item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
  }
  return { text: await clipboard.readText(), html };
});

/** Estado actual: add one medication through the one «+ Agregar» panel, which takes the drug and its
 *  category (redesign 8885f6fb replaced the per-category manual row). Each save redraws the grid with the panel closed. */
export async function addEstadoMed(page, cat, text) {
  const panel = page.locator('.estado-actual-panel [data-ea-med-add-panel]');
  if (await panel.isHidden()) await page.locator('.estado-actual-panel [data-ea-med-add-toggle]').click();
  await panel.locator('[data-ea-med-add-text]').fill(text);
  await panel.locator('[data-ea-med-add-cat]').selectOption(cat);
  await panel.locator('[data-ea-med-add-save]').click();
}

// ── Shared by lab-paste-rules and lab-paste-rules-fluids (kept here: some-fixtures.mjs is vendored into HF) ──
const harnessPasteAndSave = pasteAndSave;
export const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

export const barOpen = (pg) => pg.locator('#lab-bar-more[open]').count();
export const closeBar = async (pg) => { if (await barOpen(pg)) await pg.locator('#lab-bar-more > summary').click(); };
export const moreAction = async (pg, fn) => {
  const item = pg.locator(`#lab-bar-more [data-onclick-2="${fn}"]`);
  if (await item.count()) {
    if (!(await barOpen(pg))) await pg.locator('#lab-bar-more > summary').click();
    await item.click();
  } else {
    await closeBar(pg);
    await pg.evaluate((f) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('data-onclick', f);
      document.body.appendChild(b);
      b.click();
      b.remove();
    }, fn);
  }
};

/** Paste/read helpers bound to one launched app. */
export function makeBHelpers({ page, app }) {
  const pasteAndSave = async (text) => { await harnessPasteAndSave(page, text); await closeToasts(page); };
  const P = (n, tag) => ({ exp: `70010${String(n).padStart(2, '0')}-${n % 10}`, name: `DEMO B ${tag}`, room: String(400 + n) });
  const hdr = (p, when, sexo = 'MASCULINO', edad = '58') =>
    `Expediente:\t${p.exp}\tSolicitud:\t26${Math.abs([...(when + p.exp)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0)) % 100000000}\n` +
    `Nombre:\t${p.name}\tFecha Registro:\t${when}\nSexo:\t${sexo}\tUbicación:\tSERVICIO DEMO\nEdad:\t${edad}\tMedico:\tSERVICIO DEMO\n\n`;
  /** One SOME study: name, then rows [label, flag, value, unit, range]. */
  const st = (name, rows) => `${name}\n${TABLE}` + rows.map(([l, f, v, u = '', rg = '']) => `${l}\t\t${f}\t${v}\t${u}\t${rg}\n`).join('');
  const bh = (hb, extra = []) => 'HEMATOLOGIA\n' + st('BIOMETRIA HEMATICA COMPLETA', [['HGB', 'B', hb, 'g/dL', '12.20 - 18.10'], ...extra]);
  const qs = (rows) => 'QUIMICA CLINICA\n' + rows.map(([n, ...rest]) => st(n, [[n, ...rest]])).join('');
  const lcr = ({ ph, leu, glu, prot, gram }) =>
    'QUIMICA CLINICA\nCITOQUIMICO DE LCR\n' + TABLE + (ph != null ? `PH\n${ph}\n` : '') + 'ASPECTO\nCLARO\n' +
    (leu != null ? `RECUENTO CELULAR\n${leu}\nLEUCOCITOS\n` : '') +
    `GLUCOSA\n${glu}\nmg/dL\t40 - 80\nPROTEINAS\n${prot}\nmg/dL\t15 - 45\nCLORURO\n120\nmEq/L\t118 - 132\n` +
    (gram ? `GRAM\n${gram}\n` : '') + 'TINTA CHINA\nNEGATIVO\n\nBACTERIOLOGIA\n';
  const serumAlbS = (v) => 'QUIMICA CLINICA\nALBUMINA\n' + TABLE + `ALBUMINA\nB\n${v}\ng/dL\t3.2 - 5.5\n\n`;
  /** Ascitic citoquímico (portal layout, one cell per line). */
  const asc = (o = {}) => {
    const { dens = '1.015', ph = '7.5', glu = '1.0', prot = '4100', protUnit = 'mg/dL', ldh = '9475', alb = '2.1', tgl = '20',
      amil = null, rec = '9,200', pmn = '96', pmnUnit = '%', gram = 'ABUNDANTES POLIMORFONUCLEARES', cito = null } = o;
    return 'QUIMICA CLINICA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
      `EXAMEN QUIMICO\n*\n:\nDENSIDAD\n*\n${dens}\nPH\n*\n${ph}\nGLUCOSA\n*\n${glu}\nmg/dL\nPROTEINAS\n*\n${prot}\n${protUnit ? protUnit + '\n' : ''}LDH\n*\n${ldh}\nIU/L\n` +
      'CITOQUIMICO DE\n*\nLIQUIDO PERITONEAL\n' +
      (alb ? `ALBUMINA\n${TABLE}ALBUMINA\nB\n${alb}\ng/dL\t3.2 - 5.5\n` : '') +
      (tgl ? `TRIGLICERIDOS\n${TABLE}TRIGLICERIDOS\nB\n${tgl}\nmg/dL\t35 - 150\n` : '') +
      (amil ? `AMILASA\n${TABLE}AMILASA\nA\n${amil}\nU/L\t28 - 100\n` : '') +
      '\nBACTERIOLOGIA\nTIPO DE MUESTRA\n*\nLIQUIDO PERITONEAL\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
      `ASPECTO\n*\nTURBIO\nRECUENTO\nA\n${rec}\nLEUCOCITOS/MM3\t0.00 - 5.00\nPOLIMORFONUCLEARES\n*\n${pmn}\n${pmnUnit ? pmnUnit + '\n' : ''}` +
      `LINFOCITOS\n*\n4\n%\nERITROCITOS\n*\nESCASOS\n/mm3\nGRAM\n*\n${gram}\nCOMENTARIO\n*\nLIQUIDO PERITONEAL\n` +
      (cito ? `\nCITOLOGIA DE LIQUIDO PERITONEAL\n${TABLE}RESULTADO\n*\n${cito}\n` : '');
  };
  /** Pleural citoquímico (A's layout), knobs for pH / glucose / count / protein. */
  const pleu = ({ ph = '8.0', glu = '78.0', rec = '3,000', prot = '6000', ldh = '549', serumLdh = '549', serumProt = null } = {}) =>
    'QUIMICA CLINICA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
    `EXAMEN QUIMICO\t\n*\n:\nDENSIDAD\t\n*\n1.010\nPH\t\n*\n${ph}\nGLUCOSA\t\n*\n${glu}\nmg/dL\t\nPROTEINAS\t\n*\n${prot}\nmg/dL\t\nLDH\t\n*\n${ldh}\nIU/L\t\n` +
    'CITOQUIMICO DE\t\n*\nLÍQUIDO PLEURAL\nALBUMINA\n' + TABLE + 'ALBUMINA\t\n*\n3.4\ng/dL\t3.2 - 5.5\n' +
    'LDH DESHIDROGENASA LACTICA\n' + TABLE + `LDH DESHIDROGENASA LACTICA\t\nA\n${serumLdh}\nUI/L\t91 - 180\n` +
    (serumProt ? 'PROTEINAS TOTALES\n' + TABLE + `PROTEINAS TOTALES\t\n*\n${serumProt}\ng/dL\t6.1 - 7.9\n` : '') +
    'BACTERIOLOGIA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
    `ASPECTO\t\n*\nXANTOCROMICO SANGUINOLENTO\nRECUENTO\t\nA\n${rec}\nLEUCOCITOS/MM3\t0.00 - 5.00\n` +
    'POLIMORFONUCLEARES\t\n*\n---\n%\t\nLINFOCITOS\t\n*\n100\n%\t\nERITROCITOS\t\n*\n5,000\n/mm3\t\n' +
    'GRAM\t\n*\nABUNDANTES LEUCOCITOS\nCOMENTARIO\t\n*\nLIQUIDO PLEURAL\n';
  const gasS = ({ ph = '7.39', pco2 = '35', po2 = '60', lac = '0.7', hco3 = '21.2', ranges = true, kind = 'VENOSA', extra = '' }) =>
    `GASOMETRIAS\nGASOMETRIA ${kind} PARCIAL\n` + TABLE +
    `PH\t*\t${ph}\t\t${ranges ? '7.32 - 7.43' : ''}\npCO2\t*\t${pco2}\tmmHg\t${ranges ? '40 - 45' : ''}\npO2\t*\t${po2}\tmmHg\tN/A\n` +
    `Lactato\t*\t${lac}\tmmol/L\t${ranges ? '0.9 - 1.9' : ''}\nHCO3\t*\t${hco3}\tmmol/L\t${ranges ? '24.0 - 30.0' : ''}\n` + extra;
  const esc = (na, cl) => qs([['SODIO', '*', na, 'mmol/L', '135.0 - 145.0'], ...(cl != null ? [['CLORO', '*', cl, 'mmol/L', '101.0 - 110.0']] : [])]);
  const trop = (v) => 'BANCO DE SANGRE\n\n\nHsTnl o Troponina I (Alta\n\nEstudio\tResultado\tUnidades\tValor de Referencia\n\n' +
    `HsTnl o Troponina I (Alta Sensibilidad)\n\n${v}\nINDETERMINADO\n\nng/L\nPositivo >= 0.00S/CO\nNegativo <= 0.00S/CO\n`;
  const cult = 'BACTERIOLOGIA\nUROCULTIVO\n' + TABLE + 'MICROORGANISMO\n*\nEscherichia coli\nCUENTA\n*\n100,000 UFC/mL\n';

  const dateSel = page.locator('#lab-history-date-select');
  async function open(p, reg = {}) {
    await closeToasts(page);
    if (await page.locator('#lab-input').isVisible()) { await page.keyboard.press('Escape'); await page.waitForTimeout(200); }
    await page.locator(`.p-name[title*="${p.exp}"]`).locator('visible=true').first().click();
    const servicio = page.locator('#m-servicio');
    await servicio.waitFor({ state: 'visible', timeout: 1500 }).catch(() => {});
    if (await servicio.isVisible()) {
      await servicio.fill('MEDICINA INTERNA');
      await page.locator('#m-cuarto').fill(p.room);
      await page.locator('#m-cama').fill('01');
      if (reg.edad) await page.locator('#m-edad-num').fill(reg.edad);
      if (reg.unit) await page.locator('#m-edad-unit').selectOption(reg.unit);
      if (reg.sexo) await page.locator('#m-sexo-ro').selectOption(reg.sexo).catch(() => {});
      await page.locator('#modal-save-btn').click();
      await servicio.waitFor({ state: 'hidden' });
    }
    if (!(await dateSel.isVisible())) await goArea(page, 'lab');
    await dateSel.waitFor({ state: 'visible' });
  }
  const days = () => page.locator('#lab-history-date-select option').allTextContents();
  const outText = () => page.locator('#lab-output-box').innerText();
  const altered = () => page.locator('#lab-output-box .lab-value-altered').allInnerTexts();
  /** Lab sets of one day ({hora, text}) and the raw rows. */
  async function day(p, date) {
    await open(p);
    if (!(await days()).includes(date)) return { sets: [], rows: [], all: '' };
    await dateSel.selectOption(`day:${date}`);
    await page.waitForTimeout(350);
    const lines = (await outText()).split('\n').map(flat).filter(Boolean);
    const sets = [];
    for (const line of lines) {
      if (/^\d{1,2}:\d{2}$/.test(line)) sets.push({ hora: line, text: '' });
      else if (sets.length) sets[sets.length - 1].text += ' ' + line;
      else sets.push({ hora: '', text: line });
    }
    sets.forEach((s) => { s.text = flat(s.text); });
    // One row per "LABEL<tab>values" line (a single-set day shows no HH:MM header).
    const rows = await page.locator('#lab-output-box .lab-row-label').evaluateAll((els) =>
      els.map((e) => (e.textContent + ' ' + (e.nextElementSibling ? e.nextElementSibling.textContent : '')).replace(/\s+/g, ' ').trim()));
    // Once Tendencias has loaded, the fluid interpretation renders as a status box, not a label row: read both.
    const interpBoxes = await page.locator('#lab-output-box .lab-out-citoquim-interp').allInnerTexts();
    interpBoxes.forEach((t) => { const s = flat(t); if (s && !rows.some((r) => r.includes(s))) rows.push(/^INTERPRETACI/i.test(s) ? s : 'INTERPRETACIÓN ' + s); });
    return { sets, rows, all: sets.map((s) => s.text).join(' | ') };
  }
  /** Stored sets of one day as the "…" → Consolidar list shows them (storage, not the day view's time clusters). */
  async function stored(p, ddmm) {
    await open(p);
    await moreAction(page, 'consolidateLabHistoryByDayAndTipo');
    await page.locator('.lab-consolidate-set-row').first().waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
    const labels = (await page.locator('.lab-consolidate-set-row').allInnerTexts()).map(flat).filter((t) => t.includes(ddmm));
    await page.locator('#lab-consolidate-cancel').click().catch(() => {});
    await closeToasts(page);
    return labels;
  }
  const row = (d, re) => d.rows.find((l) => re.test(l)) || '';
  const clip = () => app.evaluate(({ clipboard }) => clipboard.readText());
  const toastSeen = (re) => page.locator('.toast', { hasText: re }).first().waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
  return {
    pasteAndSave, P, hdr, st, bh, qs, lcr, serumAlbS, asc, pleu, gasS, esc, trop, cult, dateSel, open, days, outText, altered, day, stored, row, clip, toastSeen,
  };
}

/**
 * Wednesday 10:00 of the current week (kept inside this month): a day with every IC team present.
 * `future`: never before `now`, and the month may change. A team or patient made in the run is effective from
 * `now`, so a clock pinned before that hides it (patients-clinical-filter.mjs, `effective_at <= nowMs`).
 */
export function midweek(now = new Date(), { future = false } = {}) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (3 - now.getDay()), 10);
  if (future) { if (d < now) d.setDate(d.getDate() + 7); return d; }
  if (d.getMonth() !== now.getMonth()) d.setDate(d.getDate() + (d < now ? 7 : -7));
  return d;
}

/**
 * Move the app's «today» to `to` (null = real clock), in both processes: the main one builds the
 * clinical scope context the IC board reads (reload so the app asks again), the renderer dates the
 * demo patients. The clocks still run. Restoring does not reload.
 */
export async function pinClock({ app, page }, to) {
  const at = to ? to.getTime() : null;
  // Runs inside each process, so it must stay self-contained.
  const shift = (v) => {
    const g = globalThis;
    g.__RealDate ||= g.Date;
    const R = g.__RealDate;
    if (v === null) { g.Date = R; return; }
    const off = v - R.now();
    g.Date = class extends R {
      constructor(...a) { if (a.length) super(...a); else super(R.now() + off); }
      static now() { return R.now() + off; }
      static [Symbol.hasInstance](x) { return x instanceof R; }
    };
  };
  await app.evaluate((_, [src, v]) => (0, eval)(`(${src})`)(v), [String(shift), at]);
  if (to) {
    await page.reload();
    await waitForBoot(page);
  }
  await page.evaluate(shift, at);
}

/** R+ desktop asks «¿Por qué sale?» before a patient is deleted: pick a reason and confirm. */
export async function confirmPatientDelete(page, why = 'Alta') {
  await page.locator(`[data-why="${why}"]`).click({ timeout: 5000 });
  await page.locator('[data-salida-ok]').click();
}
