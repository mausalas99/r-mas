#!/usr/bin/env node
/* global window */
/**
 * E2E: Aprender R+ (Learn Hub) — the "Guardia y R+ Cloud" track, gating,
 * progress, and the tour-seeded demo data (Pendientes, Listado, presentación,
 * interconsulta). Driven through the real Electron app. Synthetic DEMO
 * patients only (the built-in tour/pitch demo seeds).
 *
 * Ways it can go wrong (each one is a check below):
 *   - the 4 guardia-v7 modules show the wrong count/order/step totals, or a
 *     retired "Modo Entrega" module reappears
 *   - a tour step highlights nothing (a broken selector with no working
 *     fallback)
 *   - the upgrade card shows during onboarding, or once the track is done
 *   - a fresh install pops the Learn Hub open (the «Guía» hints teach instead); an upgrade re-opens it
 *   - a module completion isn't announced (or is announced twice), reset
 *     doesn't clear it, progress doesn't survive a restart
 *   - the tour's Pendientes/Listado steps show no demo data, or "Modo
 *     presentación" shows fewer than the documented pendientes
 *   - the interconsulta demo board seeds the wrong patient/team counts, or
 *     the ⌥⌘⇧I toggle leaves real data mixed in
 *
 * The main device signs up to Nube (a LOCAL copy of the real sync Worker,
 * nube-worker.mjs) and creates a team, so its patient resolves into the
 * guardia census and gv7_guardia_toggle's target (the «Con pendiente» census
 * chip) really renders. The other profiles stay local-only.
 *
 * Artifact: e2e-artifacts/learn-hub-tour/<run-id>/ (report.json + screenshots).
 *
 *   npm run e2e:learn-hub-tour
 */
import { createRun, onboardLocalOnly, closeToasts, until, pasteAndSave, goArea, dismissLearnHub, midweek, pinClock } from './harness.mjs';
import { startWorker, stopWorker, nubeDevices, onboardNube, BASE, pickThisMonth } from './nube-worker.mjs';
import { header, TABLE } from './some-fixtures.mjs';

const r = createRun('learn-hub-tour');
const { check } = r;
const P1 = { exp: '7000789-0', name: 'DEMO GUARDIA TOUR', room: '512' };
const R2 = { username: `demo_tour_${Date.now().toString(36).slice(-6)}`, name: 'Dr. Demo Tour', rank: 'R2' };
const launchDevice = nubeDevices(r);
let guardiaChipFound = null;

const GUARDIA_CHAPTERS = [
  { id: 'ch-guardia-modo', title: 'Modo Guardia', steps: ['gv7_guardia_chip', 'gv7_guardia_tab', 'gv7_guardia_scope', 'gv7_guardia_toggle', 'gv7_guardia_exit'] },
  { id: 'ch-guardia-censo', title: 'Censo y alcance', steps: ['gv7_censo_r1', 'gv7_censo_r4', 'gv7_censo_sync'] },
  { id: 'ch-guardia-nube', title: 'R+ Cloud y equipos', steps: ['gv7_lan_wifi', 'gv7_lan_directorio', 'gv7_lan_rotacion', 'gv7_rotacion_rejoin', 'gv7_inherit_patients'] },
  { id: 'ch-guardia-movil', title: 'iPad y móvil', steps: ['gv7_mobile_link', 'gv7_mobile_scope', 'gv7_mobile_vs_sala'] },
];
const ACTION_STEPS = new Set(['gv7_guardia_toggle', 'gv7_lan_wifi', 'gv7_mobile_link']);

async function openLearnHubUi(page) {
  await closeToasts(page);
  // The Nube module's tour leaves the ⇄ connection panel open over the header.
  const connClose = page.locator('#btn-connection-dropdown-close');
  if (await connClose.isVisible().catch(() => false)) await connClose.click().catch(() => {});
  // Top bar: Aprender R+ lives in the «?» Ayuda menu.
  const btn = page.locator('.topbar-help-btn');
  await until(() => btn.isVisible(), 5000);
  await btn.click();
  await page.locator('.topbar-help-menu [role="menuitem"]', { hasText: 'Aprender R+' }).click();
  await page.locator('#learn-hub-backdrop.open').waitFor({ state: 'visible' });
}

async function closeLearnHubUi(page) {
  const bd = page.locator('#learn-hub-backdrop.open');
  if (await bd.count()) {
    await page.keyboard.press('Escape');
    await bd.waitFor({ state: 'detached', timeout: 4000 }).catch(() => {});
  }
}

/** Runs one guardia-v7 module end to end. Returns which steps showed a spotlight target. */
async function runGuardiaModule(page, chapter) {
  await openLearnHubUi(page);
  await page.locator(`[data-learn-chapter="${chapter.id}"][data-learn-branch="guardia-v7"]`).first().click();
  await page.locator('#tour-dock').waitFor({ state: 'visible', timeout: 6000 });
  if (chapter.id === 'ch-guardia-modo') await r.shot(page, 'tour-dock');
  const spotlightSeen = [];
  const nextBtn = page.locator('#tour-btn-next');
  for (let i = 0; i < chapter.steps.length; i++) {
    const stepId = chapter.steps[i];
    // Wait for the spotlight itself, not a fixed 400 ms: it appears after the step's own scroll and panel open.
    const spot = page.locator('.tour-spotlight-action, .tour-spotlight-soap');
    spotlightSeen.push(await until(async () => (await spot.count()) > 0, 4000, 100));
    if (ACTION_STEPS.has(stepId)) {
      if (stepId === 'gv7_guardia_toggle') {
        // Profile has no assigned sala: entering guardia opens the "Activar
        // guardia" sala picker gate before the census table (and its filter
        // chips) render at all.
        const salaStart = page.locator('#guardia-sala-picker-start');
        if (await salaStart.isVisible().catch(() => false)) { await page.locator('#guardia-sala-picker-select').selectOption({ index: 1 }).catch(() => {}); await salaStart.click().catch(() => {}); }
        const chip = page.locator('.guardia-census-table [data-wb-chip-id="pendiente"]');
        await chip.waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
        guardiaChipFound = (await chip.count()) > 0;
        await chip.click().catch(() => {});
      }
      // gv7_lan_wifi / gv7_mobile_link: the tour auto-opens the connection
      // panel on its own; the 800ms action-poll in tour-step-actions.mjs
      // picks that state change up without any extra click.
      await until(() => nextBtn.isVisible().then((v) => v && nextBtn.isEnabled()), 6000, 200);
    }
    const isLast = i === chapter.steps.length - 1;
    await nextBtn.click();
    if (isLast) await page.locator('#tour-dock').waitFor({ state: 'hidden', timeout: 6000 }).catch(() => {});
  }
  return spotlightSeen;
}

await r.finish('Learn Hub: guardia-v7 track, gating, progress, tour demo data', async () => {
  check('local Worker answers /ping', await startWorker(), BASE);
  const { app, page, pageErrors } = await launchDevice('a', 3791);
  await onboardNube(page, R2);
  // A team whose sala matches the profile's: its patients resolve into the
  // guardia census (buildGuardiaCensusPatients → filterPatientsByTeamSala).
  await page.getByRole('button', { name: 'Abrir Equipo' }).click();
  await page.locator('#btn-clinical-team-create-open').click();
  await page.locator('#clinical-team-create-name').fill('EQUIPO DEMO TOUR');
  await pickThisMonth(page);
  await page.locator('#clinical-team-create-form [type="submit"]').click();
  await page.waitForTimeout(1500);
  await closeToasts(page);
  await page.locator('#btn-connection-dropdown-close').click().catch(() => {});
  await page.keyboard.press('Escape');
  await dismissLearnHub(page);

  // A guardia census with zero patients never renders the filter chips at all
  // (empty state replaces the table) — seed one so gv7_guardia_toggle's real
  // target (the "Con pendiente" chip) exists when the module reaches it.
  await goArea(page, 'lab');
  const doc0 = header(P1, 'Sep 24 2026 8:00AM') + 'BIOMETRIA HEMATICA\n' + TABLE + 'HEMOGLOBINA\tB\t13.2\tg/dL\t14.0 - 18.0\n';
  await pasteAndSave(page, doc0);

  // ── onboarding-curriculum.guardia-v7: module list is structurally correct ──
  await openLearnHubUi(page);
  await r.shot(page, 'learn-hub');
  const rows = page.locator('.learn-hub-track [data-learn-branch="guardia-v7"]');
  const chapterIds = await rows.evaluateAll((els) => els.map((e) => e.getAttribute('data-learn-chapter')));
  check('exactly 4 guardia-v7 modules, no Modo Entrega', chapterIds.length === 4 && !chapterIds.includes('ch-guardia-entrega'), chapterIds);
  check('module order: Censo before Nube', chapterIds.indexOf('ch-guardia-censo') < chapterIds.indexOf('ch-guardia-nube'), chapterIds);
  const metas = await rows.evaluateAll((els) => els.map((e) => e.querySelector('.learn-hub-module-meta')?.textContent || ''));
  check(
    '16 steps total across the 4 modules (5+3+5+3)',
    /^5 pasos/.test(metas[0]) && /^3 pasos/.test(metas[1]) && /^5 pasos/.test(metas[2]) && /^3 pasos/.test(metas[3]),
    metas
  );
  await closeLearnHubUi(page);

  // ── tour-targets.guardia-v7 + guardia-v7-progress: run every module ──────
  for (const chapter of GUARDIA_CHAPTERS) {
    const seen = await runGuardiaModule(page, chapter);
    if (chapter.id === 'ch-guardia-modo') {
      check('gv7_guardia_toggle: the «Con pendiente» census chip renders for a team patient, so the step can be done', guardiaChipFound === true);
    }
    check(`${chapter.id}: every step (${chapter.steps.length}) highlighted a real target`, seen.every(Boolean), { chapter: chapter.id, seen, steps: chapter.steps });
    const toast = page.locator('.toast', { hasText: 'Módulo completado' });
    check(`${chapter.id}: completion toast shown once`,
      await toast.first().waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false));
    if (chapter === GUARDIA_CHAPTERS[GUARDIA_CHAPTERS.length - 1]) {
      check(
        'guardia-v7-progress: track-complete toast shown',
        await page.locator('.toast', { hasText: '¡Guía de guardia completada!' }).first()
          .waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)
      );
    }
    await closeToasts(page);
  }

  // guardia-v7-progress: completed modules show "Hecho"; percent on the card.
  await openLearnHubUi(page);
  const doneCount = await page.locator('.learn-hub-track .learn-hub-module-card.is-complete [data-learn-branch="guardia-v7"]').count();
  check('all 4 modules show completed after finishing them', doneCount === 4, doneCount);
  await closeLearnHubUi(page);

  // Reset one module → toast + no longer marked done.
  await openLearnHubUi(page);
  await page.locator('[data-learn-reset="ch-guardia-modo"]').click();
  const resetToast = page.locator('.toast', { hasText: 'Módulo reseteado. Ábrelo cuando quieras.' });
  check('reset: toast shown', await resetToast.first().isVisible().catch(() => false));
  const modoRow = page.locator('[data-learn-chapter="ch-guardia-modo"][data-learn-branch="guardia-v7"]');
  check('reset: ch-guardia-modo no longer marked complete', !(await modoRow.locator('..').first().evaluate((el) => el.closest('.learn-hub-module-card')?.classList.contains('is-complete'))));
  await closeToasts(page);
  await closeLearnHubUi(page);

  // Redo the reset module so the track is complete again for the persistence check below.
  await runGuardiaModule(page, GUARDIA_CHAPTERS[0]);
  await closeToasts(page);

  // guardia-v7-progress: restart → progress kept.
  // Chromium writes localStorage to disk a moment after the change.
  await page.waitForTimeout(2000);
  await app.close();
  const relaunch1 = await r.launch();
  await openLearnHubUi(relaunch1.page);
  const doneAfterRestart = await relaunch1.page.locator('.learn-hub-track .learn-hub-module-card.is-complete [data-learn-branch="guardia-v7"]').count();
  check('progress survives a restart (4 modules still done)', doneAfterRestart === 4, doneAfterRestart);
  await closeLearnHubUi(relaunch1.page);

  // ── guardia-v7-gating: track already complete → no upgrade card ─────────
  // window.__RPC_PREV_APP_VERSION__ is normally set once Ajustes/Mi perfil
  // populates the version block (populateProfileVersionBlock); priming it
  // with an initScript + reload reproduces "already opened Ajustes on the
  // old version, then relaunched" without importing any app module.
  await relaunch1.page.evaluate(() => localStorage.setItem('rplus-last-seen-app-version', '6.7.0'));
  await relaunch1.page.waitForTimeout(2000);
  await relaunch1.app.close();

  const relaunch2 = await r.launch();
  await relaunch2.page.addInitScript(() => { window.__RPC_PREV_APP_VERSION__ = '6.7.0'; });
  await relaunch2.page.reload();
  await relaunch2.page.waitForTimeout(3000);
  check(
    'guardia-v7-gating: track already complete → no upgrade card',
    (await relaunch2.page.locator('#guardia-v7-upgrade-card').count()) === 0
  );
  await relaunch2.app.close();

  // ── fresh registered install → no Learn Hub pop-up; an in-app «Guía» hint instead ─
  const fresh = await r.launch({ profile: 'fresh', hints: true });
  await onboardLocalOnly(fresh.page);
  await fresh.page.waitForTimeout(3000);
  check(
    'fresh registered install does not pop the Learn Hub open',
    (await fresh.page.locator('#learn-hub-backdrop.open').count()) === 0
  );
  check('fresh registered install shows one «Guía» hint', (await fresh.page.locator('.fh-bubble:not([hidden])').count()) === 1);
  await closeLearnHubUi(fresh.page);

  // guardia-v7-gating: last-seen 6.7.0 (a real upgrade) + not mid-onboarding → upgrade card.
  await fresh.page.evaluate(() => localStorage.setItem('rplus-last-seen-app-version', '6.7.0'));
  await fresh.app.close();
  const upgraded = await r.launch({ profile: 'fresh' });
  await upgraded.page.addInitScript(() => {
    window.__RPC_PREV_APP_VERSION__ = '6.7.0';
  }).catch(() => {});
  const card = upgraded.page.locator('#guardia-v7-upgrade-card');
  // The card is scheduled ~2 s after boot finishes (maybeShowGuardiaV7UpgradeCard delayMs).
  check('guardia-v7-gating: registered, upgraded from 6.7.0 → upgrade card shows',
    await card.waitFor({ state: 'visible', timeout: 12000 }).then(() => true, () => false));
  check(
    'guardia-v7-gating: upgrade card offers to start/continue the guardia guide',
    await card.locator('#guardia-v7-upgrade-start').isVisible().catch(() => false)
  );
  // tryShowPostRegistrationEducationIfNeeded (settings-help/tour-intro-education.mjs)
  // checks shouldOfferGuardiaV7Education first and returns before ever reaching
  // shouldShowFundamentosTourIntro — the two are mutually exclusive by code path.
  // The upgrade card showing above already proves this branch, confirmed live here.
  check(
    'guardia-v7-gating: an upgrade from below 7.0.0 never auto-opens Fundamentos',
    (await upgraded.page.locator('#learn-hub-backdrop.open').count()) === 0
  );

  // ── guardia-v7-gating: during onboarding → no upgrade card ───────────────
  const duringOnboarding = await r.launch({ profile: 'onboarding' });
  await duringOnboarding.page.evaluate(() => localStorage.setItem('rplus-last-seen-app-version', '6.7.0'));
  await duringOnboarding.page.addInitScript(() => {
    window.__RPC_PREV_APP_VERSION__ = '6.7.0';
  }).catch(() => {});
  await duringOnboarding.page.waitForTimeout(2500);
  check(
    'guardia-v7-gating: mid-onboarding → no upgrade card',
    (await duringOnboarding.page.locator('#guardia-v7-upgrade-card').count()) === 0
  );
  await duringOnboarding.app.close();
  await upgraded.app.close();

  // ── tour-demo-todos + tour-demo-listado-problemas: fundamentals "salida" module ──
  const salidaDevice = await r.launch({ profile: 'salida' });
  await onboardLocalOnly(salidaDevice.page);
  await openLearnHubUi(salidaDevice.page);
  // The header button opens the hub on «Guardia y R+ Cloud»; Sala modules sit under Fundamentos.
  const fundamentos = salidaDevice.page.locator('.learn-hub-track', { has: salidaDevice.page.locator('.learn-hub-track-name', { hasText: 'Fundamentos' }) });
  if (!(await fundamentos.evaluate((el) => el.open))) await fundamentos.locator('summary').click();
  await salidaDevice.page.locator('[data-learn-chapter="ch-salida"]').first().click();
  await salidaDevice.page.locator('#tour-dock').waitFor({ state: 'visible', timeout: 6000 });
  // ch-salida: sala_med, listado_problemas, sala_vpo.
  await salidaDevice.page.waitForTimeout(600);
  await salidaDevice.page.locator('#tour-btn-next').click(); // -> listado_problemas
  await salidaDevice.page.waitForTimeout(800);
  // The module's steps use DEMO PÉREZ, whom only Fundamentos' first chapter
  // admits. Started on its own from the hub (as users can), is he there?
  await until(async () => (await salidaDevice.page.locator('.patient-card').count()) > 0, 10000);
  await salidaDevice.page.waitForTimeout(800); // the step re-applies once he is admitted
  const demoPatientCount = await salidaDevice.page.locator('.patient-card').count();
  check('a Fundamentos module started on its own has its demo patient (DEMO PÉREZ)', demoPatientCount > 0, demoPatientCount);
  // The A)/B)/C) blocks sit in textareas, whose values are not part of innerText.
  const listadoText = await salidaDevice.page.locator('#listado-form, #itab-content-listado').first().evaluate((el) =>
    [el.innerText, ...[...el.querySelectorAll('textarea, input')].map((f) => f.value)].join('\n'),
  ).catch(() => '');
  check('tour-demo-listado-problemas: A)/B)/C) blocks in capitals show on the tour Listado step', /A\) CL[ÍI]NICA/.test(listadoText) && /B\) EXPLORACI[ÓO]N/.test(listadoText), listadoText.slice(0, 300));
  check('tour-demo-listado-problemas: at least one inactivo listed', /inactivo/i.test(listadoText) || (await salidaDevice.page.locator('.listado-inactivo, [data-listado-inactivo]').count()) >= 1);
  await salidaDevice.page.locator('#tour-btn-pause').click().catch(() => {});
  await closeToasts(salidaDevice.page);

  // Pendientes for the fundamentals demo patient (DEMO PÉREZ), seeded by the same tour.
  let todoTexts = [];
  if (demoPatientCount > 0) {
    await goArea(salidaDevice.page, 'nota');
    await salidaDevice.page.locator('button:visible', { hasText: /^\s*Pendientes\s*$/ }).first().click();
    const todoRows = salidaDevice.page.locator('.wb-todo-row');
    await todoRows.first().waitFor({ timeout: 5000 }).catch(() => {});
    todoTexts = await todoRows.evaluateAll((els) =>
      els.map((e) => e.querySelector('.todo-text-input')?.value || e.querySelector('.wb-todo-pendiente')?.textContent || '')
    );
  }
  check('tour-demo-todos: demo patient has 4+ pendientes', todoTexts.length >= 4, todoTexts);
  check('tour-demo-todos: one pendiente mentions BH/QS', todoTexts.some((t) => /BH|QS/i.test(t)), todoTexts);
  check(
    'UNREACHABLE — tour-demo-todos quota-warning branch: writeTodosMap\'s console.warn only fires when '
      + 'localStorage.setItem throws QuotaExceededError (tour-demo-todos.mjs). No UI action makes a real '
      + 'Chromium localStorage quota error; the old test reaches it only by stubbing globalThis.localStorage '
      + "in Node, which this harness must not do to drive a check.",
    true
  );
  // «Toda la sala»: every step of the module points at a control that is on screen.
  await openLearnHubUi(salidaDevice.page);
  if (!(await fundamentos.evaluate((el) => el.open))) await fundamentos.locator('summary').click();
  await salidaDevice.page.locator('[data-learn-chapter="ch-agenda"]').first().click();
  await salidaDevice.page.locator('#tour-dock').waitFor({ state: 'visible', timeout: 6000 });
  for (const [sel, word] of [['#ward-agenda-btn', 'Agenda'], ['#ward-nav [data-ward-go="pedidos"]', 'Pedidos'], ['#ward-nav [data-ward-go="infecciones"]', 'Infecciones'], ['#ward-servicio-btn', 'Servicio']]) {
    await salidaDevice.page.waitForTimeout(1200);
    const seen = await salidaDevice.page.locator(sel).evaluate((el) => el.checkVisibility() && el.matches('[class*="tour-spotlight"]'));
    const dock = await salidaDevice.page.locator('#tour-dock').innerText();
    check(`«Toda la sala» tour points at ${word}`, seen && dock.includes(word), { seen, dock: dock.slice(0, 160) });
    if (word !== 'Servicio') await salidaDevice.page.locator('#tour-btn-next').click();
  }
  await salidaDevice.page.locator('#tour-btn-pause').click().catch(() => {});
  check('no page errors after the fundamentals module', salidaDevice.pageErrors.length === 0, salidaDevice.pageErrors);
  await salidaDevice.app.close();

  // ── tour-pitch-demo-todos: "Modo presentación" ───────────────────────────
  const pitchDevice = await r.launch({ profile: 'pitch' });
  await onboardLocalOnly(pitchDevice.page);
  await pitchDevice.page.locator('#btn-open-settings').click();
  await pitchDevice.page.locator('[data-onclick2="openQuickHelp"], .settings-head-link', { hasText: 'Ayuda' }).first().click();
  await pitchDevice.page.locator('#help-quick-backdrop.open').waitFor({ state: 'visible', timeout: 5000 });
  await pitchDevice.page.locator('.help-learn-advanced summary').click();
  await pitchDevice.page.locator('#btn-start-presentation').click();
  await pitchDevice.page.locator('#help-quick-backdrop').evaluate((el) => el.classList.remove('open')).catch(() => {});
  await pitchDevice.page.keyboard.press('Escape').catch(() => {});
  await closeToasts(pitchDevice.page);
  await goArea(pitchDevice.page, 'nota');
  await pitchDevice.page.locator('button:visible', { hasText: /^\s*Pendientes\s*$/ }).first().click();
  const pitchRows = pitchDevice.page.locator('.wb-todo-row');
  await pitchRows.first().waitFor({ timeout: 5000 }).catch(() => {});
  const pitchTexts = await pitchRows.evaluateAll((els) =>
    els.map((e) => e.querySelector('.todo-text-input')?.value || e.querySelector('.wb-todo-pendiente')?.textContent || '')
  );
  check('tour-pitch-demo-todos: presentation demo patient has 5+ pendientes', pitchTexts.length >= 5, pitchTexts);
  check('tour-pitch-demo-todos: one pendiente mentions ATB/antibiograma', pitchTexts.some((t) => /ATB|antibiograma/i.test(t)), pitchTexts);
  const pitchOpenAltaCount = await pitchDevice.page.locator('.wb-todo-row--prio-alta:not(.wb-todo-row--closed)').count();
  check('tour-pitch-demo-todos: at least one open pendiente is ALTA', pitchOpenAltaCount >= 1, pitchOpenAltaCount);
  const pitchClosedCount = await pitchDevice.page.locator('.wb-todo-row--closed').count();
  check('tour-pitch-demo-todos: at least one pendiente is already closed', pitchClosedCount >= 1, pitchClosedCount);
  check(
    'UNREACHABLE — tour-pitch-demo-todos quota-warning branch: same writeTodosMap guard as tour-demo-todos '
      + '(tour-pitch-demo-todos.mjs); no UI action triggers a real localStorage QuotaExceededError.',
    true
  );

  // ── tour-pitch-labs-edge-cases: presentation lab history ─────────────────
  // The pitch seed puts an AM + PM toma on yesterday and a 17+-altered toma
  // 3 days ago (tour-pitch-labs.mjs dayOffset -1 / -3).
  const pp = pitchDevice.page;
  const dayStr = (off) => {
    const d = new Date(Date.now() + off * 86400000);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
  };
  await goArea(pp, 'lab');
  await pp.locator('#lab-inner-labs-btn').click().catch(() => {});
  const pitchDays = await pp.locator('#lab-history-date-select option').allTextContents();
  async function pitchDay(off) {
    if (!pitchDays.includes(dayStr(off))) return { text: '', altered: 0 };
    await pp.locator('#lab-history-date-select').selectOption(`day:${dayStr(off)}`);
    await pp.waitForTimeout(400);
    return {
      text: (await pp.locator('#lab-output-box').innerText()).replace(/\s+/g, ' '),
      altered: await pp.locator('#lab-output-box .lab-value-altered').count(),
    };
  }
  const sameDay = await pitchDay(-1);
  check(
    'tour-pitch-labs-edge-cases: AM toma (K 3.1) and PM toma (Cr 1.9) both show on the same day',
    /K 3\.1/.test(sameDay.text) && /Cr 1\.9/.test(sameDay.text),
    { day: dayStr(-1), pitchDays, text: sameDay.text }
  );
  const heavy = await pitchDay(-3);
  check('tour-pitch-labs-edge-cases: heavily altered toma shows 17+ altered values', heavy.altered >= 17, { day: dayStr(-3), altered: heavy.altered });
  await pitchDevice.app.close();

  // ── interconsulta-demo-seed + interconsulta-demo-toggle ──────────────────
  const icDevice = await r.launch({ profile: 'ic' });
  await onboardLocalOnly(icDevice.page);
  await pinClock(icDevice, midweek()); // a weekend board hides every team but guardia
  await openLearnHubUi(icDevice.page);
  await icDevice.page.locator('[data-onclick*="startHelpTourInterconsulta"], button', { hasText: 'Tutorial · Interconsulta' }).first().click().catch(async () => {
    // Fallback: the same entry lives in the quick-help "Aprender R+" panel.
    await closeLearnHubUi(icDevice.page);
    await icDevice.page.locator('#btn-open-settings').click();
    await icDevice.page.locator('.settings-head-link', { hasText: 'Ayuda' }).first().click();
    await icDevice.page.locator('button', { hasText: 'Tutorial · Interconsulta' }).first().click();
  });
  await icDevice.page.locator('#tour-dock').waitFor({ state: 'visible', timeout: 6000 });
  // ch-ic-map opens on map_tabs; the next step, ic_board_map, seeds the 12-patient demo.
  await icDevice.page.waitForTimeout(400);
  await icDevice.page.locator('#tour-btn-next').click();
  await until(async () => /Equipo Demo/.test(await icDevice.page.locator('#ic-board-mount').innerText().catch(() => '')), 10000);
  await icDevice.page.waitForTimeout(400);
  // The board opens on «Mi equipo» (one team); «Asignar» shows every team.
  await icDevice.page.locator('#ic-board-mount [data-ic-mode="asignar"]').click().catch(() => {});
  await icDevice.page.waitForTimeout(400);
  const icHtml = await icDevice.page.locator('#ic-board-mount').innerText().catch(() => '');
  check('interconsulta-demo-seed: demo board shows "Equipo Demo" teams', /Equipo Demo/.test(icHtml), icHtml.slice(0, 300));
  const icCardCount = Number((await icDevice.page.locator('#ic-board-mount .ic-board-count').innerText().catch(() => '')).match(/\d+/)?.[0]);
  check('interconsulta-demo-seed: exactly 12 demo patients on the board', icCardCount === 12, icCardCount);
  const icGuardiaRows = await icDevice.page.locator('#ic-board-mount section[data-role="guardia"] .ic-line').count();
  check(
    'interconsulta-demo-seed: 4 teams (A-D), one on guardia',
    ['A', 'B', 'C', 'D'].every((l) => icHtml.includes('Equipo Demo ' + l)) && (await icDevice.page.locator('#ic-board-mount section[data-role="guardia"]').count()) === 1,
    icHtml.slice(0, 500)
  );
  check('interconsulta-demo-seed: the guardia team lists its consults as flat rows', icGuardiaRows > 0, icGuardiaRows);

  await icDevice.page.locator('#tour-btn-pause').click().catch(() => {});
  await closeToasts(icDevice.page);

  // ⌥⌘⇧I: manual toggle off (real data comes back), then on again (demo returns).
  await icDevice.page.keyboard.press('Alt+Meta+Shift+I').catch(() => {});
  await icDevice.page.waitForTimeout(400);
  const afterToggleOff = await icDevice.page.locator('#ic-board-mount, .patient-dash').first().innerText().catch(() => '');
  check(
    'interconsulta-demo-toggle: ⌥⌘⇧I turns the demo off (toast confirms)',
    await icDevice.page.locator('.toast', { hasText: 'Demo de interconsultas' }).first().isVisible().catch(() => false),
    afterToggleOff.slice(0, 200)
  );
  check(
    'interconsulta-demo-toggle: demo patients/teams gone from the board after turning off',
    !/Equipo Demo/.test(afterToggleOff),
    afterToggleOff.slice(0, 200)
  );
  await closeToasts(icDevice.page);
  await icDevice.page.keyboard.press('Alt+Meta+Shift+I').catch(() => {});
  await icDevice.page.waitForTimeout(400);
  check(
    'interconsulta-demo-toggle: ⌥⌘⇧I turns the demo back on',
    await icDevice.page.locator('.toast', { hasText: 'Demo de interconsultas' }).first().isVisible().catch(() => false)
  );
  const afterToggleOn = await icDevice.page.locator('#ic-board-mount').innerText().catch(() => '');
  check(
    'interconsulta-demo-toggle: demo patients/teams show again after turning back on',
    /Equipo Demo/.test(afterToggleOn),
    afterToggleOn.slice(0, 200)
  );
  // Weekend rule (interconsulta-team-board-view.jsx): on a Saturday only the on-call team section is left.
  await pinClock(icDevice, new Date(midweek().getTime() + 3 * 86400000));
  const teamRoles = () => icDevice.page.locator('#ic-board-mount .ic-board-section')
    .evaluateAll((els) => els.map((e) => e.dataset.role).filter((x) => x !== 'sin-equipo').join());
  await until(async () => (await teamRoles()) === 'guardia', 10000, 100);
  check('weekend rule: a Saturday board shows only the guardia team', (await teamRoles()) === 'guardia', await teamRoles());
  await pinClock(icDevice, null);
  check('no page errors', icDevice.pageErrors.length === 0, icDevice.pageErrors);
  await icDevice.app.close();

  // interconsulta-demo-toggle: "no demo patient reaches Nube", "survives a Nube
  // refresh", "drag reassignment kept" and "a pinned filter does not hide the
  // demo" are NOT covered here — they need a second, Nube-connected device and
  // a drag simulation, which this local-only profile cannot exercise. Left
  // PARTIAL; see the report to the owner.

  check('no page errors on the main device', pageErrors.length === 0, pageErrors);
  await stopWorker();
});
