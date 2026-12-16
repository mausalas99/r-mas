#!/usr/bin/env node
/* global document, Chart, window, getComputedStyle */
/**
 * Measure layout shifts (CLS) per action in the real Electron app. Synthetic DEMO patient only.
 * Prints, for each action: count of `layout-shift` entries, their summed value, and the source selectors.
 * A shift tied to a click or key (hadRecentInput) is one layout change at the input and is fine; a cluster
 * of shifts from one animation is the bug this script catches.
 *
 *   npm run e2e:layout-shift
 */
import { createRun, onboardLocalOnly, closeToasts, pasteAndSave, openPatient, quietHints, goArea } from './harness.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { repoRoot } from './harness.mjs';
import { TABLE, header, fullLabs } from './some-fixtures.mjs';

const P = { exp: '7000009-9', name: 'DEMO CLS', room: '309' };
const P2 = { exp: '7000008-8', name: 'DEMO DOS', room: '308' };
const cbc = (p, when, wbc, hgb) =>
  header(p, when) + 'HEMATOLOGIA\nBIOMETRIA HEMATICA COMPLETA\n' + TABLE +
  `HGB\t\t*\t${hgb.toFixed(2)}\tg/dL\t12.20 - 18.10\n` +
  `WBC\t\t*\t${wbc.toFixed(2)}\tK/uL\t4.00 - 11.00\n` +
  'PLT\t\t*\t250\tK/uL\t142.00 - 424.00\n';

const r = createRun('layout-shift');
const rows = [];
const all = [];

await r.finish('Layout shift per action', async () => {
  const { app, page } = await r.launch();
  await quietHints(page);
  await onboardLocalOnly(page);
  await goArea(page, 'lab');
  await pasteAndSave(page, fullLabs(P, 'Dec 30 2025 8:00AM'));
  await openPatient(page, P);
  await goArea(page, 'lab');
  await pasteAndSave(page, [
    cbc(P, 'Jan 2 2026 8:00AM', 9.5, 13.8), cbc(P, 'Jan 3 2026 8:00AM', 10.5, 9.9),
    cbc(P, 'Jan 4 2026 8:00AM', 8.8, 10.2), cbc(P, 'Jan 5 2026 8:00AM', 12.5, 9.7),
  ].join('\n\n'));
  await goArea(page, 'lab');
  await pasteAndSave(page, fullLabs(P2, 'Dec 30 2025 8:00AM'));
  await openPatient(page, P);
  await closeToasts(page);

  await page.evaluate(() => {
    window.__ls = [];
    const name = (n) => (n ? (n.tagName || '').toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/)[0] : '') : '?');
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__ls.push({ t: e.startTime, v: e.value, input: e.hadRecentInput, src: (e.sources || []).map((s) => name(s.node)) });
    }).observe({ type: 'layout-shift', buffered: false });
  });
  async function measure(label, fn) {
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.__ls = []; });
    await fn();
    await page.waitForTimeout(900);
    const ls = await page.evaluate(() => window.__ls);
    const sum = ls.reduce((a, e) => a + (e.input ? 0 : e.v), 0);
    const srcs = [...new Set(ls.flatMap((e) => e.src))].slice(0, 6).join(' ');
    all.push(...ls.filter((e) => !e.input).map((e) => ({ t: e.t + (all.length ? 0 : 0), v: e.v, tag: label.split(':')[0] })));
    rows.push({ label, n: ls.length, noInput: ls.filter((e) => !e.input).length, sum: +sum.toFixed(4), srcs });
  }
  async function shots() {
    const dir = path.join(repoRoot, '.tmp', 'animation-build');
    fs.mkdirSync(dir, { recursive: true });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Animation.enable');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
    const shot = (n) => page.screenshot({ path: path.join(dir, `mid-${n}.png`) });
    await win(1500, 900);
    await page.waitForTimeout(800);
    const rect = () => page.evaluate(() => { const r = document.querySelector('div.main-col').getBoundingClientRect(); return { left: r.left, width: r.width }; });
    await page.mouse.move(700, 400);
    await page.locator('#btn-sidebar-auto-hide').click();
    await page.waitForTimeout(3500);
    const before = await rect();
    await page.mouse.move(8, 400);
    await page.waitForTimeout(800);
    const mid = await rect();
    await shot('sidebar-reveal');
    await page.waitForTimeout(3000);
    const open = await rect();
    console.log('main-col before', JSON.stringify(before), 'mid-reveal', JSON.stringify(mid), 'open', JSON.stringify(open));
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
    await card('BH|Leu').click({ position: { x: 300, y: 24 } }).catch(() => {});
    await page.waitForTimeout(1200);
    await page.mouse.move(700, 400);
    await page.waitForTimeout(800);
    await page.mouse.move(8, 400);
    await page.waitForTimeout(900);
    await shot('sidebar-open-over-detail');
    await page.locator('#tend-pane .tend-pane-close:visible').first().click();
    await page.waitForTimeout(1200);
    await page.mouse.move(700, 400);
    await page.waitForTimeout(800);
    await page.mouse.move(8, 400);
    await page.waitForTimeout(500);
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 0.1 });
    await page.waitForTimeout(2500);
    await page.locator('#btn-sidebar-auto-hide').click();
    await page.mouse.move(700, 400);
    await page.waitForTimeout(3000);
    await card('BH|Leu').click({ position: { x: 20, y: 24 } });
    await page.waitForTimeout(1500);
    await shot('pane-open');
    await page.waitForTimeout(4000);
    await page.locator('#tend-pane .tend-pane-close:visible').first().click();
    await page.waitForTimeout(4500);
    await page.locator('.tend-section-toggle').first().click();
    await page.waitForTimeout(800);
    await shot('section-close');
    await page.waitForTimeout(2000);
    await page.locator('.tend-section-toggle').first().click();
    await page.waitForTimeout(800);
    await shot('section-open');
    await page.waitForTimeout(2500);
    await card('BH|Leu').click({ position: { x: 20, y: 24 } });
    await page.waitForTimeout(5000);
    const pts = await page.evaluate(() => {
      const c = Chart.getChart(document.getElementById('tend-detail-canvas'));
      const b = c.canvas.getBoundingClientRect();
      return c.getDatasetMeta(0).data.map((p) => ({ x: b.left + p.x, y: b.top + p.y }));
    });
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.waitForTimeout(500);
    await page.mouse.move(pts[1].x, pts[1].y);
    await page.waitForTimeout(1500);
    await shot('number-roll');
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
  }
  async function overlayChecks() {
    const dir = path.join(repoRoot, '.tmp', 'animation-build');
    fs.mkdirSync(dir, { recursive: true });
    await win(1500, 900);
    await page.waitForTimeout(600);
    await goArea(page, 'lab');
    await page.locator('#lab-inner-tend-btn').click();
    await page.locator('.tend-row').first().waitFor({ state: 'visible' });
    const rectOf = () => page.evaluate(() => { const r = document.querySelector('div.main-col').getBoundingClientRect(); const a = document.getElementById('patient-sidebar').getBoundingClientRect(); return { mainLeft: r.left, mainWidth: r.width, asideLeft: a.left, asideWidth: a.width }; });
    console.log('PINNED (auto-hide off)', JSON.stringify(await rectOf()));
    await card('BH|Leu').click({ position: { x: 20, y: 24 } });
    await page.waitForTimeout(900);
    await page.locator('#btn-sidebar-auto-hide').click();
    await page.mouse.move(700, 400);
    await page.waitForTimeout(900);
    console.log('HIDDEN', JSON.stringify(await rectOf()));
    await page.mouse.move(8, 400);
    await page.waitForTimeout(900);
    console.log('OVERLAY OPEN', JSON.stringify(await rectOf()));
    const edge = () => page.evaluate(() => { const c = getComputedStyle(document.getElementById('patient-sidebar')); return { boxShadow: c.boxShadow, borderRight: c.borderRightWidth + ' ' + c.borderRightStyle + ' ' + c.borderRightColor, zIndex: c.zIndex, position: c.position }; });
    console.log('EDGE light', JSON.stringify(await edge()));
    await page.screenshot({ path: path.join(dir, 'overlay-open-light.png') });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.waitForTimeout(500);
    console.log('EDGE dark', JSON.stringify(await edge()));
    await page.screenshot({ path: path.join(dir, 'overlay-open-dark.png') });
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await page.waitForTimeout(300);
    // Patient cards have no right-click menu. The menus in the sidebar are the header popovers (filters).
    const cards = page.locator('#patient-sidebar .patient-card');
    console.log('cards in sidebar', await cards.count());
    await page.locator('#btn-patient-filters').click();
    await page.waitForTimeout(600);
    const menu = await page.evaluate(() => {
      const btn = document.getElementById('btn-patient-filters');
      const cand = [...document.querySelectorAll('body *')].filter((e) => {
        if (e === btn || e.contains(btn) || btn.contains(e)) return false;
        const st = getComputedStyle(e), r = e.getBoundingClientRect();
        return r.width > 80 && r.height > 40 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.5 &&
          /popover|menu|filters-pop|dropdown/i.test(String(e.className) + ' ' + (e.getAttribute('role') || '') + ' ' + e.id);
      });
      const m = cand[0];
      if (!m) return { found: false, tried: document.querySelectorAll('[class*="filters"]').length };
      const r = m.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + 14);
      return { found: true, cls: String(m.className).slice(0, 60), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], inWindow: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, onTop: !!top && (m === top || m.contains(top)), revealStill: document.documentElement.classList.contains('sidebar-reveal') };
    });
    console.log('FILTERS POPOVER', JSON.stringify(menu));
    await page.screenshot({ path: path.join(dir, 'overlay-filters-popover.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.mouse.move(8, 400);
    await page.waitForTimeout(600);
    // drag: first card below the second
    const names = () => page.evaluate(() => [...document.querySelectorAll('#patient-sidebar .patient-card')].map((c) => c.textContent.trim().slice(0, 12)));
    const before = await names();
    const b1 = await cards.nth(0).boundingBox();
    const b2 = await cards.nth(1).boundingBox();
    await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2);
    await page.mouse.down();
    let mid = null;
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2 + ((b2.y + b2.height - b1.y) * i) / 12);
      await page.waitForTimeout(60);
      if (i === 6) mid = await page.evaluate(() => ({ ghost: !!document.querySelector('.patient-drag-hovercard'), reveal: document.documentElement.classList.contains('sidebar-reveal') }));
    }
    await page.mouse.up();
    await page.waitForTimeout(700);
    const after = await names();
    console.log('DRAG', JSON.stringify({ before, after, mid, revealAfter: await page.evaluate(() => document.documentElement.classList.contains('sidebar-reveal')) }));
    r.check('overlay drag reorders', before.join() !== after.join(), { before, after });
    r.check('overlay filters popover opens on top, inside window', !!(menu && menu.found && menu.onTop && menu.inWindow), menu);
  }
  const win = async (w, h) => app.evaluate(({ BrowserWindow }, [ww, hh]) => BrowserWindow.getAllWindows()[0].setSize(ww, hh), [w, h]);
  const card = (key) => page.locator(`.tend-row[data-series-key="${key}"]`).locator('visible=true').first();

  if (process.env.OVERLAY) { await overlayChecks(); return; }
  for (const [tag, w, h] of [['wide', 1500, 900], ['narrow', 900, 800]]) {
    await win(w, h);
    await page.waitForTimeout(600);
    const T = (s) => `${tag}: ${s}`;
    await goArea(page, 'lab');
    await page.locator('#lab-inner-tend-btn').click();
    await page.locator('.tend-row').first().waitFor({ state: 'visible' });
    await measure(T('sidebar auto-hide on (click)'), () => page.locator('#btn-sidebar-auto-hide').click());
    await measure(T('sidebar reveal by hover'), () => page.mouse.move(8, 400));
    await measure(T('sidebar hide by hover out'), () => page.mouse.move(700, 400));
    await measure(T('sidebar auto-hide off (click)'), async () => {
      await page.mouse.move(8, 400);
      await page.waitForTimeout(400);
      await page.locator('#btn-sidebar-auto-hide').click();
      await page.mouse.move(700, 400);
    });
    await measure(T('open detail panel'), () => card('BH|Leu').scrollIntoViewIfNeeded().then(() => card('BH|Leu').click({ position: { x: 20, y: 24 } })));
    await page.locator('#tend-detail-hero .tend-detail-big').waitFor({ state: 'visible' });
    await measure(T('click another analyte'), () => card('BH|Hb').click({ position: { x: 20, y: 24 } }));
    await measure(T('hover along chart (digit count changes)'), async () => {
      const pts = await page.evaluate(() => {
        const c = Chart.getChart(document.getElementById('tend-detail-canvas'));
        const b = c.canvas.getBoundingClientRect();
        return c.getDatasetMeta(0).data.map((p) => ({ x: b.left + p.x, y: b.top + p.y }));
      });
      for (const p of [...pts, ...pts.slice().reverse()]) { await page.mouse.move(p.x, p.y); await page.waitForTimeout(120); }
      await page.mouse.move(5, 5);
    });
    // Tab, not the arrow keys: ArrowDown in the app moves to the next patient and the detail panel below would be gone.
    await measure(T('tab through the list'), async () => { await card('BH|Leu').focus(); for (let i = 0; i < 3; i++) await page.keyboard.press('Tab'); });
    await measure(T('section close then open'), async () => {
      const t = page.locator('.tend-section-toggle').first();
      await t.click(); await page.waitForTimeout(500); await t.click();
    });
    await measure(T('close detail panel'), () => page.locator('#tend-pane .tend-pane-close:visible').first().click());
  }

  // DevTools "session window": entries less than 1 s apart, window at most 5 s long; the score is the worst window.
  const sessionMax = (list) => {
    let best = 0, cur = 0, start = 0, last = 0;
    for (const e of list) {
      if (cur && (e.t - last > 1000 || e.t - start > 5000)) { best = Math.max(best, cur); cur = 0; }
      if (!cur) start = e.t;
      cur += e.v; last = e.t;
    }
    return +Math.max(best, cur).toFixed(4);
  };
  const total = (tag) => +all.filter((e) => e.tag === tag).reduce((a, e) => a + e.v, 0).toFixed(4);
  // Overlay sidebar still works: hidden = not focusable; revealed = a patient can be clicked.
  await page.locator('#btn-sidebar-auto-hide').click();
  await page.mouse.move(700, 400);
  await page.waitForTimeout(900);
  const hiddenVis = await page.evaluate(() => getComputedStyle(document.getElementById('patient-sidebar')).visibility);
  r.check('hidden sidebar is visibility:hidden (out of the tab order)', hiddenVis === 'hidden', hiddenVis);
  await page.mouse.move(8, 400);
  await page.waitForTimeout(600);
  await page.locator('#patient-sidebar .patient-card').first().click();
  await page.waitForTimeout(400);
  const revealed = await page.evaluate(() => document.documentElement.classList.contains('sidebar-reveal'));
  r.check('overlay sidebar stays open and a patient card is clickable', revealed);
  await page.locator('#btn-sidebar-auto-hide').click();
  console.log('\nLAYOUT SHIFTS (value counts only shifts with no recent input)\n');
  console.log('action'.padEnd(52) + 'n'.padStart(4) + 'noInput'.padStart(9) + 'sum'.padStart(9) + '  sources');
  for (const x of rows) console.log(x.label.padEnd(52) + String(x.n).padStart(4) + String(x.noInput).padStart(9) + String(x.sum).padStart(9) + '  ' + x.srcs);
  for (const tag of ['wide', 'narrow']) {
    const worst = sessionMax(all.filter((e) => e.tag === tag));
    console.log(`session ${tag}: sum of shifts without input ${total(tag)}, worst 5 s window ${worst}`);
    // 0.25 is the "poor" line of the web metric: a real drawn jump (a list or a number box moving) goes over it.
    r.check(`${tag}: no 5 s window of shifts without input over 0.25`, worst <= 0.25, worst);
  }
  if (process.env.SHOTS) await shots();
  r.check('measured every action', rows.length >= 20, rows.length);
});
