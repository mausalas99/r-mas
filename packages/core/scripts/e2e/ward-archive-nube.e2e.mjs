#!/usr/bin/env node
/* global document, window */
/**
 * E2E: the archive of patients who left, shared by two desktops through a LOCAL copy of the
 * real sync Worker. Synthetic DEMO patients only.
 *
 * Ways it can go wrong (each one is a check below):
 *   - a patient deleted on A never shows in B's Servicio, or shows without its chart
 *   - the server can read a name, a registro, a lab value or the archive key
 *   - an undone delete stays in the archive of A, of B or of the server
 *   - the patient comes back on B and «Internamiento previo» is not offered there
 *   - without Nube the page is empty, or says it shows the whole service
 *   - the admin backup opens without its password, or misses the patient
 *   - Nube is told to erase before the admin says the backup opens
 *   - an uncaught page error
 *
 * Run: node scripts/e2e/ward-archive-nube.e2e.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRun, dismissLearnHub, closeToasts, pasteAndSave, openPatient, goArea, quietHints, waitForBoot, flat, until } from './harness.mjs';
import { startWorker, stopWorker, d1Query, nubeDevices, onboardNube, roomMeta, patientVisible, deleteCard, netBlock, tapNet } from './nube-worker.mjs';
import { fullLabs } from './some-fixtures.mjs';

const tag = Date.now().toString(36).slice(-6);
const P1 = { exp: '7000511-1', name: 'DEMO ARCHIVO UNO', room: '301' };
const P2 = { exp: '7000512-2', name: 'DEMO ARCHIVO DOS', room: '302' };
const OLD = 'DEMO ARCHIVO VIEJO';
const PIN = 'mi-clave-1';
const SECRET = 'respaldo-demo-1';

const r = createRun('ward-archive-nube');
const { check, shot } = r;
const launchDevice = nubeDevices(r);
const rows = (sql) => JSON.parse(d1Query(sql))[0].results;
const host = (page) => page.locator('.wp').first();
const page = {
  /** Leave Servicio and come back: the page asks Nube each time it opens. */
  async servicio(d) {
    await closeToasts(d.page);
    if ((await d.page.locator('body').getAttribute('data-ward-page')) === 'servicio') await goArea(d.page, 'lab');
    await d.page.locator('#ward-servicio-btn').click();
    await d.page.getByText('Memoria del servicio').waitFor({ timeout: 10000 });
  },
  text: async (d) => flat(await host(d.page).innerText()),
  shows: (d, re, ms = 20000) => until(async () => { await page.servicio(d); await d.page.waitForTimeout(700); return re.test(await page.text(d)); }, ms, 1500),
};
const ready = async (d) => { await closeToasts(d.page); await d.page.keyboard.press('Escape'); await dismissLearnHub(d.page); await quietHints(d.page); await goArea(d.page, 'lab'); };

await r.finish('Shared archive: two desktops, undo, no Nube, admin backup', async () => {
  check('local Worker answers /ping', await startWorker());
  const [A, B] = [await launchDevice('a', 3797), await launchDevice('b', 3798)];
  await onboardNube(A.page, { username: `demo_arc_a_${tag}`, name: 'Dr. Demo Alfa', rank: 'R4' });
  await onboardNube(B.page, { username: `demo_arc_b_${tag}`, name: 'Dra. Demo Bravo', rank: 'R4' });
  const same = await until(async () => (await roomMeta(A.page))?.id && (await roomMeta(A.page)).id === (await roomMeta(B.page))?.id, 20000);
  check('both desktops are in the same ward room', same);
  for (const d of [A, B]) { await ready(d); await tapNet(d); }

  // ── A deletes, B reads ────────────────────────────────────────────────
  await pasteAndSave(A.page, fullLabs(P1, 'Sep 20 2026 8:00AM'));
  await pasteAndSave(A.page, fullLabs(P2, 'Sep 20 2026 8:30AM'));
  check('B has both patients', await until(async () => (await patientVisible(B.page, P1)) && (await patientVisible(B.page, P2)), 60000));
  await deleteCard(A.page, P1);
  await page.servicio(A);
  check('A: Servicio says it covers the whole service', await page.shows(A, /todo el servicio/));
  check('B: Servicio shows the patient A discharged', await page.shows(B, /DEMO ARCHIVO UNO/));
  await shot(B.page, 'b-memoria');
  await B.page.locator('[data-open]').first().click();
  await B.page.locator('.wp [data-full]').click();
  const chart = B.page.getByText('Expediente guardado');
  check('B: opens the full chart, read from Nube', await chart.waitFor({ timeout: 10000 }).then(() => true, () => false)
    && /Laboratorios/.test(await page.text(B)) && !(await B.page.evaluate(() => window.electronAPI.dbWardDocsList('expediente'))).rows.length, (await page.text(B)).slice(-300));
  await shot(B.page, 'b-expediente');
  const stored = JSON.stringify(rows('SELECT * FROM ward_archive')) + JSON.stringify(rows('SELECT * FROM ward_archive_keys'));
  const raws = (await A.page.evaluate(() => window.electronAPI.dbWardDocsList('archivo-llave'))).rows.map((x) => x.body.raw);
  check('the server holds one sealed stay: no name, registro or key in it', rows('SELECT id FROM ward_archive').length === 1 && raws.length === 1
    && !/DEMO|7000511|Hb/.test(stored.replace(/[A-Za-z0-9+/=]{60,}/g, '')) && !raws.some((k) => stored.includes(k)));

  // ── The patient comes back, on B ──────────────────────────────────────
  await goArea(B.page, 'lab');
  check('B: the discharged patient left the list', await until(async () => !(await patientVisible(B.page, P1)), 30000));
  await pasteAndSave(B.page, fullLabs(P1, 'Sep 25 2026 8:00AM'));
  await openPatient(B.page, P1);
  await goArea(B.page, 'nota');
  check('B: who comes back shows «Internamiento previo» from A', await B.page.locator('[data-dash-action="previo"]').waitFor({ timeout: 8000 }).then(() => true, () => false));
  await shot(B.page, 'b-previo');

  // ── Undo ──────────────────────────────────────────────────────────────
  await goArea(A.page, 'lab');
  await deleteCard(A.page, P2);
  check('B: sees the second discharge', await page.shows(B, /DEMO ARCHIVO DOS/));
  await goArea(A.page, 'lab');
  const undo = A.page.locator('#btn-undo-op');
  await until(() => undo.isEnabled(), 8000);
  await undo.evaluate((el) => el.click());
  await Promise.all([A.page.waitForEvent('load', { timeout: 15000 }), A.page.locator('.wb-confirm-modal [data-wb-confirm-ok]').click()]);
  await waitForBoot(A.page);
  await quietHints(A.page);
  await page.servicio(A);
  check('A: the undone discharge leaves the server', await until(async () => rows('SELECT chart, deleted FROM ward_archive ORDER BY seq').some((x) => x.deleted === 1 && x.chart === null), 20000));
  check('B: and leaves B', await until(async () => { await page.servicio(B); await B.page.waitForTimeout(700); return !/ARCHIVO DOS/.test(await page.text(B)); }, 20000, 1500), (await page.text(B)).slice(0, 300));

  // ── No Nube ───────────────────────────────────────────────────────────
  await netBlock(B, '/archive', 503);
  check('B without Nube: keeps the list and says it may be behind', await page.shows(B, /Sin conexión con Nube/) && /ARCHIVO UNO/.test(await page.text(B)));
  await netBlock(B, null);

  // ── Admin backup of a stay older than 2 years ─────────────────────────
  d1Query(`UPDATE users SET role = 'admin' WHERE username = 'demo_arc_a_${tag}'`);
  await A.page.locator('#profile-toggle-btn').evaluate((b) => b.click());
  const cb = A.page.locator('#profile-modal #clinical-profile-admin');
  await cb.waitFor({ state: 'visible' });
  await cb.evaluate((el) => el.click());
  const modal = A.page.locator('#clinical-admin-code-backdrop.open');
  await modal.waitFor({ state: 'visible' });
  await A.page.locator('#clinical-admin-code-new').fill(PIN);
  await A.page.locator('#clinical-admin-code-confirm').fill(PIN);
  await A.page.locator('#btn-clinical-admin-code-submit').click();
  await modal.waitFor({ state: 'hidden' });
  await cb.evaluate((el) => el.dispatchEvent(new globalThis.Event('change', { bubbles: true })));
  await A.page.locator('.toast', { hasText: 'administración activos' }).waitFor({ timeout: 8000 });
  await A.page.evaluate(async (name) => {
    const at = Date.now() - 3.3 * 365 * 864e5;
    const id = 'viejo:' + Math.round(at);
    await window.electronAPI.dbWardDocsPut({ kind: 'expediente', id, body: { notes: 'NOTA DEMO VIEJA', labHistory: [] } });
    await window.electronAPI.dbWardDocsPut({ kind: 'archivo', id, body: { id, patientId: 'viejo', nombre: name, registro: '7000599-9', area: 'Sala 1', team: '', by: '', salida: 'Alta', at: Math.round(at), dx: ['NEUMONIA DEMO'], cultures: [], antibiotics: [], lastLabs: {} } });
  }, OLD);
  await A.page.reload();
  await waitForBoot(A.page);
  await quietHints(A.page);
  await page.servicio(A);
  await until(async () => rows('SELECT id FROM ward_archive').some((x) => x.id.startsWith('viejo:')), 15000);
  await A.page.waitForTimeout(500);
  check('A (admin): told that one chart is over 2 years old', await A.page.locator('[data-backup]').isVisible(), (await page.text(A)).slice(0, 300));
  await A.page.locator('[data-backup]').click();
  const go = A.page.locator('[data-backup-save]');
  await A.page.getByLabel('Contraseña', { exact: true }).fill(SECRET);
  await A.page.getByLabel('Repite la contraseña').fill('otra-cosa');
  check('two different passwords: no download', await go.isDisabled());
  await A.page.getByLabel('Repite la contraseña').fill(SECRET);
  await shot(A.page, 'a-respaldo');
  // A download opens the system's «save as» window: save it in the run's folder instead.
  await A.app.evaluate(({ app, session }) => {
    session.defaultSession.on('will-download', (_e, item) => item.setSavePath(app.getPath('downloads') + '/' + item.getFilename()));
  });
  await go.click();
  await A.page.locator('[data-backup-ok]').waitFor({ timeout: 20000 });
  check('Nube is not told to erase before the admin confirms', rows('SELECT * FROM ward_archive_backups').length === 0);
  const find = () => fs.readdirSync(r.downloadsDir).find((f) => /^respaldo-memoria-.*\.html$/.test(f));
  await until(async () => find(), 10000);
  const file = path.join(r.downloadsDir, find());
  check('the backup file shows no name', !/ARCHIVO VIEJO|NOTA DEMO/.test(fs.readFileSync(file, 'utf8')));
  const [win] = await Promise.all([
    A.app.waitForEvent('window'),
    A.app.evaluate(({ BrowserWindow }, f) => { new BrowserWindow({ width: 900, height: 700 }).loadFile(f); }, file),
  ]);
  await win.locator('#p').fill('mala');
  await win.locator('button').click();
  check('a wrong password does not open it', await win.getByText('no abre este respaldo').waitFor({ timeout: 15000 }).then(() => true, () => false));
  await win.locator('#p').fill(SECRET);
  await win.locator('button').click();
  await win.locator('details').first().waitFor({ timeout: 15000 });
  await win.locator('summary').first().click();
  const opened = flat(await win.locator('body').innerText());
  check('the right one shows the patient and the chart', /ARCHIVO VIEJO/.test(opened) && /NOTA DEMO VIEJA/.test(opened) && /1 de 1/.test(opened), opened.slice(0, 300));
  await win.close();
  await A.page.locator('[data-backup-ok]').click();
  check('after the admin confirms, the server has the date: 1 April', await until(async () => rows('SELECT purge_at FROM ward_archive_backups').length === 1, 10000)
    && new Date(rows('SELECT purge_at FROM ward_archive_backups')[0].purge_at).getUTCMonth() === 3);
  check('A: the notice says the backup is done', await until(async () => /Ya tienes el respaldo/.test(await page.text(A)), 5000), (await page.text(A)).slice(0, 300));
  await shot(A.page, 'a-respaldo-hecho');

  for (const [n, d] of [['A', A], ['B', B]]) check(`${n}: no page errors`, d.pageErrors.length === 0, d.pageErrors);
  await stopWorker();
});
