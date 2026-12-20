/* global document, window, getComputedStyle, requestAnimationFrame, DOMMatrix, KeyboardEvent */
/**
 * An animation asked to turn round halfway goes on from where it is: no jump, no restart, no dead click.
 * Opens and closes real app windows mid-flight and reads opacity and scale on every frame.
 * Also: focus after a window closed early, reduced motion on the phone page, contrast of strong buttons.
 *
 *   npm run build:ui && node scripts/e2e/motion-interrupt.e2e.mjs
 *   SHOTS=<dir> also saves a picture of each turn at 1/10 speed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { createRun, onboardLocalOnly, closeToasts, quietHints, repoRoot, goArea, openPatient, pasteAndSave } from './harness.mjs';
import { gas } from './some-fixtures.mjs';
import { styleChecks } from './motion-styles.mjs';

const WINDOWS = ['profile-modal', 'modal', 'soap-modal-backdrop', 'settings-dropdown-backdrop', 'connection-dropdown-backdrop', 'learn-hub-backdrop'];
const JUMP = 0.25; // largest change of opacity between two frames when a 120 to 500 ms move turns round
const r = createRun('motion-interrupt');

await r.finish('Interrupted motion', async () => {
  const { page } = await r.launch();
  await quietHints(page);
  await onboardLocalOnly(page);
  await closeToasts(page);
  const overlay = await build({
    entryPoints: [process.env.OVERLAY_SRC || path.join(repoRoot, 'packages/core/public/js/ui-overlay.mjs')],
    bundle: true, write: false, format: 'iife', globalName: '__overlay',
  });
  await page.evaluate((code) => { (0, eval)(code + ';window.__overlay = __overlay;'); }, overlay.outputFiles[0].text);
  await page.evaluate(() => {
    const pose = (el) => { const c = getComputedStyle(el); return { o: Number(c.opacity), s: new DOMMatrix(c.transform).a, shown: el.getBoundingClientRect().width > 0, t: performance.now() }; };
    /** steps: [[ms, fn]]; returns the frames after the last step, and the pose just before it. */
    window.__turn = async (el, steps, total) => {
      const t0 = performance.now(); const after = []; let before = null; let i = 0;
      while (performance.now() - t0 < total) {
        const t = performance.now() - t0;
        while (i < steps.length && (typeof steps[i][0] === 'function' ? steps[i][0](pose(el), t) : t >= steps[i][0])) { if (i === steps.length - 1) before = pose(el); steps[i][1](); i++; }
        if (i === steps.length) after.push(pose(el));
        await new Promise((f) => requestAnimationFrame(f));
      }
      return { before, after };
    };
  });
  // Change of opacity per 16.7 ms frame. A slow runner draws one frame 100 ms or more after the last, and a
  // healthy move then shows a big step between the two samples (CPU 16x slower: 0.25 raw, 0.09 per frame).
  // A real jump is a big step in one frame, so the step is divided by the frames the gap holds.
  const jump = ({ before, after }, frames = 4) => {
    let worst = 0; let prev = before;
    for (const p of after.slice(0, frames)) { worst = Math.max(worst, Math.abs(p.o - prev.o) / Math.max(1, (p.t - prev.t) / 16.7)); prev = p; }
    return Number(worst.toFixed(3));
  };

  for (const id of WINDOWS) {
    const res = await page.evaluate(async (wid) => {
      const bd = document.getElementById(wid);
      if (!bd) return null;
      const panel = bd.querySelector('.modal, .profile-modal, .soap-modal, .settings-dropdown-modal, .connection-dropdown-modal, .learn-hub-sheet');
      const { closeModalAnimated } = await import('/js/ui-motion.mjs');
      const open = () => bd.classList.add('open');
      const close = () => closeModalAnimated(bd);
      const rest = (ms) => new Promise((f) => setTimeout(f, ms));
      // Halfway means halfway: from 120 ms on, the close fires once the panel is 0.3 open, not at a clock time.
      // A slow runner draws its frame at 160 ms or later, where the panel is 0.8 open, and a plain close from
      // there steps 0.32 per frame by design (the firm close curve). Such a run did not test «halfway»: do it again.
      // A window whose panel does not fade (it slides) is always valid.
      let closeMidOpen; let startO = null; let validTurn = false;
      for (let attempt = 0; attempt < 4 && !validTurn; attempt++) {
        startO = null;
        closeMidOpen = await window.__turn(panel, [[0, open], [(p, t) => { if (startO === null) startO = p.o; return t >= 120 && p.o >= 0.3; }, close]], 700);
        validTurn = closeMidOpen.before.o <= 0.65 || startO >= 0.95;
        if (!validTurn) { close(); await rest(500); }
      }
      closeMidOpen.valid = validTurn;
      open(); await rest(650);
      const reopenMidClose = await window.__turn(panel, [[0, close], [70, open]], 750);
      close(); await rest(320);
      return { closeMidOpen, reopenMidClose, shownAfterClose: getComputedStyle(bd).display !== 'none' };
    }, id);
    if (!res) { r.check(`${id}: is on the page`, false); continue; }
    r.check(`${id}: closing halfway through opening does not jump`, res.closeMidOpen.valid && jump(res.closeMidOpen) < JUMP, { jump: jump(res.closeMidOpen), openAtTurn: res.closeMidOpen.before.o });
    r.check(`${id}: opening again halfway through closing does not jump`, jump(res.reopenMidClose, 20) < JUMP
      && Math.min(...res.reopenMidClose.after.map((p) => p.o)) > res.reopenMidClose.before.o - 0.3, {
      before: res.reopenMidClose.before.o, lowest: Math.min(...res.reopenMidClose.after.map((p) => p.o)) });
    r.check(`${id}: ends open at full size, then hides`, res.reopenMidClose.after.at(-1).o === 1 && res.reopenMidClose.after.at(-1).s === 1 && !res.shownAfterClose, res.reopenMidClose.after.at(-1));
  }

  const dialog = await page.evaluate(async () => {
    const scrim = document.createElement('div'); const panel = document.createElement('div');
    panel.style.cssText = 'width:300px;height:200px;background:#fff'; panel.innerHTML = '<button>x</button>';
    scrim.style.cssText = 'position:fixed;inset:0'; scrim.appendChild(panel); document.body.appendChild(scrim);
    const warm = window.__overlay.openDialog({ panel, scrim }); // first use loads `motion`
    await new Promise((f) => setTimeout(f, 900)); warm.close(); await new Promise((f) => setTimeout(f, 900));
    let d; let hit = null;
    const run = await window.__turn(panel, [[0, () => { d = window.__overlay.openDialog({ panel, scrim }); }], [90, () => { d.close(); hit = getComputedStyle(scrim).pointerEvents; }]], 700);
    const hidden = scrim.hidden; scrim.remove();
    return { run, hit, hidden };
  });
  r.check('dialog: closing halfway through opening does not jump', jump(dialog.run) < JUMP, { jump: jump(dialog.run), before: dialog.run.before });
  r.check('dialog: the page takes clicks while it closes, and it ends hidden', dialog.hit === 'none' && dialog.hidden, dialog.hit);

  const toast = await page.evaluate(() => window.showToast('Aviso de prueba', 'info', { durationMs: 20000 }));
  void toast;
  await page.waitForTimeout(400);
  const box = await page.locator('.toast').first().boundingBox();
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  const lag = [];
  for (const dx of [10, 25, 40]) {
    await page.mouse.move(box.x + 30 + dx, box.y + box.height / 2);
    lag.push(dx - Math.round((await page.locator('.toast').first().boundingBox()).x - box.x));
  }
  await page.mouse.up();
  r.check('toast: stays under the pointer while it is dragged', lag.every((d) => Math.abs(d) <= 1), lag);

  await page.locator('#patient-search').focus();
  const focusAfter = await page.evaluate(async () => {
    window.openAddModal();
    await new Promise((f) => setTimeout(f, 60));
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await new Promise((f) => setTimeout(f, 600));
    return document.activeElement.id;
  });
  r.check('new patient window: closed while it opens, it gives the focus back', focusAfter === 'patient-search', focusAfter);

  // A day with 4 gasometries (header + row each). Opening the day plays the stagger; the same day drawn
  // again (a sync, «Actualizar labs») must not hide its rows and play it again.
  const LABS = { exp: '7000955-5', name: 'DEMO GASES CUATRO' };
  for (const [i, t] of ['1:05AM', '9:35AM', '12:35PM', '3:35PM'].entries()) await pasteAndSave(page, gas(LABS, `Apr 11 2026 ${t}`, (7.1 + i / 50).toFixed(2)));
  await openPatient(page, LABS);
  await goArea(page, 'lab');
  await page.waitForTimeout(800);
  const labRows = await page.evaluate(async () => {
    const box = document.getElementById('lab-output-box');
    const sel = document.getElementById('lab-history-date-select');
    const faint = [];
    for (let i = 0; i < 5; i += 1) {
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((ok) => setTimeout(ok, 75));
      faint.push([...box.children].filter((e) => +getComputedStyle(e).opacity < 1).length);
      await new Promise((ok) => setTimeout(ok, 75));
    }
    return { rows: box.children.length, faint };
  });
  r.check('labs of a day: the same day drawn again keeps its rows in view', labRows.rows >= 9 && labRows.faint.every((n) => n === 0), labRows);

  await page.evaluate(() => window.openCommandPalette());
  await page.keyboard.type('inicio de turno'); await page.waitForTimeout(400); await page.keyboard.press('Enter');
  await page.locator('.wb-it-scrim.wb-scrim--open').waitFor(); await page.waitForTimeout(300); await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  const reach = await page.evaluate(() => { const b = document.querySelector('.wb-it-scrim button'); b.focus(); return document.activeElement === b; });
  r.check('shift start window: once closed, Tab cannot reach its buttons', reach === false, reach);

  const picker = await page.evaluate(() => {
    window.openLabPatientPicker(); const box = document.querySelector('#lab-picker-overlay > div');
    for (let i = 0; i < 40; i += 1) box.prepend(box.lastElementChild.cloneNode(true));
    const seen = (el) => { el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; };
    const out = [seen(box.firstElementChild), seen(box.lastElementChild)]; box.parentElement.remove(); return out;
  });
  r.check('patient picker: with 40 patients the first and the last one can be reached', picker.every(Boolean), picker);

  // Narrow window: the stacked fields of Nota and Indicaciones keep their height, and no header button is cut off.
  const narrow = await page.evaluate(() => {
    const host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0 auto auto 0;width:620px;height:500px;z-index:99999;display:flex;flex-direction:column';
    const block = (tall) => `<section class="fit-block"><h4>T</h4>${tall ? '<textarea></textarea>' : '<div class="fit-list"><input><input></div>'}</section>`;
    host.className = 'exp-segment-body exp-segment-body--clinico';
    host.innerHTML = `<div class="exp-segment-panel active"><div class="rpc-form-stack"><div class="fit-screen"><div class="fit-grid nota-fit-grid">${[1, 1, 1, 0, 0, 1].map(block).join('')}</div><details class="fit-sign" open><summary>Firma</summary></details></div></div></div>`;
    document.body.appendChild(host);
    const rows = [...host.querySelectorAll('h4, textarea, .fit-list, .fit-sign')].map((el) => el.getBoundingClientRect());
    const overlaps = rows.filter((b, i) => i && b.top < rows[i - 1].bottom - 1).length;
    const card = document.querySelector('.med-active-card').cloneNode(true); host.innerHTML = ''; host.className = ''; host.appendChild(card);
    card.querySelectorAll('[hidden]').forEach((el) => { el.hidden = false; }); card.querySelector('#med-diet-chip').textContent = 'DIETA BLANDA PICADA HIPOSODICA BAJA EN POTASIO';
    card.querySelector('#med-fecha-actualizacion').textContent = '15/12/2026';
    const edge = card.getBoundingClientRect().right; const cut = [...card.querySelectorAll('.med-active-header-actions button')].filter((b) => b.getBoundingClientRect().right > edge).length;
    host.innerHTML = '<div class="estado-actual-panel" style="width:584px"><div class="ea-top-grid"><div class="ea-sys-grid"></div><div class="ea-sys-grid"><div class="ea-sys-card"><h4 class="ea-sys-title">Neurológico</h4><div class="ea-sys-fields"><span class="ea-pills"><button class="ea-pill">Somnoliento</button></span></div></div></div></div></div>';
    const out = host.querySelector('.ea-pill').getBoundingClientRect().right > host.querySelectorAll('.ea-sys-grid')[1].getBoundingClientRect().right;
    host.innerHTML = `<div class="patient-dash"><div class="idrow"><div><div class="id-name-row"><h1><button class="dash-name">${'NOMBRELARGO APELLIDO '.repeat(40)}</button></h1></div></div></div></div>`;
    const name = host.querySelector('h1'); const lines = Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name.firstChild).lineHeight));
    host.remove(); return { overlaps, cut, out, lines };
  });
  r.check('narrow window: the fields of Nota do not lie on each other, and no Manejo button is cut off', narrow.overlaps === 0 && narrow.cut === 0, narrow);
  r.check('narrow window: the pills of Estado actual stay in their card, and a very long name takes 3 lines at most', !narrow.out && narrow.lines <= 3, narrow);

  // Dark theme: the strong colours are light there, so white text on them is too faint.
  const faint = await page.evaluate(() => {
    const lum = (c) => c.slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const rgb = (c) => { g.clearRect(0, 0, 1, 1); g.fillStyle = c; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data]; };
    const box = document.createElement('div'); box.id = 'lab-output-box';
    box.innerHTML = '<b class="wb-btn wb-btn-danger">x</b><p class="lab-line-remove-confirm"><button class="lab-line-remove-ok">x</button></p><b class="ic-timer__btn ic-timer__btn--go">x</b><p class="ic-line is-focused"><b class="ic-timer__btn">x</b></p><b class="estado-pill">x</b><b class="toast error">x</b><b class="toast success">x</b>';
    document.body.appendChild(box); const root = document.documentElement; const was = root.className; const out = [];
    for (const theme of ['', 'dark', 'high-contrast dark']) {
      root.className = theme;
      for (const el of box.querySelectorAll('[class*=btn],.lab-line-remove-ok,.estado-pill,.toast')) {
        if (el.matches('.toast') && !/high/.test(theme)) continue;
        el.style.transition = 'none'; const c = getComputedStyle(el); const [a, b] = [lum(rgb(c.color)), lum(rgb(c.backgroundColor))];
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (ratio < 4.5) out.push(`${theme || 'light'} ${el.className} ${ratio.toFixed(2)}`);
      }
    }
    root.className = was; box.remove(); return out;
  });
  r.check('strong buttons, the alert pill and the high contrast notices read at 4.5:1 in every theme', faint.length === 0, faint);

  // The phone page has its own CSS file, outside the app bundle and its catch-all rule.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const phone = await page.evaluate(async () => {
    const f = document.createElement('iframe');
    f.srcdoc = '<link rel="stylesheet" href="/equipos/equipos.css"><div class="equipos-toast">x</div><details class="equipos-queue"><summary>x</summary></details>';
    const ready = new Promise((ok) => { f.onload = ok; });
    document.body.appendChild(f); await ready;
    const css = (sel, pseudo) => f.contentWindow.getComputedStyle(f.contentDocument.querySelector(sel), pseudo).transitionDuration;
    const out = { positioned: f.contentWindow.getComputedStyle(f.contentDocument.querySelector('.equipos-toast')).position, toast: css('.equipos-toast'), arrow: css('.equipos-queue summary', '::after') };
    f.remove(); return out;
  });
  await page.emulateMedia({ reducedMotion: null });
  r.check('phone page: with reduced motion the toast and the arrow do not slide', phone.positioned === 'fixed' && phone.toast === '0s' && phone.arrow === '0s', phone);

  if (process.env.SHOTS) {
    const dir = process.env.SHOTS; fs.mkdirSync(dir, { recursive: true });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
    for (const id of ['profile-modal', 'settings-dropdown-backdrop', 'learn-hub-backdrop']) {
      const act = (what) => page.evaluate(async ([wid, w]) => {
        const bd = document.getElementById(wid); const m = await import('/js/ui-motion.mjs');
        if (w === 'open') bd.classList.add('open'); else m.closeModalAnimated(bd);
      }, [id, what]);
      const shot = (n) => page.screenshot({ path: path.join(dir, `${id}-${n}.png`) });
      await act('open'); await page.waitForTimeout(1300); await shot('1-opening');
      await act('close'); await page.waitForTimeout(60); await shot('2-just-after-close');
      await act('open'); await page.waitForTimeout(5500); await act('close'); await page.waitForTimeout(400);
      await page.waitForTimeout(300); await act('close');
    }
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
  }

  await styleChecks(page, r);

  // A set-up user starts the app again: the page must not turn into "Preparando R+" and back.
  await page.addInitScript(() => {
    window.__setup = 0;
    const look = () => { if (document.documentElement?.classList.contains('clinical-onboarding-active')) window.__setup += 1; requestAnimationFrame(look); };
    look();
  });
  await page.reload(); await page.locator('.topbar-area-btn').waitFor(); await page.waitForTimeout(3500);
  const setup = await page.evaluate(() => ({ frames: window.__setup, list: document.getElementById('patient-sidebar').getBoundingClientRect().width > 0 }));
  r.check('start: with the profile already set, the setup page never covers the patient list', setup.frames === 0 && setup.list, setup);
});
