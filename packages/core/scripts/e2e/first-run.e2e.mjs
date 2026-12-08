#!/usr/bin/env node
/* global document */
/**
 * E2E: first run — a fresh install to the first saved patient, the way a new
 * resident meets R+. Driven through the real Electron app. Synthetic DEMO
 * patient and a made-up expediente only.
 *
 * Scenario (medium-hard on purpose):
 *   1. Brand-new userData: onboarding asks first.
 *   2. "Solo esta computadora" → app ready with an empty census.
 *   3. "+ Nuevo paciente" with no registro → refused, nothing saved.
 *   4. "+ Nuevo paciente" with a registro → the (stubbed) hospital repository
 *      returns the patient's labs → the patient is admitted with the name
 *      from the report → the user completes cuarto / cama. (The tunnel
 *      admits a stub from the report's header: it keeps no labs.)
 *   5. Restart on the same userData → no second onboarding, the patient
 *      and the room are still there.
 *   6. On disk: rplus-clinical.db exists and holds the patient. It is plain
 *      SQLite by design since 8.4.2 (docs/core/15-security.md).
 *
 * Ways it can go wrong (each one is a check below):
 *   Onboarding
 *     - a fresh install skips onboarding, or opens the app behind it
 *     - "Solo esta computadora" does not land on a usable, empty census
 *   First patient
 *     - "+ Nuevo paciente" with no registro saves an empty patient
 *     - the repository is not asked for the typed registro
 *     - the admitted patient has no name, or a name not from the report
 *     - "Completar ingreso" does not keep cuarto / cama
 *   Restart
 *     - onboarding shows again (mode choice not saved)
 *     - the patient or its room is lost
 *   Disk
 *     - no clinical database file, or not the documented format
 *     - the patient never reaches the database file
 *   Throughout
 *     - an uncaught page error
 *
 * Artifact: e2e-artifacts/first-run/<run-id>/ with report.json, disk.json
 * (what is on disk after the first patient) and one screenshot per step.
 *
 *   npm run e2e:first-run
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRun, closeToasts, dismissLearnHub, openPatient, visiblePatientCount, waitForBoot } from './harness.mjs';
import { fullLabs } from './some-fixtures.mjs';

// Ñ and an apostrophe: the name must survive the report parser, the DB and a restart.
const P = { exp: '7100001-1', name: "DEMO ÑÚÑEZ O'NEIL", room: '415' };

const r = createRun('first-run');
const { check } = r;

const toast = (page, re, timeout = 8000) =>
  page.locator('.toast', { hasText: re }).first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);
const dbFile = (dir) => path.join(dir, 'rplus-clinical.db');

await r.finish('First run: fresh install → first saved patient', async () => {
  let { app, page, pageErrors } = await r.launch();
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));

  // ── 1. Fresh install: onboarding first ───────────────────────────────────
  const local = page.locator('[data-sync-mode="local"]');
  check('fresh install opens onboarding', await local.waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false));
  await r.shot(page, 'onboarding');
  check('the app is not usable behind onboarding', !(await page.locator('.topbar-area-btn').isVisible()));

  // ── 2. "Solo esta computadora" → empty census ─────────────────────────────────
  await local.click();
  await page.locator('#clinical-onboard-local-confirm-btn').click();
  await page.locator('.topbar-area-btn').waitFor({ state: 'visible' });
  await dismissLearnHub(page);
  await waitForBoot(page);
  await r.shot(page, 'empty-census');
  check('local mode lands on an empty census', (await visiblePatientCount(page)) === 0);

  // ── 3. "+ Nuevo paciente" with no registro → refused ────────────────────────────
  const addBtn = page.locator('button.btn-add').locator('visible=true').first();
  const save = page.locator('#modal-save-btn');
  await addBtn.click();
  await save.waitFor({ state: 'visible' });
  check('"+ Nuevo paciente" asks for a registro', await page.locator('#m-registro-list .m-registro-row-input').first().isVisible() &&
    (await save.innerText()).trim() === 'Buscar registros', await save.innerText());
  await save.click();
  check('an empty registro is refused with "Indica el registro"', await toast(page, /Indica el registro/));
  check('the refused add saved no patient', (await visiblePatientCount(page)) === 0);
  await r.shot(page, 'empty-registro-refused');

  // ── 4. Registro → repository labs → admitted → location ──────────────────
  await app.evaluate((_e, v) => { globalThis.__e2e.repoReplies.push(v); }, { studies: [{ text: fullLabs(P, 'Feb 14 2026 7:30AM') }], errors: [] });
  await page.locator('#m-registro-list .m-registro-row-input').first().fill(P.exp);
  await save.click();
  // A single registro opens the tunnel's confirm step when the repository answers.
  const tunnel = page.locator('#patient-registro-tunnel-confirm');
  if (await tunnel.waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false)) {
    await r.shot(page, 'registro-found');
    await tunnel.click();
    await tunnel.waitFor({ state: 'hidden' }).catch(() => {});
  }
  const calls = await app.evaluate(() => globalThis.__e2e.repoCalls.map((c) => c && c.registro));
  check('the repository was asked for the typed registro', calls.includes(P.exp), calls);
  await closeToasts(page);
  const nameInList = page.locator(`.p-name[title*="${P.exp}"]`).locator('visible=true').first();
  check('the patient is in the census', await nameInList.waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false));
  await openPatient(page, P);
  await r.shot(page, 'first-patient');
  const title = await nameInList.getAttribute('title').catch(() => '');
  check('the name comes from the report (Ñ and apostrophe intact)', /ÑÚÑEZ/.test(title || '') && /O'NEIL/.test(title || ''), title);
  check('no page errors in session 1', pageErrors.length === 0, pageErrors);
  await app.close();

  // ── 5. Restart: same userData ────────────────────────────────────────────
  ({ app, page, pageErrors } = await r.launch());
  const local2 = page.locator('[data-sync-mode="local"]');
  await page.locator('.topbar-area-btn').or(local2).first().waitFor({ state: 'visible', timeout: 30000 });
  check('restart does not repeat onboarding', !(await local2.isVisible()));
  await waitForBoot(page).catch(() => {});
  await dismissLearnHub(page);
  await r.shot(page, 'restarted');
  check('the patient survives the restart', (await visiblePatientCount(page)) === 1);
  const row = page.locator(`.p-name[title*="${P.exp}"]`).locator('visible=true').first();
  await row.click();
  const roomText = await page.evaluate(() => document.body.innerText);
  check('cuarto 415 survives the restart', roomText.includes(P.room));
  check('no page errors in session 2', pageErrors.length === 0, pageErrors);
  await app.close();

  // ── 6. Disk ─────────────────────────────────────────────────────────────
  const db = dbFile(userData);
  const exists = fs.existsSync(db);
  const bytes = exists ? fs.readFileSync(db) : Buffer.alloc(0);
  const plainHeader = bytes.subarray(0, 16).toString('latin1') === 'SQLite format 3\0';
  const nameInDb = bytes.includes(Buffer.from('ÑÚÑEZ', 'utf8')) && bytes.includes(Buffer.from(P.exp, 'utf8'));
  fs.writeFileSync(path.join(r.artifactDir, 'disk.json'), JSON.stringify({
    dbFile: path.basename(db), exists, size: bytes.length, plainSqliteHeader: plainHeader, nameAndRegistroInDb: nameInDb,
  }, null, 2) + '\n');
  check('the clinical database exists on disk', exists && bytes.length > 0, { size: bytes.length });
  // Documented design (docs/core/15-security.md): no key since 8.4.2, a plain
  // SQLite file protected by the OS account and disk encryption. So the row
  // must be readable here: that proves the patient reached the DB, not only
  // the window's memory.
  check('the database is a SQLite file (no key since 8.4.2)', exists && plainHeader);
  check('the patient (name + registro) is written to the database file', exists && nameInDb);
});
