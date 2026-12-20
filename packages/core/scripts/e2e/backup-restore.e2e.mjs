#!/usr/bin/env node
/* global document, window */
/**
 * E2E: backup → wipe → restore, through the real Electron app and the real
 * Ajustes screens. Synthetic DEMO patients and made-up expedientes only.
 *
 * Scenario (medium-hard on purpose):
 *   1. Two patients from SOME pastes: A has two lab days and a room, B one
 *      lab day. A's name carries an Ñ. A also gets a Manejo med, a listado
 *      problem, a receta, a nota and an indicación: the restore must bring
 *      each one back.
 *   2. Ajustes › Respaldos › Exportar «Todo» → one JSON lands in Downloads.
 *      Then «Respaldar ahora» twice → two DB copies in userData, no JSON in
 *      Downloads. A new patient D is pasted, then the older copy is restored
 *      from «Copias diarias dentro de R+»: D is gone, A and B and their
 *      clinical data match the first export, the pull cursor is 0.
 *   3. Ajustes › Zona de peligro › «Borrar…» › «Borrado completo»: a wrong
 *      confirm word is refused; «BORRAR» wipes and R+ restarts.
 *   4. After the restart: the census is empty. Then a new patient C is
 *      pasted (made after the backup).
 *   5. Importar «Copia completa» with a cut-off (broken) file → refused,
 *      nothing changes. Then the real backup → R+ reloads with A and B and
 *      A's room. A second «Todo» export must hold the same clinical data as
 *      the first (clocks aside): "same data back", checked on the data.
 *   6. Restart again: a third export still matches (it is on disk).
 *
 * Ways it can go wrong (each one is a check below):
 *   Backup
 *     - no file, more than one file, or not the r-plus-backup format
 *     - the file is missing a patient or a lab day
 *   Wipe
 *     - a wrong confirm word still wipes
 *     - «Borrar todo» leaves patients behind (the modal promises
 *       "R+ se reiniciará vacío")
 *   Restore
 *     - a broken file is half-imported or crashes the page
 *     - the confirm step is skipped (restore replaces everything)
 *     - a patient, a lab day or the room does not come back
 *     - restore merges instead of replacing (C, made after the backup, stays)
 *     - the restore lives only in memory and is gone after a restart
 *   Throughout
 *     - an uncaught page error
 *
 * Artifact: e2e-artifacts/backup-restore/<run-id>/ with report.json, the
 * three exports (backup-1-original, backup-2-after-restore,
 * backup-3-after-restart .json, synthetic data) and one screenshot per step.
 * Re-check by hand: diff the three files' "data".
 *
 *   npm run e2e:backup-restore
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  createRun, closeToasts, dismissLearnHub, goArea, onboardLocalOnly, openPatient, pasteAndSave,
  until, visiblePatientCount, waitForBoot,
} from './harness.mjs';
import { fullLabs } from './some-fixtures.mjs';

const A = { exp: '7200001-1', name: 'DEMO MUÑOZ RESPALDO', room: '512' };
const B = { exp: '7200002-2', name: 'DEMO LARA RESPALDO', room: '513' };
const C = { exp: '7200003-3', name: 'DEMO NUEVO POSTERIOR', room: '514' };
const D = { exp: '7200004-4', name: 'DEMO DIARIO POSTERIOR', room: '515' };
const A_DAYS = ['10/03/2026', '12/03/2026'];

const r = createRun('backup-restore');
const { check } = r;

const toast = (page, re, timeout = 8000) =>
  page.locator('.toast', { hasText: re }).first().waitFor({ state: 'visible', timeout }).then(() => true, () => false);

/** Blob downloads (<a download>) would open a native save dialog: save them in the run's Downloads dir instead. */
async function autoSaveDownloads(app) {
  await app.evaluate(({ session, app: a }) => {
    session.defaultSession.on('will-download', (_e, item) => {
      item.setSavePath(a.getPath('downloads') + '/' + item.getFilename());
    });
    // «Borrar todo» calls app.relaunch() then exit: a relaunched copy would run outside Playwright.
    a.relaunch = () => { };
  });
}

async function launch() {
  const s = await r.launch();
  await autoSaveDownloads(s.app);
  return s;
}

async function openAjustes(page, target) {
  await closeToasts(page);
  if (!(await page.locator('#settings-nav').isVisible())) {
    await page.locator('#btn-open-settings').click();
    await page.locator('#settings-nav').waitFor({ state: 'visible', timeout: 8000 });
  }
  await page.locator(`#settings-nav [data-settings-target="${target}"]`).click();
  await page.locator('#' + target).waitFor({ state: 'visible' });
  await page.waitForTimeout(250);
}

async function closeAjustes(page) {
  if (await page.locator('#settings-nav').isVisible()) {
    await page.locator('#btn-settings-dropdown-close').click().catch(() => page.keyboard.press('Escape'));
    await page.locator('#settings-nav').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
}

async function labDays(page, p) {
  await openPatient(page, p);
  await goArea(page, 'lab');
  await page.locator('#lab-inner-labs-btn').click().catch(() => {});
  // Read the days the lab screen shows (its «DÍA» list), not one <select>:
  // the select switches to «hoy / Anterior» when there are no labs today.
  const shown = async () => {
    const text = await page.locator('#appcontent-lab').innerText().catch(() => '');
    return [...new Set(text.match(/\b\d{2}\/\d{2}\/\d{4}\b/g) || [])];
  };
  await until(async () => { const d = await shown(); return A_DAYS.every((x) => d.includes(x)); }, 10000);
  const d = await shown();
  return d;
}

const census = (page) => page.evaluate(() => [...document.querySelectorAll('.p-name')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.getAttribute('title') || e.textContent));

/** Ajustes › Respaldos › Exportar «Todo». Moves the file to the artifact as <tag>.json; returns its text. */
async function exportAll(page, tag) {
  await openAjustes(page, 'settings-accordion-backup-sync');
  await page.locator('#settings-accordion-backup-sync [data-onclick="exportDataBackup"]').click();
  const files = (await until(() => {
    const f = fs.readdirSync(r.downloadsDir).filter((n) => /^R-plus-respaldo-.*\.json$/.test(n));
    return Promise.resolve(f.length ? f : false);
  }, 10000)) || [];
  await closeAjustes(page);
  if (files.length !== 1) return { files, text: '' };
  const dest = path.join(r.artifactDir, `${tag}.json`);
  fs.renameSync(path.join(r.downloadsDir, files[0]), dest);
  return { files, text: fs.readFileSync(dest, 'utf8'), file: dest };
}

/**
 * What "same data back" means: each patient's identity and place, and each
 * lab set's day, hour and text. Fields a restore may fill with defaults
 * (monitoreo, clocks) are left out on purpose.
 */
function clinical(text) {
  const KEEP = ['id', 'nombre', 'registro', 'expediente', 'edad', 'sexo', 'area', 'servicio', 'cuarto', 'cama'];
  try {
    const d = JSON.parse(text).data;
    const patients = d.patients.map((p) => Object.fromEntries(KEEP.filter((k) => k in p).map((k) => [k, p[k]])))
      .sort((x, y) => String(x.id).localeCompare(String(y.id)));
    const labs = Object.fromEntries(Object.keys(d.labHistory || {}).sort().map((id) => [id,
      d.labHistory[id].map((x) => ({ fecha: x.fecha, hora: x.hora, resLabs: x.resLabs }))
        .sort((x, y) => `${x.fecha} ${x.hora}`.localeCompare(`${y.fecha} ${y.hora}`))]));
    // Per-patient clinical maps: only real patient ids, sorted keys.
    const ids = new Set(d.patients.map((p) => String(p.id)));
    const byPatient = (o) => Object.fromEntries(Object.keys(o || {}).filter((k) => ids.has(String(k))).sort().map((k) => [k, o[k]]));
    return JSON.stringify({
      patients, labs,
      notes: byPatient(d.notes),
      indicaciones: byPatient(d.indicaciones),
      medRecetaByPatient: byPatient(d.medRecetaByPatient),
      medPharmProfileByPatient: byPatient(d.medPharmProfileByPatient),
      listadoProblemas: byPatient(d.listadoProblemas),
      vpoByPatient: byPatient(d.vpoByPatient),
    });
  } catch { return null; }
}

/** True when a payload value carries something (not null, "", {}, []). */
const has = (v) => JSON.stringify(v ?? '').replace(/[\s"[\]{}]/g, '').length > 0;

const NOTA_TXT = 'DEMO evolución respaldo estable';
const IND_TXT = 'DEMO OMEPRAZOL 40 MG IV CADA 24 H';
// One SOME receta row, dated today (same shape as feature-hints.e2e.mjs).
const RECETA_TXT = (() => {
  const d = new Date(); const p2 = (n) => String(n).padStart(2, '0');
  return [`${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} 08:10:09 a.m.`, 'MEDICAMENTOS', 'LOSARTAN 50 MG COMPRIMIDO (*)', 'VIA ORAL', '50 MG //', 'CADA 24 HORAS', 'NW'].join('\t');
})();
const PROB_TXT = 'DEMO problema respaldo';
const VPO_TXT = 'DEMO VPO respaldo valoración';
const MANEJO_TXT = 'DEMO ONDANSETRON 8 MG IV C/8H';

/** Header mode switch: 'sala' | 'interconsulta'. */
async function setMode(page, mode) {
  await closeToasts(page);
  // The mode is not what this spec tests: press the header button's own handler.
  await page.locator(`#header-mode-seg button[data-mode="${mode}"]`).evaluate((b) => b.click());
  await page.waitForTimeout(600);
  await closeToasts(page);
}

/** Interconsulta › Clínico › section ('notas' | 'indica' | 'estadoActual'), on patient p (from nota-evolucion.e2e.mjs). */
async function goClinico(page, p, section) {
  await closeToasts(page);
  const board = page.locator('#ic-board-mount');
  if (!(await page.locator('.ic-consult-band').isVisible())) {
    await goArea(page, 'nota');
    await board.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    if (!(await board.isVisible())) {
      await page.locator('.exp-group-pill[data-group="paciente"]').click();
      await page.locator('[data-ic-back-to-board]').click();
    }
    await board.locator('.ic-line__name').first().waitFor({ state: 'visible' });
    await openPatient(page, p);
  }
  await page.locator('.exp-group-pill[data-group="clinico"]').hover({ timeout: 5000 }).catch(() => {});
  await page.locator(`.exp-group-section[data-section="${section}"]`).click();
  await page.locator({ notas: '#btn-gen', indica: '#btn-gen-ind', estadoActual: '#ea-snapshot' }[section]).waitFor({ state: 'visible' });
}

/** Seeds patient A with a Manejo med, a listado problem, a receta, a note and an indicación (synthetic). */
async function seedA(page) {
  await openPatient(page, A);
  await goArea(page, 'nota');
  // Listado de problemas, activos (from listado.e2e.mjs).
  await page.evaluate(() => window.switchInnerTab('listado'));
  const form = page.locator('#listado-form');
  await form.locator('.listado-layout').waitFor({ state: 'visible' });
  await form.locator('[data-seccion-group="activos"] .listado-add-row').click();
  await form.locator('[data-seccion-rows="activos"] .listado-row').first().locator('textarea').fill(PROB_TXT);
  await page.waitForTimeout(300);
  // Receta («Procesar receta», from feature-hints.e2e.mjs).
  await goArea(page, 'med');
  await page.locator('#med-itab-receta').click();
  await page.locator('#med-import-open-btn').click();
  await page.locator('#med-input').fill(RECETA_TXT);
  await page.getByRole('button', { name: 'Procesar receta' }).click();
  const aguaSave = page.locator('.agua-iny-modal [data-save]');
  if (await aguaSave.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) await aguaSave.click();
  const abxCancel = page.locator('[data-abx-dia-modal] button', { hasText: 'Cancelar' });
  if (await abxCancel.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) await abxCancel.click();
  // VPO valoración intro (segment + «Más» toggle, from nube-sync.e2e.mjs).
  await page.evaluate(() => document.getElementById('apptab-nota')?.click());
  await page.waitForTimeout(300);
  await page.evaluate(() => document.getElementById('exp-segment-vpo')?.click());
  await page.waitForTimeout(300);
  await page.locator('details.vpo-more > summary').click();
  await page.locator('[data-vpo-field="valoracionIntro"]').fill(VPO_TXT);
  await page.waitForTimeout(300);
  // Nota de evolución and Indicaciones live in Interconsulta › Clínico.
  await setMode(page, 'interconsulta');
  // Manejo med (Interconsulta › Clínico › Estado actual › «+ Agregar»).
  await goClinico(page, A, 'estadoActual');
  await page.locator('[data-ea-med-add-toggle]').click();
  await page.locator('[data-ea-med-add-text]').fill(MANEJO_TXT);
  await page.locator('[data-ea-med-add-save]').click();
  await page.locator('.ea-med-chips', { hasText: MANEJO_TXT }).first().waitFor({ state: 'visible' });
  await goClinico(page, A, 'notas');
  await page.locator('#note-form [data-oninput-args=\'["evolucion"]\']').fill(NOTA_TXT);
  await goClinico(page, A, 'indica');
  await page.locator('#indica-form [data-oninput-args=\'["medicamentos"]\']').fill(IND_TXT);
  await page.waitForTimeout(500);
  await setMode(page, 'sala');
}

/** First differing path between two clinical() strings, for the report. */
function firstDiff(a, b) {
  if (!a || !b) return { a: !!a, b: !!b };
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  return i >= a.length && i >= b.length ? null : { at: i, original: a.slice(Math.max(0, i - 60), i + 60), now: b.slice(Math.max(0, i - 60), i + 60) };
}

/**
 * A full wipe also erases the local user, so after the restore reload R+ asks
 * «Elige tu @usuario» like a fresh install would. Answer «Cancelar» like a user.
 */
async function skipUserNamePrompt(page) {
  const prompt = page.locator('.cloud-sync-admin-prompt-modal', { hasText: 'Elige tu @usuario' });
  if (await prompt.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) {
    await prompt.getByRole('button', { name: 'Cancelar' }).click();
    await prompt.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
  }
}

async function readyAfterBoot(page) {
  // A full wipe also clears the mode choice: answer onboarding again if asked.
  await onboardLocalOnly(page);
  await waitForBoot(page).catch(() => {});
  await dismissLearnHub(page);
}

await r.finish('Backup → wipe → restore', async () => {
  let { app, page, pageErrors } = await launch();
  await onboardLocalOnly(page);

  // ── 1. Two patients with labs ────────────────────────────────────────────
  await pasteAndSave(page, fullLabs(A, 'Mar 10 2026 8:00AM'));
  await pasteAndSave(page, fullLabs(A, 'Mar 12 2026 8:00AM'));
  await pasteAndSave(page, fullLabs(B, 'Mar 11 2026 8:00AM'));
  await seedA(page);
  await openPatient(page, B);
  const daysBefore = await labDays(page, A);
  check('setup: A has two lab days', A_DAYS.every((d) => daysBefore.includes(d)), daysBefore);
  check('setup: 2 patients in the census', (await visiblePatientCount(page)) === 2, await census(page));
  await r.shot(page, 'before-backup');

  // ── 2. Export «Todo» ─────────────────────────────────────────────────────
  await openAjustes(page, 'settings-accordion-backup-sync');
  await r.shot(page, 'respaldos');
  const toastSeen = toast(page, /Respaldo descargado \(2 pacientes\)/);
  const first = await exportAll(page, 'backup-1-original');
  check('export says "Respaldo descargado (2 pacientes)"', await toastSeen);
  check('one backup file in Downloads', first.files.length === 1 && /^R-plus-respaldo-\d{4}-\d{2}-\d{2}\.json$/.test(first.files[0]), first.files);
  const backupFile = first.file || null;
  let backup = null;
  try { backup = JSON.parse(first.text); } catch { backup = null; }
  const raw = first.text;
  check('backup is r-plus-backup JSON', !!backup && backup.format === 'r-plus-backup', backup && { format: backup.format, version: backup.version });
  check('backup holds both patients', raw.includes(A.exp) && raw.includes(B.exp) && raw.includes('MUÑOZ'));
  const aDates = backup ? JSON.stringify(backup.data && backup.data.labHistory) : '';
  check('backup holds A\'s two lab days', /2026-03-10|10\/03\/2026/.test(aDates) && /2026-03-12|12\/03\/2026/.test(aDates));
  // Seeded clinical data must be in the first export (keyed by A's patient id).
  const dA = backup && backup.data;
  const aId = dA && (dA.patients || []).find((p) => p.registro === A.exp)?.id;
  check('export: A has a non-empty nota', !!aId && has(dA.notes?.[aId]), dA && dA.notes?.[aId]);
  check('export: A has a non-empty indicacion', !!aId && has(dA.indicaciones?.[aId]), dA && dA.indicaciones?.[aId]);
  check('export: A has a non-empty receta (medRecetaByPatient)', !!aId && has(dA.medRecetaByPatient?.[aId]), dA && dA.medRecetaByPatient?.[aId]);
  check('export: A has a non-empty listado de problemas', !!aId && has(dA.listadoProblemas?.[aId]), dA && dA.listadoProblemas?.[aId]);
  check('export: A has the Manejo med', raw.includes(MANEJO_TXT));
  check('export: A has the VPO valoración (vpoByPatient)', !!aId && raw.includes(VPO_TXT) && has(backup?.data?.vpoByPatient?.[aId]));
  check('backup holds B\'s lab day', /2026-03-11|11\/03\/2026/.test(JSON.stringify(backup?.data?.labHistory ?? '')));

  // ── 2b. Auto-respaldo: two DB copies inside R+, no JSON in Downloads ──
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  const copyDir = path.join(userData, 'rplus-clinical-backups');
  const copyName = /^rplus-clinical-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-v\d+\.db$/;
  const copiesOnDisk = () => (fs.existsSync(copyDir) ? fs.readdirSync(copyDir).filter((n) => copyName.test(n)) : []);
  await openAjustes(page, 'settings-accordion-backup-sync');
  for (let i = 0; i < 2; i += 1) {
    const saved = toast(page, /Auto-respaldo generado(?!\. No se pudo)/);
    await page.locator('#settings-accordion-backup-sync [data-onclick="runAutoBackupNow"]').click();
    check(`«Respaldar ahora» #${i + 1} succeeds, copy inside R+ included`, await saved);
    await closeToasts(page);
  }
  await closeAjustes(page);
  const copies = copiesOnDisk();
  check('two daily copies in userData/rplus-clinical-backups', copies.length === 2, copies);
  check('each daily copy is a non-empty file', copies.every((n) => fs.statSync(path.join(copyDir, n)).size > 0));
  const listed = await page.evaluate(() => window.electronAPI.dbDailyBackupList());
  check('the app lists the same two copies, newest first', listed?.ok && listed.copies.length === 2 && listed.copies[0].name > listed.copies[1].name, listed);
  check('no daily JSON lands in Downloads', fs.readdirSync(r.downloadsDir).filter((n) => /^R-plus-auto-respaldo-/.test(n)).length === 0, fs.readdirSync(r.downloadsDir));
  const copyHead = fs.readFileSync(path.join(copyDir, copies[0])).subarray(0, 16).toString('latin1');
  check('the copy has the same protection as the live database', copyHead === fs.readFileSync(path.join(userData, 'rplus-clinical.db')).subarray(0, 16).toString('latin1'));
  await r.shot(page, 'daily-copies');

  // ── 2c. Restore the older daily copy ─────────────────────────────────────
  await pasteAndSave(page, fullLabs(D, 'Mar 21 2026 8:00AM'));
  check('setup: D (made after the copies) is in the census', (await census(page)).some((t) => t.includes(D.exp)));
  await page.evaluate(() => globalThis.localStorage.setItem('rpc-cloud-sync-revision', '77'));
  await openAjustes(page, 'settings-accordion-backup-sync');
  const rows = page.locator('#settings-daily-copies .settings-card');
  await rows.first().waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
  const rowText = await rows.allInnerTexts();
  check('Respaldos lists the two copies with date and time', rowText.length === 2 && rowText.every((t) => /\d{4}.*\d{1,2}:\d{2}/.test(t)), rowText);
  await page.locator('#settings-daily-copies-label').scrollIntoViewIfNeeded();
  await r.shot(page, 'daily-copies-list');
  const oldest = listed?.copies?.[1]?.name;
  await rows.nth(1).locator('[data-onclick="restoreDailyCopyPrompt"]').click();
  const ok = page.locator('[data-wb-confirm-ok]');
  check('the copy restore asks to confirm', await ok.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false));
  const askText = await page.locator('.modal-backdrop.open, [role="dialog"]', { has: ok }).first().innerText().catch(() => '');
  check('the confirm names the copy time and says later changes are lost', /Restaurar la copia del/.test(askText) && /se pierde/.test(askText), askText.slice(0, 240));
  await r.shot(page, 'daily-restore-confirm');
  const dailyReload = page.waitForEvent('load', { timeout: 20000 }).then(() => true, () => false);
  await ok.click();
  check('the copy restore reloads the window', await dailyReload);
  await waitForBoot(page).catch(() => {});
  await dismissLearnHub(page);
  await closeAjustes(page);
  await skipUserNamePrompt(page);
  await page.locator('.p-name').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  await r.shot(page, 'after-daily-restore');
  const afterDaily = await census(page);
  check('after the copy restore: A and B are there, D is gone', afterDaily.length === 2 && afterDaily.some((t) => t.includes(A.exp)) && afterDaily.some((t) => t.includes(B.exp)) && !afterDaily.some((t) => t.includes(D.exp)), afterDaily);
  const cursor = await page.evaluate((k) => ({ s: globalThis.sessionStorage.getItem(k), l: globalThis.localStorage.getItem(k) }), 'rpc-cloud-sync-revision');
  check('the restore asks Nube for the whole room (cursor 0)', cursor.l !== '77' && (cursor.s ?? '0') === '0', cursor);
  check('the restored copy is still listed', !!oldest && (await page.evaluate(() => window.electronAPI.dbDailyBackupList())).copies.some((c) => c.name === oldest));
  const dailyExport = await exportAll(page, 'backup-1b-after-daily-restore');
  check('the Manejo med is there after the copy restore', dailyExport.text.includes(MANEJO_TXT));
  check('after the copy restore the export matches the first one', !!clinical(raw) && clinical(dailyExport.text) === clinical(raw), firstDiff(clinical(raw), clinical(dailyExport.text)));
  check('no page errors around the copy restore', pageErrors.length === 0, pageErrors);

  // ── 3. Wipe ──────────────────────────────────────────────────────────────
  await openAjustes(page, 'settings-accordion-danger');
  await page.locator('#settings-accordion-danger [data-onclick="openWipeDataModal"]').click();
  await page.locator('#rpc-wipe-modal [data-onclick="wipeAllConfirmed"]').click();
  const word = page.locator('#rpc-wipe-full-input');
  await word.waitFor({ state: 'visible' });
  await word.fill('BORRA');
  await page.locator('#rpc-wipe-modal [data-wipe-action="full-exec"]').click();
  const err = page.locator('#rpc-wipe-full-error');
  check('a wrong confirm word is refused', await err.isVisible() && /BORRAR/.test(await err.innerText()));
  check('nothing was wiped by the wrong word', (await page.evaluate(() => Object.keys(globalThis.localStorage).filter((k) => k.startsWith('rpc-')).length)) > 0);
  await r.shot(page, 'wipe-confirm');
  await word.fill('BORRAR');
  const closed = app.waitForEvent('close', { timeout: 20000 }).then(() => true, () => false);
  await page.locator('#rpc-wipe-modal [data-wipe-action="full-exec"]').click();
  check('«Borrar todo» ends the app for a restart', await closed);
  check('no page errors before the wipe', pageErrors.length === 0, pageErrors);

  // ── 4. After the wipe ────────────────────────────────────────────────────
  ({ app, page, pageErrors } = await launch());
  await readyAfterBoot(page);
  await page.waitForTimeout(1000);
  await r.shot(page, 'after-wipe');
  const afterWipe = await census(page);
  // Main erases rplus-clinical.db (db:wipe-local-and-relaunch); before 2026-12-08 A and B came back here.
  check('after «Borrar todo» the census is empty', afterWipe.length === 0, afterWipe);
  check('«Borrar todo» also removes the daily copies', !fs.existsSync(copyDir));
  // A patient made after the backup: a full restore replaces, so C must be gone after it.
  // This also keeps the restore checks honest if the wipe ever leaves A and B behind again.
  await pasteAndSave(page, fullLabs(C, 'Mar 20 2026 8:00AM'));
  check('C (made after the backup) is in the census', (await census(page)).some((t) => t.includes(C.exp)));

  // ── 5. Restore ───────────────────────────────────────────────────────────
  const brokenFile = path.join(r.downloadsDir, 'cortado.json');
  fs.writeFileSync(brokenFile, raw.slice(0, Math.floor(raw.length / 2)));
  const importFrom = async (file) => {
    await openAjustes(page, 'settings-accordion-backup-sync');
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser', { timeout: 8000 }),
      page.locator('#settings-accordion-backup-sync [data-onclick="triggerImportBackup"]').click(),
    ]);
    await chooser.setFiles(file);
  };
  const before = await census(page);
  await importFrom(brokenFile);
  await page.waitForTimeout(1500);
  const okBtn = page.locator('[data-wb-confirm-ok]');
  const brokenAsked = await okBtn.isVisible();
  if (brokenAsked) await page.keyboard.press('Escape');
  const errText = (await page.locator('.toast').allInnerTexts()).join(' | ');
  await r.shot(page, 'broken-file');
  check('a cut-off backup file is refused before any confirm', !brokenAsked && /error|inválid|no se pudo|no es/i.test(errText), errText);
  await closeAjustes(page);
  check('the refused file changed nothing', JSON.stringify(await census(page)) === JSON.stringify(before));

  if (backupFile) {
    // Files made before 8.6.5 carry who exported them: here, a colleague.
    const identityOf = () => page.evaluate(() => {
      const st = JSON.parse(window.localStorage.getItem('rpc-settings') || '{}');
      return { clientId: st.clientId, id: st.clinicalUserId, user: st.clinicalUsername, name: st.clinicalDisplayName };
    });
    const colleague = { clientId: 'pc-colega', clinicalUserId: 'id-colega', clinicalUsername: 'colega', clinicalDisplayName: 'Dra. Colega' };
    const parsed = JSON.parse(raw);
    check('the backup file does not say who made it', !Object.keys(parsed.data.settings || {}).some((k) => k === 'clientId' || k.startsWith('clinical')), Object.keys(parsed.data.settings || {}));
    const colleagueFile = path.join(r.downloadsDir, 'respaldo-colega.json');
    fs.writeFileSync(colleagueFile, JSON.stringify({ ...parsed, data: { ...parsed.data, settings: { ...parsed.data.settings, ...colleague } } }));
    const me = await identityOf();
    await importFrom(colleagueFile);
    check('restore asks to confirm (it replaces local data)', await okBtn.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false));
    const confirmText = await page.locator('.modal-backdrop.open, [role="dialog"]', { has: okBtn }).first().innerText().catch(() => '');
    check('the confirm says it replaces everything', /reemplaza/i.test(confirmText), confirmText.slice(0, 200));
    await r.shot(page, 'restore-confirm');
    const reloaded = page.waitForEvent('load', { timeout: 20000 }).then(() => true, () => false);
    await okBtn.click();
    check('restore reloads the window', await reloaded);
    await waitForBoot(page).catch(() => {});
    await dismissLearnHub(page);
    await closeAjustes(page);
    await skipUserNamePrompt(page);
    await page.locator('.p-name').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
    await r.shot(page, 'restored');
    const meAfter = await identityOf();
    check('restoring a colleague\'s backup keeps this computer\'s own user', !JSON.stringify(meAfter).toLowerCase().includes('colega') && (!me.id || meAfter.id === me.id), { me, meAfter });
    const restored = await census(page);
    check('both patients are back', restored.some((t) => t.includes(A.exp)) && restored.some((t) => t.includes(B.exp)), restored);
    check('restore replaces: C (not in the backup) is gone', restored.length === 2 && !restored.some((t) => t.includes(C.exp)), restored);
    await openPatient(page, A);
    check('A\'s room 512 is back', (await page.evaluate(() => document.body.innerText)).includes(A.room));
    await page.evaluate(() => document.getElementById('apptab-nota')?.click());
    await page.waitForTimeout(300);
    await page.evaluate(() => document.getElementById('exp-segment-vpo')?.click());
    await page.waitForTimeout(300);
    await page.locator('details.vpo-more > summary').click();
    const vpoBack = await page.locator('[data-vpo-field="valoracionIntro"]').inputValue().catch(() => '');
    check('A\'s VPO valoración is back after restore', vpoBack === VPO_TXT, vpoBack);
    const restoredDays = await labDays(page, A);
    check('A\'s two lab days are back after restore', A_DAYS.every((d) => restoredDays.includes(d)), restoredDays);
    // Same data back: export again and compare the clinical content with the original file.
    const again = await exportAll(page, 'backup-2-after-restore');
    check('the Manejo med is back after restore', again.text.includes(MANEJO_TXT));
    check('the VPO valoración is in the export after restore', again.text.includes(VPO_TXT));
    check('a new export after restore holds the same clinical data', !!clinical(raw) && clinical(again.text) === clinical(raw), firstDiff(clinical(raw), clinical(again.text)));
  }
  check('no page errors after the wipe', pageErrors.length === 0, pageErrors);
  await app.close();

  // ── 6. Restart: restored data is on disk ─────────────────────────────────
  ({ app, page, pageErrors } = await launch());
  await readyAfterBoot(page);
  await skipUserNamePrompt(page);
  await page.locator('.p-name').first().waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
  const final = await census(page);
  await r.shot(page, 'restarted');
  check('restored patients survive a restart, C stays gone', final.length === 2 && !final.some((t) => t.includes(C.exp)), final);
  const third = await exportAll(page, 'backup-3-after-restart');
  check('the Manejo med survives a restart', third.text.includes(MANEJO_TXT));
  check('after a restart the export still matches the original', !!clinical(raw) && clinical(third.text) === clinical(raw), firstDiff(clinical(raw), clinical(third.text)));
  check('no page errors after the last restart', pageErrors.length === 0, pageErrors);
  await app.close();
});
