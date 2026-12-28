#!/usr/bin/env node
/* global document */
/**
 * E2E: the Meds grid marks (given / not given) travel through Nube between two
 * devices, real Electron app against a LOCAL sync Worker. Synthetic DEMO data only.
 * Own Sala 2 room, own devices m + n (LAN ports 3793/3794).
 *
 * Ways it can go wrong (each one is a check below):
 *   - a mark on A never reaches B, or B's open grid does not redraw
 *   - the marks leave the device in plain text (inside `fields`, or unsealed)
 *   - an undo on B does not clear the mark on A
 *   - marks made offline on both devices: one side erases the other
 *   - a hidden med or a PRN dose does not sync
 *   - another edit of the same patient (no marks in it) clears the marks
 *   - marks are lost after a restart
 *
 *   node scripts/e2e/nube-meds-marks.e2e.mjs
 */
import { createRun, closeToasts, waitForBoot, pasteAndSave, openPatient, goArea, acceptAbxDias } from './harness.mjs';
import { startWorker, nubeDevices, onboardNube, roomMeta, patientVisible, until, BASE, tapNet, netBlock, backToLabs, pickThisMonth } from './nube-worker.mjs';
import { fullLabs } from './some-fixtures.mjs';

const tag = Date.now().toString(36).slice(-6);
const TEAM = 'EQUIPO DEMO DOSIS';
const P1 = { exp: '7000431-1', name: 'DEMO DOSIS UNO', room: '321' };
const today = new Date();
const D = `${String(today.getDate()).padStart(2, '0')}/${String(today.getMonth() + 1).padStart(2, '0')}/${today.getFullYear()}`;
const row = (t, ...cols) => [`${D} 08:${t} a.m.`, 'MEDICAMENTOS', ...cols, 'NW'].join('\t');
const SOME_LIST = [
  row('10:01', 'LOSARTAN 50 MG COMPRIMIDO (*)', 'VIA ORAL', '50 MG //', 'CADA 12 HORAS'),
  row('10:02', 'PARACETAMOL 1 G SOL INY 100 ML (*)', 'VIA INTRAVENOSA', '1 G //', 'CADA 8 HORAS'),
  row('10:03', 'ONDANSETRON 8 MG SOL INY 4 ML', 'VIA INTRAVENOSA', '8 MG // CRITERIO PRN: EN CASO DE NAUSEAS', 'PRN'),
].join('\n');

const r = createRun('nube-meds-marks');
const { check } = r;
const launchDevice = nubeDevices(r);

await r.finish('Nube Meds marks: two devices, mark, undo, offline merge, hidden, PRN', async () => {
  check('local Worker answers /ping', await startWorker(), BASE);
  const A = await launchDevice('m', 3793);
  await onboardNube(A.page, { username: `demo_m_${tag}`, name: 'Dr. Demo Alfa', sala: 'Sala 2' });
  const roomA = await until(() => roomMeta(A.page), 15000);
  const B = await launchDevice('n', 3794);
  await onboardNube(B.page, { username: `demo_n_${tag}`, name: 'Dra. Demo Bravo', sala: 'Sala 2' });
  const roomB = await until(() => roomMeta(B.page), 15000);
  check('both devices share one room', !!roomA?.id && roomA.id === roomB?.id);

  await A.page.getByRole('button', { name: 'Abrir Equipo' }).click();
  await A.page.locator('#btn-clinical-team-create-open').click();
  await A.page.locator('#clinical-team-create-name').fill(TEAM);
  await A.page.locator('#clinical-team-create-sala').selectOption('Sala 2').catch(() => {});
  await pickThisMonth(A.page);
  await A.page.locator('#clinical-team-create-form [type="submit"]').click();
  await B.page.getByRole('button', { name: 'Abrir Equipo' }).click();
  const join = B.page.getByRole('button', { name: 'Unirme' }).first();
  await until(() => join.isVisible(), 20000);
  await join.click();
  for (const d of [A, B]) {
    await until(async () => !(await d.page.locator('#clinical-teams-backdrop.open').count()) && !(await d.page.locator('#connection-dropdown.open').count()), 8000, 100);
    await backToLabs(d.page);
    await tapNet(d);
  }
  // Keep every op A sends, as it leaves the renderer.
  await A.app.evaluate(({ ipcMain }) => {
    globalThis.__marksSent = [];
    const next = ipcMain._invokeHandlers.get('cloud-sync-fetch');
    ipcMain.removeHandler('cloud-sync-fetch');
    ipcMain.handle('cloud-sync-fetch', (e, payload) => {
      if (typeof payload?.body === 'string') globalThis.__marksSent.push(...(JSON.parse(payload.body).ops || []));
      return next(e, payload);
    });
  });

  await pasteAndSave(A.page, fullLabs(P1, 'Sep 20 2026 8:00AM'));
  await openPatient(A.page, P1);
  await goArea(A.page, 'med');
  await A.page.locator('#med-itab-receta').click();
  await A.page.locator('#med-import-open-btn').click();
  await A.page.locator('#med-input').fill(SOME_LIST);
  await A.page.getByRole('button', { name: 'Procesar receta' }).click();
  await A.page.waitForTimeout(400);
  await acceptAbxDias(A.page);
  check('B: the patient arrives', await until(() => patientVisible(B.page, P1), 45000));
  await openPatient(B.page, P1);

  const openGrid = async (page) => {
    await closeToasts(page);
    await goArea(page, 'nota');
    await page.evaluate(() => document.getElementById('exp-segment-medAdmin')?.click());
    return until(() => page.locator('#exp-pane-medAdmin [data-med-admin-key]').first().isVisible().catch(() => false), 45000);
  };
  check('A: grid opens', await openGrid(A.page));
  check('B: grid opens with the meds from Nube', await openGrid(B.page));
  const cell = (page, key) => page.locator(`#exp-pane-medAdmin [data-med-admin-key="${key}"]`);
  const given = (page, key) => cell(page, key).getAttribute('aria-pressed', { timeout: 2000 }).catch(() => null);
  const keys = await A.page.locator('#exp-pane-medAdmin [data-med-admin-key]').evaluateAll((els) => els.map((e) => e.dataset.medAdminKey));
  check('same dose keys on both devices', JSON.stringify(keys) === JSON.stringify(await B.page.locator('#exp-pane-medAdmin [data-med-admin-key]').evaluateAll((els) => els.map((e) => e.dataset.medAdminKey))), keys.length);
  const [k1, k2, k3] = keys;

  await cell(A.page, k1).click();
  check('mark on A (not given) shows in the open grid of B', await until(async () => (await given(B.page, k1)) === 'false', 45000));
  check('every other dose on B still counts as given', (await given(B.page, k2)) === 'true' && (await given(B.page, k3)) === 'true');
  await r.shot(B.page, 'b-mark-from-a');

  const net = await A.app.evaluate(() => globalThis.__e2e.net.flatMap((n) => n.paths));
  check('A pushed it on its own path', net.some((p) => /^entries\/[^/]+\/medAdmin$/.test(p)));
  const sent = await A.app.evaluate(() => globalThis.__marksSent);
  const marks = sent.filter((o) => o.path.endsWith('/medAdmin'));
  check('what left A is sealed, and no plain mark rides in any other field',
    marks.length > 0 && marks.every((o) => o.value?.enc === 1 && !o.value.day) && !sent.some((o) => /notGiven|notAdmin|medAdmin/.test(JSON.stringify(o.value))),
    { medAdminOps: marks.length, allOps: sent.length });

  await cell(B.page, k1).click();
  check('undo on B clears the mark on A', await until(async () => (await given(A.page, k1)) === 'true', 45000));

  for (const d of [A, B]) await netBlock(d, '.');
  await cell(A.page, k2).click();
  await cell(B.page, k3).click();
  await A.page.waitForTimeout(2500);
  check('offline: each device shows only its own mark', (await given(A.page, k3)) === 'true' && (await given(B.page, k2)) === 'true');
  for (const d of [A, B]) await netBlock(d, null);
  const bothMarks = async (page) => (await given(page, k2)) === 'false' && (await given(page, k3)) === 'false';
  check('back online: both offline marks end on both devices', await until(async () => (await bothMarks(A.page)) && (await bothMarks(B.page)), 90000));
  check('the undo stays undone on both', (await given(A.page, k1)) === 'true' && (await given(B.page, k1)) === 'true');
  await r.shot(A.page, 'a-offline-merged');

  // PRN dose on B → A.
  await B.page.locator('[data-med-admin-open-prn]').click();
  await B.page.locator('[data-med-admin-prn-time]').first().fill('09:30');
  await B.page.locator('[data-med-admin-prn-register]').first().click();
  await B.page.locator('[data-med-admin-prn-close]').first().click();
  const prnOnA = async () => {
    await A.page.locator('[data-med-admin-open-prn]').click();
    const ok = await A.page.locator('[data-med-admin-prn-remove$="|09:30"]').count();
    await A.page.locator('[data-med-admin-prn-close]').first().click();
    return ok > 0;
  };
  check('PRN dose from B reaches A', await until(prnOnA, 45000, 1500));

  await A.page.locator('[data-med-admin-open-prn]').click();
  await A.page.locator('[data-med-admin-prn-remove$="|09:30"]').click();
  await A.page.locator('[data-med-admin-prn-close]').first().click();
  await B.page.locator('[data-med-admin-open-prn]').waitFor();
  const prnOnB = async () => {
    await B.page.locator('[data-med-admin-open-prn]').click();
    const n = await B.page.locator('[data-med-admin-prn-remove$="|09:30"]').count();
    await B.page.locator('[data-med-admin-prn-close]').first().click();
    return n;
  };
  check('PRN dose removed on A leaves B', await until(async () => (await prnOnB()) === 0, 45000, 1500));
  await A.page.waitForTimeout(4000);
  check('PRN dose stays removed on A', !(await prnOnA()));

  // Hide a med on A → B.
  const hideId = k3.split('|')[0];
  const rows = (page) => page.locator(`#exp-pane-medAdmin [data-med-admin-menu-toggle="${hideId}"]`).count();
  await A.page.locator(`[data-med-admin-menu-toggle="${hideId}"]`).click();
  await A.page.locator(`[data-med-admin-hide="${hideId}"]`).click();
  check('med hidden on A leaves the grid of B', await until(async () => (await rows(B.page)) === 0, 45000));
  await B.page.locator('[data-med-admin-toggle-hidden]').click();
  await B.page.locator(`[data-med-admin-unhide="${hideId}"]`).click();
  check('shown again on B comes back on A', await until(async () => (await rows(A.page)) === 1, 45000));

  // A change of the same patient with no marks in it: B's marks stay.
  const marksOf = (page) => page.locator('#exp-pane-medAdmin td.not-admin').evaluateAll((els) => els.map((e) => e.dataset.medAdminKey).sort());
  const before = JSON.stringify(await marksOf(B.page));
  await pasteAndSave(A.page, fullLabs(P1, 'Sep 21 2026 8:00AM'));
  await B.page.waitForTimeout(8000);
  check('a lab pull with no marks clears nothing on B', before !== '[]' && JSON.stringify(await marksOf(B.page)) === before, before.length);

  // Restart of B's window with no network: the marks come from its own database.
  await netBlock(B, '.');
  await B.page.waitForTimeout(1500);
  await B.page.reload();
  await waitForBoot(B.page);
  await openPatient(B.page, P1);
  await openGrid(B.page);
  check('marks survive a reload with no network', JSON.stringify(await marksOf(B.page)) === before);
});
