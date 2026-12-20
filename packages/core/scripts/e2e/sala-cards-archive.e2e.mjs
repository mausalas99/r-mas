#!/usr/bin/env node
/* global document */
/**
 * E2E: archived patients in the Sala card view — see them, open them, restore
 * them. Driven through the real Electron app with synthetic DEMO patients.
 *
 * Ways it can go wrong (each one is a check below):
 *   - an archived patient still shows as a card
 *   - the «Archivados (N)» section is missing, or its count is wrong
 *   - the section shows when nothing is archived
 *   - «Restaurar» does not bring the card back, or restores the wrong patient
 *   - the section folds shut after a restore while others are still archived
 *   - clicking an archived name does not open that patient
 *   - the card's own archive button does not archive, or opens the patient
 *   - «Eliminar» on an archived card is missing, deletes without asking, deletes the wrong one, or leaves Archivados
 *   - an active (not archived) card offers «Eliminar»
 *   - cards are not in floor-room-bed order (4-10 before 4-2)
 *   - the restore is lost after the app restarts
 *   - an uncaught page error
 *
 * Artifact: e2e-artifacts/sala-cards-archive/<run-id>/ (report.json + screenshots).
 *
 *   npm run e2e:sala-cards-archive
 */
import { createRun, onboardLocalOnly, openPatient, pasteAndSave, goArea } from './harness.mjs';
import { fullLabs } from './some-fixtures.mjs';

const A = { exp: '7000901-1', name: 'DEMO ARCHIVO UNO', room: '4-10' };
const B = { exp: '7000902-2', name: 'DEMO ARCHIVO DOS', room: '4-4' };
const C = { exp: '7000903-3', name: 'DEMO ARCHIVO TRES', room: '4-2' };

const D = { exp: '7000904-4', name: 'DEMO ARCHIVO CUATRO', room: '5-1' };

const r = createRun('sala-cards-archive');
const { check, shot } = r;

await r.finish('Sala cards: see and restore archived patients', async () => {
  let { app, page, pageErrors } = await r.launch();
  await onboardLocalOnly(page);
  await goArea(page, 'lab');
  for (const p of [A, B, C]) {
    await pasteAndSave(page, fullLabs(p, 'Sep 25 2026 8:00AM'));
    await openPatient(page, p);
  }

  /** Archive p with the sidebar card's own archive button. */
  async function archive(p) {
    const card = page.locator('.patient-card', { has: page.locator(`.p-name[title*="${p.exp}"]`) }).first();
    // dispatchEvent, not a click at coordinates: the list re-sorts under the pointer.
    await card.locator('.btn-archive-clean').dispatchEvent('click');
    await page.locator(`.patient-card--archived .p-name[title*="${p.exp}"]`).waitFor({ state: 'attached', timeout: 5000 });
  }
  await archive(A);
  await archive(B);

  await page.locator('#btn-sala-view-cards').click();
  await page.locator('#sala-view-home .sv-grid').waitFor({ timeout: 5000 });
  const home = page.locator('#sala-view-home');
  const gridNames = () => home.locator('.sv-grid .sv-name').allInnerTexts();
  const archBtn = home.locator('.sv-home-actions [data-sv-arch]');
  const restore = (p) => home.locator('.sv-card-wrap', { hasText: p.name }).locator('.sv-card-restore').click();

  check('archived A and B are not cards; C is', JSON.stringify(await gridNames()) === JSON.stringify([C.name]), await gridNames());
  check('«Archivados 2» button shows', /Archivados\s*2/.test(await archBtn.innerText()), await archBtn.innerText());

  await archBtn.click();
  await home.locator('.sv-card.is-archived').first().waitFor({ timeout: 5000 });
  await shot(page, 'archived-view');
  const names = await gridNames();
  check('archived view shows A and B as cards, not C', names.includes(A.name) && names.includes(B.name) && !names.includes(C.name), names);

  await restore(A);
  await home.locator('.sv-grid .sv-name', { hasText: A.name }).waitFor({ state: 'detached', timeout: 5000 });
  check('Restaurar removes A; still in archived view with B', JSON.stringify(await gridNames()) === JSON.stringify([B.name]), await gridNames());

  await home.locator('.sv-card', { hasText: B.name }).click();
  await page.waitForFunction(() => !document.body.dataset.salaHome, null, { timeout: 5000 });
  const activeTitle = await page.locator('.patient-card.active .p-name').first().getAttribute('title').catch(() => '');
  check('clicking archived B opens B', String(activeTitle).includes(B.exp), activeTitle);

  await page.locator('.sv-rail-home').click();
  await home.locator('[data-sv-arch]', { hasText: 'Sala' }).click();
  await home.locator('.sv-grid .sv-name', { hasText: A.name }).waitFor({ timeout: 5000 });
  await shot(page, 'after-restore');
  const back = await gridNames();
  check('back in Sala: A and C are cards, B is not', back.includes(A.name) && back.includes(C.name) && !back.includes(B.name), back);
  check('«Archivados 1» after restore', /Archivados\s*1/.test(await archBtn.innerText()), await archBtn.innerText());

  // Archive C straight from its card; the card must not open C.
  await home.locator('.sv-card-wrap', { hasText: C.name }).locator('.sv-card-archive').click();
  await home.locator('.sv-grid .sv-name', { hasText: C.name }).waitFor({ state: 'detached', timeout: 5000 });
  check('card archive button removes C from Sala', !(await gridNames()).includes(C.name), await gridNames());
  check('card archive button does not open the patient', !!(await page.evaluate(() => document.body.dataset.salaHome)), null);

  // Delete an archived patient from its card: asks first, Cancelar keeps it, stays in Archivados.
  check('active cards do not offer «Eliminar»', (await home.locator('.sv-card-delete').count()) === 0);
  await page.locator('[data-sv-view="bar"]').click();
  await goArea(page, 'lab');
  await pasteAndSave(page, fullLabs(D, 'Sep 25 2026 8:00AM'));
  await openPatient(page, D);
  await archive(D);
  await page.locator('#btn-sala-view-cards').click();
  await archBtn.click();
  const del = home.locator('.sv-card-wrap', { hasText: D.name }).locator('.sv-card-delete');
  await del.click();
  await page.locator('.wb-confirm-modal [data-wb-confirm-cancel]').click();
  check('Cancelar keeps the archived patient', (await gridNames()).includes(D.name), await gridNames());
  await page.locator('.wb-confirm-modal').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  await del.click();
  await page.locator('.wb-confirm-modal [data-wb-confirm-ok]').click();
  await home.locator('.sv-grid .sv-name', { hasText: D.name }).waitFor({ state: 'detached', timeout: 5000 });
  await page.waitForTimeout(800);
  const left = await gridNames();
  check('«Eliminar» deletes only that patient and stays in Archivados',
    left.includes(B.name) && left.includes(C.name) && left.length === 2 && await home.isVisible(), left);

  // Restore both; the last restore drops back to Sala and hides the button.
  await restore(C);
  await home.locator('.sv-grid .sv-name', { hasText: C.name }).waitFor({ state: 'detached', timeout: 5000 });
  await restore(B);
  await home.locator('.sv-grid .sv-name', { hasText: A.name }).waitFor({ timeout: 5000 });
  const all = await gridNames();
  check('last restore returns to Sala with all three cards', [A, B, C].every((p) => all.includes(p.name)) && !all.includes(D.name), all);
  check('cards sort by floor, room, bed: 4-2-1, 4-4-1, 4-10-1', all.join() === [C, B, A].map((p) => p.name).join(), all);
  check('no Archivados button when nothing is archived', (await archBtn.count()) === 0, null);

  // Archive C, restart, and make sure the state survived.
  await page.locator('[data-sv-view="bar"]').click();
  await archive(C);
  await page.waitForTimeout(2500);
  const cArchived = await page.locator('.patient-card--archived .p-name[title*="' + C.exp + '"]').count();
  check('C archived before restart', cArchived === 1, cArchived);
  await shot(page, 'before-restart');
  check('no page errors before restart', pageErrors.length === 0, pageErrors);
  await app.close();

  ({ app, page, pageErrors } = await r.launch());
  await page.locator('#btn-sala-view-cards').click();
  await page.locator('#sala-view-home .sv-grid').waitFor({ timeout: 10000 });
  const g2 = await page.locator('#sala-view-home .sv-grid .sv-name').allInnerTexts();
  check('after restart: A and B are cards, C archived', g2.includes(A.name) && g2.includes(B.name) && !g2.includes(C.name), g2);
  check('after restart: «Archivados 1»', /Archivados\s*1/.test(await page.locator('.sv-home-actions [data-sv-arch]').innerText()), null);
  await shot(page, 'after-restart');
  check('no page errors after restart', pageErrors.length === 0, pageErrors);
  await app.close();
});
