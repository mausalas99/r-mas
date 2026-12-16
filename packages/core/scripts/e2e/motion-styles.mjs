/* global document, window, getComputedStyle, CSSRule, KeyboardEvent, requestAnimationFrame */
/**
 * What the app really draws (computed styles in the running app) for the motion and polish rules:
 * the checks of the old text-reading CSS tests, as behaviour. Probe elements are added to the page and removed.
 */

import { openPatient, pasteAndSave, goArea } from './harness.mjs';
import { gas } from './some-fixtures.mjs';

const wait = (page, ms) => page.waitForTimeout(ms);

/** One page-side round: `fn` gets helpers and returns {name: [ok, detail]}; every entry becomes a check. */
async function round(page, r, prefix, fn, arg) {
  const out = await page.evaluate(fn, arg);
  for (const [name, [ok, detail]] of Object.entries(out)) r.check(`${prefix}: ${name}`, ok, detail);
}

export async function styleChecks(page, r) {
  await page.evaluate(() => { document.activeElement?.blur(); });

  await round(page, r, 'styles', () => {
    const cs = (el, pseudo) => getComputedStyle(el, pseudo || null);
    const html = document.documentElement;
    const probe = (markup) => { const d = document.createElement('div'); d.innerHTML = markup; document.body.append(d); return d.firstElementChild; };
    const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } });
    const text = rules.map((x) => x.cssText).join('\n');
    const kf = (name) => rules.find((x) => x.type === CSSRule.KEYFRAMES_RULE && x.name === name);
    const out = {};
    const put = (name, ok, detail) => { out[name] = [!!ok, detail === undefined ? ok : detail]; };

    const bd = probe('<div class="modal-backdrop"></div>');
    const faded = ['modal-backdrop', 'ea-charts-backdrop', 'ea-vital-history-backdrop', 'ea-paste-nested-backdrop', 'templates-modal-backdrop'].map((c) => {
      // The Plantillas window is closed by an inline display:none, not by a missing .open.
      const e = probe(`<div class="${c}" style="${c === 'templates-modal-backdrop' ? 'display: none' : ''}"></div>`); const s = cs(e);
      return [c, s.opacity, s.pointerEvents, s.transitionProperty, s.transitionDuration];
    });
    put('closed windows fade for 120 ms and take no clicks', faded.every((f) => f[1] === '0' && f[2] === 'none' && /opacity/.test(f[3]) && /0\.12s/.test(f[4])), faded);
    bd.remove();

    html.classList.add('lab-copy-fab-active');
    const head = probe('<div class="tend-section-head"></div>');
    put('Tendencias head keeps clear of the copy button', cs(head).paddingRight === '72px', cs(head).paddingRight);
    html.classList.remove('lab-copy-fab-active');

    const had = html.classList.contains('rpc-topbar');
    html.classList.remove('rpc-topbar');
    const app = document.querySelector('.app');
    const wt = app && cs(app);
    put('start: without the top bar the old layout waits 1.5 s at most', wt && wt.animationName === 'wait-topbar' && wt.animationDuration === '1.5s', wt && [wt.animationName, wt.animationDuration]);
    if (had) html.classList.add('rpc-topbar');
    put('start: with the top bar there is no wait', cs(app).animationName !== 'wait-topbar', cs(app).animationName);

    html.classList.add('dark');
    const panel = probe('<div class="estado-actual-panel"><input class="ea-input"></div>');
    const inp = cs(panel.firstElementChild);
    const tok = probe('<i style="border:1px solid var(--border)"></i>');
    put('dark Estado actual: an empty input has a visible box', inp.borderTopWidth === '1px' && inp.borderTopColor === cs(tok).borderTopColor, [inp.borderTopColor, cs(tok).borderTopColor]);
    tok.remove();
    const abn = probe('<div class="tend-row"><span class="tend-param-value tend-abnormal">1</span></div>');
    const sel = probe('<div class="tend-row is-selected"><span class="tend-param-value tend-abnormal">1</span></div>');
    // A literal dark red (#b91c1c) would be dim on the dark page. Read both colours as rgb (the page may give color(srgb ...)).
    const rgb = (c) => { const k = document.createElement('canvas').getContext('2d'); k.fillStyle = '#000'; k.fillStyle = c; k.fillRect(0, 0, 1, 1); return [...k.getImageData(0, 0, 1, 1).data].slice(0, 3); };
    const selRgb = rgb(cs(sel.firstElementChild).color); const abnRgb = rgb(cs(abn.firstElementChild).color);
    put('dark Tendencias: a selected out-of-range value stays a light red like the token', selRgb[0] >= 230 && selRgb[1] <= 160 && selRgb[2] <= 160 && abnRgb[0] >= 230, [selRgb, abnRgb]);
    html.classList.remove('dark');

    const foot = probe('<div class="formats-defaults-editor-footer"></div>');
    const surf = probe('<i style="background:var(--surface)"></i>');
    put('Plantillas: the Guardar bar is solid down to the edge', cs(foot).backgroundColor === cs(surf).backgroundColor && cs(foot).backgroundColor !== 'rgba(0, 0, 0, 0)' && parseFloat(cs(foot).bottom) < 0, [cs(foot).backgroundColor, cs(foot).bottom]);
    surf.remove();

    const sheet = document.querySelector('.learn-hub-sheet');
    const backdrop = document.getElementById('learn-hub-backdrop');
    if (sheet && backdrop) {
      // A closed window is display:none, where transform reads "none": show it for the read, without .open.
      backdrop.style.display = 'flex';
      const closed = [cs(sheet).transform, cs(sheet).transitionDuration, cs(sheet).transitionProperty];
      backdrop.style.display = '';
      backdrop.classList.add('open');
      const open = [cs(sheet).transitionDuration];
      backdrop.classList.remove('open');
      put('Aprender R+ slides from the right: 200 ms in, 160 ms out', closed[0] !== 'none' && /transform/.test(closed[2]) && closed[1].startsWith('0.16s') && open[0].startsWith('0.2s'), [closed, open]);
    }

    put('no fold animates a made-up 2400 px height', !/2400px/.test(text));
    const pulse = probe('<span class="todo-prio-chip todo-prio-chip--pulse"></span>');
    const shake = probe('<span class="field-shake"></span>');
    put('priority chip pulse is 200 ms and 1.04 big', cs(pulse).animationDuration === '0.2s' && /scale\(1\.04\)/.test(kf('todo-prio-pulse')?.cssText || ''), [cs(pulse).animationDuration, kf('todo-prio-pulse')?.cssText]);
    put('field shake is 280 ms', cs(shake).animationDuration === '0.28s', cs(shake).animationDuration);

    const dock = document.getElementById('tour-dock') || probe('<div id="tour-dock"></div>');
    dock.style.display = 'block'; // a hidden dock reads transform "none"
    dock.classList.add('tour-dock-pos-left');
    put('tour box moves by transform, not left or right', !/(^|, )(left|right)(,|$)/.test(cs(dock).transitionProperty) && cs(dock).transform !== 'none', [cs(dock).transitionProperty, cs(dock).transform]);
    dock.classList.remove('tour-dock-pos-left');
    dock.style.display = '';
    const inner = probe('<div id="tour-dock" class="tour-dock--guardia"><div class="tour-dock-inner"></div></div>');
    const ci = cs(inner.firstElementChild);
    put('the Guardia tour box has no coloured side stripe', ci.borderLeftWidth === ci.borderRightWidth, [ci.borderLeftWidth, ci.borderRightWidth]);
    inner.remove();

    const seg = document.querySelector('.header-mode-seg-btn') || probe('<button class="header-mode-seg-btn"></button>');
    put('mode control changes width at once', !/max-width|padding/.test(cs(seg).transitionProperty), cs(seg).transitionProperty);

    const split = document.getElementById('tend-split'); const cont = document.getElementById('tendencias-container'); const pane = document.getElementById('tend-pane');
    if (split && cont && pane) {
      const was = split.classList.contains('is-open');
      split.classList.remove('is-open');
      const c = [cs(cont).transitionProperty, cs(pane).transitionProperty];
      put('Tendencias close: table width set once, pane slides over it', c[0] === 'none' && /transform/.test(c[1]) && !/margin-left/.test(c[1]), c);
      split.classList.add('is-open');
      put('Tendencias open: the table glides and the pane margin glides in 420 ms', /flex-basis/.test(cs(cont).transitionProperty) && /margin-left/.test(cs(pane).transitionProperty) && /0\.42s/.test(cs(pane).transitionDuration), [cs(cont).transitionProperty, cs(pane).transitionProperty, cs(pane).transitionDuration]);
      if (!was) split.classList.remove('is-open');
    }
    const body = probe('<div class="tend-section-body"></div>');
    put('click-driven glides stay: section height', /height/.test(cs(body).transitionProperty), cs(body).transitionProperty);
    put('update banner grows from height 0', /height:\s*0/.test(kf('update-banner-in')?.cssText || ''), kf('update-banner-in')?.cssText);
    put('animations nobody uses are gone', !kf('toast-in') && !kf('toast-out') && !kf('rpc-tab-content-in'));

    const scrim = probe('<div id="patient-ic-scrim"></div>');
    const before = cs(scrim).transitionProperty;
    scrim.classList.add('is-closing');
    put('interconsulta scrims fade their grey', /background-color/.test(before) && cs(scrim).backgroundColor === 'rgba(0, 0, 0, 0)', [before, cs(scrim).backgroundColor]);
    scrim.remove();

    const frame = probe('<div class="censo-preview-frame"></div>');
    put('Censo preview frame corner is the window corner less its padding', cs(frame).borderTopLeftRadius === '16px', cs(frame).borderTopLeftRadius);

    const chip = probe('<button class="todo-filter-chip">x</button>');
    const after = cs(chip, '::after');
    put('click area: a small control has a 24 px hit box and draws as before', after.position === 'absolute' && cs(chip).position === 'relative', [after.position, after.inset]);
    // The three families of the controls sheet (hover, press, hit box) are :where() rules; none may set a size.
    const mine = rules.filter((x) => x.selectorText && x.selectorText.startsWith(':where(') && /todo-filter-chip|topbar-area-btn|#app-brand/.test(x.selectorText));
    const sized = mine.filter((x) => ['width', 'height', 'padding', 'margin', 'font-size', 'border-width'].some((p) => x.style.getPropertyValue(p)));
    put('no rule of the controls sheet sets a size', mine.length >= 3 && sized.length === 0, [mine.length, sized.map((x) => x.selectorText.slice(0, 40))]);

    const card = probe('<button class="card-open-btn">x</button>');
    const plain = probe('<button class="plain-probe">x</button>');
    card.focus();
    const fv = card.matches(':focus-visible');
    put('card open button: no own outline, its ::after ring stays', !fv || (cs(card).outlineStyle === 'none' && cs(card, '::after').outlineStyle === 'solid'), [fv, cs(card).outlineStyle, cs(card, '::after').outlineStyle]);
    plain.focus();
    put('other buttons keep the 2 px focus outline', !plain.matches(':focus-visible') || (cs(plain).outlineStyle === 'solid' && cs(plain).outlineWidth === '2px'), [cs(plain).outlineStyle, cs(plain).outlineWidth]);

    document.querySelectorAll('body > div:not([id])').forEach((d) => { if (!d.children.length || d.dataset.probe) d.remove(); });
    [card, plain, chip, frame, seg === document.querySelector('.header-mode-seg-btn') ? null : seg].forEach((e) => e && e.remove());
    return out;
  });

  // The sidebar, in the states a user sees (the page waits out each glide before it reads).
  const sidebar = async (classes) => {
    await page.evaluate((c) => { const h = document.documentElement; h.classList.remove('sidebar-auto-hide', 'sidebar-reveal', 'sidebar-switching', 'dark'); c.forEach((x) => h.classList.add(x)); }, classes);
    await wait(page, 450);
    return page.evaluate(() => {
      const a = document.querySelector('aside.patient-sidebar'); const s = getComputedStyle(a); const app = getComputedStyle(document.querySelector('.app'));
      const width = document.createElement('i'); width.style.width = 'var(--sidebar-width)'; document.body.append(width);
      const w = getComputedStyle(width).width; width.remove();
      const kid = a.firstElementChild;
      return { position: s.position, visibility: s.visibility, shadow: s.boxShadow, width: s.width, token: w, gap: app.columnGap, kidMin: kid && getComputedStyle(kid).minWidth, transition: [s.transitionProperty, s.transitionDuration] };
    });
  };
  const pinned = await sidebar([]);
  r.check('sidebar pinned: in the flow with its full width', pinned.position !== 'absolute' && pinned.width === pinned.token, pinned);
  r.check('sidebar glides its width in 160 ms', /width/.test(pinned.transition[0]) && pinned.transition[1].startsWith('0.16s'), pinned.transition);
  const hidden = await sidebar(['sidebar-auto-hide']);
  r.check('sidebar hidden: not focusable, over the page, the page does not give it a gap', hidden.visibility === 'hidden' && hidden.position === 'absolute' && hidden.gap === '0px' && hidden.kidMin === hidden.token, hidden);
  const reveal = await sidebar(['sidebar-auto-hide', 'sidebar-reveal']);
  const dark = await sidebar(['sidebar-auto-hide', 'sidebar-reveal', 'dark']);
  r.check('overlay sidebar has a visible edge in light and dark', reveal.shadow !== 'none' && dark.shadow !== 'none', [reveal.shadow, dark.shadow]);
  await sidebar([]);

  // Real pointer: hover tints, press shrinks a little, and the size stays.
  const target = page.locator('.topbar-area-btn').first();
  const size0 = await target.boundingBox();
  await target.hover(); await wait(page, 250);
  const tint = await target.evaluate((e) => getComputedStyle(e).boxShadow);
  const size1 = await target.boundingBox();
  r.check('hover: a control without a hover now tints, and keeps its size', /inset/.test(tint) && size0.width === size1.width && size0.height === size1.height, [tint, size0, size1]);
  const brand = page.locator('#app-brand');
  const bb = await brand.boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2); await page.mouse.down(); await wait(page, 200);
  const press = await brand.evaluate((e) => [getComputedStyle(e).scale, e.offsetWidth, e.offsetHeight]);
  await page.mouse.move(5, 5); await page.mouse.up(); await wait(page, 200);
  r.check('press: the app brand shrinks to 0.97 and its box stays', press[0] === '0.97' && press[1] === Math.round(bb.width) && press[2] === Math.round(bb.height), [press, bb]);

  // A walk with the arrow keys never dims the page; a click on a patient does (idea 5).
  const A = { exp: '7000955-5', name: 'DEMO GASES CUATRO' };
  const B = { exp: '7000956-6', name: 'DEMO GASES CINCO' };
  await pasteAndSave(page, gas(B, 'Apr 11 2026 1:05AM', '7.30'));
  await openPatient(page, A);
  await goArea(page, 'paciente').catch(() => {});
  const lowest = async (act) => {
    await page.evaluate(() => {
      window.__lo = 1; const t0 = performance.now();
      const g = () => { window.__lo = Math.min(window.__lo, +getComputedStyle(document.getElementById('patient-view')).opacity); if (performance.now() - t0 < 500) requestAnimationFrame(g); };
      requestAnimationFrame(g);
    });
    await act(); await wait(page, 700);
    return page.evaluate(() => +window.__lo.toFixed(2));
  };
  const activeName = () => page.evaluate(() => document.querySelector('.patient-card.active .p-name, .p-name.active')?.getAttribute('title') || '');
  await page.evaluate(() => document.activeElement?.blur());
  const first = await activeName();
  const byKey = await lowest(() => page.keyboard.press('ArrowDown'));
  const moved = (await activeName()) !== first;
  const byClick = await lowest(() => openPatient(page, A));
  r.check('arrow keys: the patient changes and the page is never dimmed; a click dims it', moved && byKey === 1 && byClick < 1, { first, moved, byKey, byClick });

  // The patient picker is a window like the others.
  const pick = await page.evaluate(async () => {
    window.openLabPatientPicker(); await new Promise((f) => window.setTimeout(f, 300));
    const box = document.querySelector('#lab-picker-overlay > div');
    const btn = box && box.querySelector('.lab-picker-list .wb-btn'); const s = btn && getComputedStyle(btn);
    const info = box && { role: box.getAttribute('role'), modal: box.getAttribute('aria-modal'), head: !!box.querySelector('.wb-modal-head'), close: !!box.querySelector('.wb-modal-close[aria-label]'), left: s && s.textAlign, ellipsis: s && s.textOverflow, fixedBg: getComputedStyle(box).backgroundColor };
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise((f) => window.setTimeout(f, 400));
    return { info, gone: !document.getElementById('lab-picker-overlay') };
  });
  r.check('patient picker: a dialog with a title, a close button, left names cut with an ellipsis, closed by Escape',
    pick.info && pick.info.role === 'dialog' && pick.info.modal === 'true' && pick.info.head && pick.info.close && pick.info.left === 'left' && pick.info.ellipsis === 'ellipsis' && pick.gone, pick);
}
