#!/usr/bin/env node
/* global document, getComputedStyle, innerWidth, innerHeight */
/**
 * E2E: navigation D (owner pick 2026-12-28). The bar is the open patient; Pedidos
 * and Infecciones follow the tabs of Laboratorio; Agenda and Servicio are buttons
 * beside Censo; the cards have Camas, Pedidos, Infecciones.
 * Synthetic DEMO patients only.
 *
 * Ways it can go wrong (each one is a check below):
 *   - Agenda or Servicio is not beside Censo, or a tab or button is cut in a narrow window
 *   - Pedidos open in Laboratorio still marks one of the patient's lab tabs
 *   - a ward screen keeps the patient's areas in the bar, or hides the list
 *   - «‹ Paciente» does not bring back the same patient and area row
 *   - picking a patient (list, search, Inicio de turno) leaves the ward screen open
 *   - ⌘2 from Agenda keeps the ward row over Laboratorio
 *   - cards: the board covers Agenda, or Camas does not come back
 *   - the search picks a patient but the cards still cover it
 *   - Interconsulta: the board has no way to Agenda, or Camas is not the board
 *   - Guardia: shows the Agenda button
 *   - Inicio de turno, opened from ⌘K, picks a patient but the cards still cover it
 *   - a ward screen scrolls the page sideways or is cut at 1280 or 960 px
 *   - a page stays open after an area or a shortcut, or Historia keeps the old patient (list, arrows)
 *   - an uncaught page error
 *
 * Artifact: e2e-artifacts/ward-nav/<run-id>/ (report.json, screenshots).
 *
 *   node scripts/e2e/ward-nav.e2e.mjs
 */
import { createRun, onboardLocalOnly, pasteAndSave, openPatient, quietHints, goArea, closeToasts } from './harness.mjs';
import { fullLabs } from './some-fixtures.mjs';

const P = ['ALFA', 'BETA', 'GAMA', 'DELTA', 'EPSILON', 'ZETA'].map((n, i) => ({ exp: `000001${i}-0`, name: `DEMO SALA ${n}`, room: `91${i}` }));

const WARD = ['Pedidos', 'Infecciones'];

const r = createRun('ward-nav');
const { check, shot } = r;

await r.finish('Navigation D: one place for the whole ward', async () => {
  const { app, page, pageErrors } = await r.launch();
  await quietHints(page);
  await onboardLocalOnly(page);
  await goArea(page, 'lab');
  for (const p of P) { await pasteAndSave(page, fullLabs(p, 'Sep 25 2026 9:00AM')); }
  await openPatient(page, P[0]);
  await goArea(page, 'nota');
  await closeToasts(page);

  const settle = () => page.waitForTimeout(450);
  const resize = (w) => app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 760), w);
  const row = (id) => page.locator(`#ward-nav [data-ward-go="${id}"]`);
  const servicio = page.locator('#ward-servicio-btn');
  const openAgenda = async () => { await page.locator('#ward-agenda-btn').click(); await settle(); };
  const search = async (text) => { await page.keyboard.press('ControlOrMeta+k'); await page.locator('.cmdk-item').first().waitFor(); await page.keyboard.type(text); await page.waitForTimeout(500); await page.keyboard.press('Enter'); await settle(); };
  /** What the user sees: the thing on top in the middle of the work area, and the bar. */
  const see = () => page.evaluate(() => {
    const vis = (s) => { const e = document.querySelector(s); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const m = document.querySelector('.main-col').getBoundingClientRect();
    const top = document.elementFromPoint(m.left + m.width / 2, m.top + Math.min(m.height, innerHeight - m.top) / 2);
    const at = (s) => !!top && !!top.closest(s);
    // Hidden by a scroll box, or under a neighbour: the middle of the button must be the button itself.
    const covered = [...document.querySelectorAll('#ward-nav button, .topbar-area-btn, #lab-inner-nav .inner-tab, .header-right button')].filter((b) => {
      const q = b.getBoundingClientRect();
      if (!q.width || getComputedStyle(b).visibility === 'hidden' || b.closest('#header-mode-seg')) return false;
      return [q.left + 3, q.right - 3].some((x) => { const t = document.elementFromPoint(x, q.top + q.height / 2); return !t || !(b.contains(t) || t.contains(b) && t.closest('button') === b); });
    }).map((b) => b.id || b.textContent.trim());
    const wide = [...document.querySelectorAll('#ward-nav button, .topbar-nav button')].filter((b) => b.getClientRects().length && !b.closest('#exp-group-row, .inner-tab-bar') && b.getBoundingClientRect().right > innerWidth).length;
    return {
      screen: at('#ward-page') ? 'page:' + document.body.dataset.wardPage : at('#appcontent-agenda') ? 'agenda' : at('#sala-view-home') ? 'cards' : at('#ic-board-mount') ? 'ic-board' : at('#appcontent-lab') ? 'lab' : at('#patient-view') ? 'patient' : at('.wb-scrim') ? 'overlay' : top && (top.id || top.className),
      areas: vis('.topbar-area'), list: vis('#patient-sidebar'), agendaBtn: vis('#ward-agenda-btn'), servBtn: vis('#ward-servicio-btn'), covered, rail: vis('#sala-view-rail'),
      tabs: [...document.querySelectorAll('#ward-nav button')].filter((b) => b.getClientRects().length).map((b) => b.textContent.trim()),
      on: document.querySelector('#ward-nav [aria-selected="true"]')?.textContent.trim(),
      who: document.querySelector('.patient-card.active .p-name')?.getAttribute('title') || '',
      cut: wide, sideways: document.documentElement.scrollWidth > innerWidth,
    };
  });
  const is = (s, want) => Object.entries(want).every(([k, v]) => JSON.stringify(s[k]) === JSON.stringify(v));
  const expect = async (name, want) => { const s = await see(); check(name, is(s, want), is(s, want) ? undefined : { want, got: s }); return s; };

  // ── Patient list view ─────────────────────────────────────────────────
  await expect('a patient: areas in the bar, no ward row, Agenda button', { screen: 'patient', areas: true, tabs: [], agendaBtn: true, servBtn: true });
  check('Agenda and Servicio sit beside Censo', await page.locator('#ward-agenda-btn + #btn-export-censo-header + #ward-servicio-btn').isVisible());
  await openAgenda();
  await expect('Agenda: list stays, patient areas leave', { screen: 'agenda', areas: false, list: true, tabs: ['‹ Paciente', 'Agenda'], on: 'Agenda', cut: 0, sideways: false });
  await shot(page, 'agenda-list');
  await row('back').click(); await settle();
  const back = await expect('«‹ Paciente» shows the patient again', { screen: 'patient', areas: true, tabs: [] });

  // ── Pages ─────────────────────────────────────────────────────────────
  await openAgenda();
  await servicio.click(); await settle();
  await expect('Servicio opens over Agenda', { screen: 'page:servicio', on: 'Servicio', list: true, tabs: ['‹ Paciente', 'Servicio'], cut: 0, sideways: false });
  await shot(page, 'page-servicio');
  await openAgenda();
  await expect('Agenda again after Servicio', { screen: 'agenda', on: 'Agenda' });
  await row('back').click(); await settle();
  await expect('«‹ Paciente» closes it', { screen: 'patient', areas: true, tabs: [] });
  await goArea(page, 'lab'); await settle();
  await expect('Laboratorio has the ward tabs after its own', { screen: 'lab', areas: true, tabs: WARD, on: undefined, covered: [] });
  await shot(page, 'lab');
  for (const [id, name] of [['pedidos', 'Pedidos'], ['infecciones', 'Infecciones']]) {
    await row(id).click(); await settle();
    await expect(`${name} opens and Laboratorio stays in the bar`, { screen: 'page:' + id, on: name, list: true, areas: true, tabs: WARD, covered: [], sideways: false });
    await shot(page, 'page-' + id);
  }
  await page.mouse.move(640, 600); await settle();
  check('no lab tab of the patient looks open, and no button copies their labs', await page.evaluate(() =>
    getComputedStyle(document.querySelector('#lab-inner-nav .nav-glide')).opacity === '0' &&
    getComputedStyle(document.querySelector('#lab-inner-nav .inner-tab.active')).backgroundColor === 'rgba(0, 0, 0, 0)' &&
    !document.getElementById('lab-copy-fab').checkVisibility()));
  check('the open ward tab has one color, text and box', await row('infecciones').evaluate((b) => getComputedStyle(b).color === getComputedStyle(b.querySelector('span')).color));
  await page.locator('#lab-inner-nav .inner-tab.active').click(); await settle();
  await expect('the lab tab brings the patient labs back', { screen: 'lab', tabs: WARD });
  await row('pedidos').click(); await settle();
  await page.keyboard.press('ControlOrMeta+2'); await settle();
  await expect('⌘2 also does', { screen: 'lab', tabs: WARD });
  await row('pedidos').click(); await settle();
  await goArea(page, 'nota'); await settle();
  await expect('another area closes Pedidos', { screen: 'patient', areas: true, tabs: [] });
  for (const id of ['historia', 'documentos']) {
    await page.locator(`.patient-dash [data-ward-page="${id}"]`).click(); await settle();
    await expect(`${id} keeps the patient bar`, { screen: 'page:' + id, areas: true, tabs: [], list: true, sideways: false });
    await shot(page, 'page-' + id);
    await page.keyboard.press('ControlOrMeta+1'); await settle();
    await expect(`⌘1 closes ${id}`, { screen: 'patient', areas: true });
  }
  await page.locator('.patient-dash [data-ward-page="historia"]').click(); await settle();
  await openPatient(page, P[1]); await settle();
  /** The page is open and its title is the patient marked in the list. */
  const follows = async (name, not) => {
    const s = await see();
    const title = (await page.locator('#ward-page h2, #ward-page h1').first().innerText()).trim();
    check(name, s.screen === 'page:historia' && title !== not && s.who.toUpperCase().includes(title.toUpperCase()), { title, who: s.who, screen: s.screen });
    return title;
  };
  const second = await follows('another patient picked in the list shows in Historia', P[0].name);
  await page.keyboard.press('ArrowUp'); await settle();
  await follows('the up arrow moves Historia to the next patient', second);
  await page.keyboard.press('ControlOrMeta+1'); await settle();
  await openPatient(page, P[0]); await settle();
  check('and it is the same patient', back.who.includes(P[0].exp), back.who);

  await openAgenda();
  await openPatient(page, P[2]); await settle();
  const picked = await expect('a patient picked in the list leaves Agenda', { screen: 'patient', areas: true });
  check('and it is the picked one', picked.who.includes(P[2].exp), picked.who);
  await openAgenda();
  await page.locator('#patient-list .patient-card.active').click(); await settle();
  await expect('the patient already open also leaves Agenda', { screen: 'patient' });
  await openAgenda();
  await page.keyboard.press('ControlOrMeta+2'); await settle();
  await expect('⌘2 from Agenda opens Laboratorio', { screen: 'lab', areas: true });
  await page.keyboard.press('ControlOrMeta+4'); await settle();
  await expect('⌘4 opens Agenda', { screen: 'agenda', on: 'Agenda' });
  await search('demo sala beta');
  const found = await expect('the search leaves Agenda', { screen: 'patient' });
  check('and opens that patient', found.who.includes(P[1].exp), found.who);

  // ── Cards view ────────────────────────────────────────────────────────
  await page.locator('#btn-sala-view-cards').click(); await settle();
  await expect('cards: Camas and the ward tabs, Agenda and Servicio beside Censo', { screen: 'cards', areas: false, tabs: ['Camas', ...WARD], on: 'Camas', agendaBtn: true, servBtn: true });
  await shot(page, 'cards');
  await row('camas').focus(); await page.keyboard.press('ArrowRight'); await settle();
  await expect('the arrow keys move in the row', { screen: 'page:pedidos', on: 'Pedidos' });
  await row('camas').click(); await settle();
  await openAgenda();
  await expect('Agenda over the cards', { screen: 'agenda', on: 'Agenda', list: false, rail: false });
  await row('camas').click(); await settle();
  await expect('Camas brings the cards back', { screen: 'cards', on: 'Camas' });
  await page.locator('#sala-view-home [data-sv-open]').nth(1).click(); await settle();
  await expect('a card opens the patient, not Agenda', { screen: 'patient', areas: true, rail: true, tabs: [] });
  await page.keyboard.press('ControlOrMeta+4'); await settle();
  await expect('⌘4 from a patient: both ways back', { screen: 'agenda', tabs: ['‹ Paciente', 'Camas', 'Agenda'] });
  await row('back').click(); await settle();
  await expect('back to that patient', { screen: 'patient', rail: true });
  await page.locator('.sv-rail-home').click(); await settle();
  await search('demo sala delta');
  await expect('the search opens a patient from the cards', { screen: 'patient', areas: true });
  await page.locator('.sv-rail-home').click(); await settle();
  await search('inicio de turno');
  await expect('Inicio de turno still opens from the search', { screen: 'overlay' });
  await page.locator('#inicio-turno-lo-primero button').first().click(); await settle();
  await expect('and its row opens the patient, not the cards', { screen: 'patient', areas: true });
  await page.locator('.sv-rail-home').click(); await settle();

  // ── Sizes ─────────────────────────────────────────────────────────────
  for (const w of [1280, 960]) {
    await resize(w); await settle();
    for (const id of ['pedidos', 'camas']) {
      await row(id).click(); await settle();
      await expect(`${id} fits at ${w} px`, { cut: 0, sideways: false, covered: [] });
    }
  }
  await shot(page, 'cards-960');
  await resize(1280); await settle();
  await page.locator('#sala-view-home [data-sv-view="bar"]').click(); await settle();
  await openPatient(page, P[0]);
  for (const w of [1512, 1440, 1280, 1100, 960]) {
    await resize(w); await settle();
    await goArea(page, 'lab'); await settle();
    await expect(`Laboratorio fits at ${w} px`, { cut: 0, sideways: false, covered: [], tabs: WARD });
    await shot(page, 'lab-' + w);
    await goArea(page, 'nota'); await settle();
    await expect(`Paciente fits at ${w} px`, { cut: 0, sideways: false, covered: [], servBtn: true });
  }
  await resize(1280); await settle();

  // ── Interconsulta and Guardia ─────────────────────────────────────────
  const mode = async (m) => { await page.locator('#header-mode-seg').hover(); await page.waitForTimeout(300); await page.locator(`#header-mode-seg button[data-mode="${m}"]`).click(); await page.waitForTimeout(900); };
  await mode('interconsulta');
  await expect('Interconsulta opens on its board', { screen: 'ic-board', on: 'Camas', tabs: ['Camas', ...WARD] });
  await shot(page, 'ic-board');
  await page.mouse.move(640, 500); await settle();
  await openAgenda();
  await expect('Agenda from the board', { screen: 'agenda', on: 'Agenda', tabs: ['Camas', 'Agenda'] });
  await row('camas').click(); await settle();
  await expect('Camas is the board again', { screen: 'ic-board' });
  await page.locator('.ic-line').first().click(); await page.waitForTimeout(800);
  await expect('a consult patient has the areas and the Agenda button', { screen: 'patient', areas: true, agendaBtn: true, tabs: [] });
  await openAgenda();
  await row('camas').click(); await settle();
  await expect('Camas from a consult patient is the board', { screen: 'ic-board' });
  await mode('guardia');
  const g = await see();
  check('Guardia: no ward row, no Agenda or Servicio button', !g.agendaBtn && !g.servBtn && !g.tabs.length, g);
  await shot(page, 'guardia');
  await mode('sala');
  await expect('back in Sala', { agendaBtn: true });

  check('no page errors', pageErrors.length === 0, pageErrors);
});
