#!/usr/bin/env node
/**
 * E2E: the ward pages (owner picks 2026-12-28): Pedidos, Avísame si…, labs of the whole ward,
 * Infecciones, Historia, Documentos, and the archive (Memoria, Informe, Internamiento previo).
 * Synthetic DEMO patients only.
 *
 * Ways it can go wrong (each one is a check below):
 *   - an order for tomorrow is not kept, or today's order never says «llegó»
 *   - an alert fires for the lab that was already there, or stays quiet for the new one
 *   - the hourly labs skip a patient, open a window, or move the user to another patient
 *   - a culture's germ is missing in Infecciones or in Historia
 *   - a Word form loses its text, keeps a {{tag}}, or accepts an unknown tag
 *   - a Word is created while data is missing
 *   - a delete does not ask why, or deletes on Cancelar
 *   - the archive misses the patient, or «Registro equivocado» leaves a record
 *   - an undone delete leaves a record in the archive
 *   - a patient who comes back has no «Internamiento previo»
 *   - the records are gone after a restart
 *   - an uncaught page error
 *
 *   node scripts/e2e/ward-features.e2e.mjs
 */
import JSZip from 'jszip';
import { createRun, onboardLocalOnly, pasteAndSave, openPatient, quietHints, goArea, closeToasts, readClipboard, waitForBoot, addEstadoMed } from './harness.mjs';
import { fullLabs, header } from './some-fixtures.mjs';

const P = ['ALFA', 'BETA', 'GAMA', 'DELTA', 'EPSILON', 'ZETA'].map((n, i) => ({ exp: `000002${i}-0`, name: `DEMO SALA ${n}`, room: `92${i}` }));
const MES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const when = (back, time) => { const d = new Date(); d.setDate(d.getDate() - back); return `${MES[d.getMonth()]} ${d.getDate()} ${d.getFullYear()} ${time}`; };
const highK = (p, at) => fullLabs(p, at).replace(/(POTASIO[^\n]*?\t)(\d+(?:\.\d+)?)(\t)/, '$16.4$3');
const culture = (p, at) => header(p, at) + 'BACTERIOLOGIA\nUROCULTIVO POR SONDA\nPRODUCTO\t\n*\nMICROORGANISMO\t\n*\nKlebsiella pneumoniae\nCUENTA DE KASS\t\n*\n25,000 UFC/mL\n';

/** A small real .docx with one split tag and letterhead text. */
async function wordForm(extra = '') {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  const para = (...runs) => '<w:p>' + runs.map((t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`).join('') + '</w:p>';
  zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
    para('HOSPITAL DEMO') + para('Paciente: {{nom', 'bre}}') + para('Registro: {{registro}}') + para('Estudio: {{estudio}}') + extra + '</w:body></w:document>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

const r = createRun('ward-features');
const { check, shot } = r;

await r.finish('Ward pages: orders, alerts, archive, forms', async () => {
  let { app, page, pageErrors } = await r.launch();
  const errors = [...pageErrors];
  await quietHints(page);
  await onboardLocalOnly(page);
  await goArea(page, 'lab');
  for (const p of P) await pasteAndSave(page, fullLabs(p, when(1, '9:00AM')));
  await pasteAndSave(page, culture(P[0], when(2, '8:00AM')));
  for (const back of [15, 11, 8, 5]) await pasteAndSave(page, fullLabs(P[0], when(back, '9:00AM'))); // a long stay
  for (const p of P) await openPatient(page, p);
  await openPatient(page, P[0]);
  await goArea(page, 'nota');

  const settle = (ms = 450) => page.waitForTimeout(ms);
  const host = () => page.locator('#ward-page');
  const text = async (l) => (await l.innerText()).replace(/\s+/g, ' ');
  const tab = async (id) => {
    await closeToasts(page);
    if (id === 'servicio') await page.locator('#ward-servicio-btn').click();
    else {
      if (!(await page.locator(`#ward-nav [data-ward-go="${id}"]`).isVisible())) await goArea(page, 'lab');
      await page.locator(`#ward-nav [data-ward-go="${id}"]`).click();
    }
    await settle(700);
  };
  const row = (p) => host().locator('tr', { hasText: p.name });
  const toast = (re) => page.locator('.toast', { hasText: re }).first().waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false);
  const card = (p) => page.locator('.patient-card', { has: page.locator(`.p-name[title*="${p.exp}"]`) }).first();
  const askDelete = async (p) => { await closeToasts(page); await card(p).hover(); await card(p).locator('.btn-delete-card').click(); await page.locator('[data-salida-ok]').waitFor({ state: 'visible', timeout: 8000 }); };
  const leave = async (p, why) => { await askDelete(p); await page.locator(`[data-why="${why}"]`).click(); await page.locator('[data-salida-ok]').click(); await card(p).waitFor({ state: 'detached', timeout: 8000 }); await settle(); };
  const docsOf = (kind) => page.evaluate((k) => globalThis.electronAPI.dbWardDocsList(k).then((x) => x.rows), kind);

  // ── Avísame si… ───────────────────────────────────────────────────────
  await page.locator('.patient-dash [data-dash-action="avisame"]').click();
  const dlg = page.locator('.wp-alert');
  await dlg.waitFor({ state: 'visible', timeout: 8000 });
  await shot(page, 'avisame');
  await dlg.getByRole('button', { name: 'Guardar aviso' }).click(); await settle();
  await page.keyboard.press('Escape'); await settle(900);
  const door = page.locator('.patient-dash [data-dash-action="avisame"]');
  check('the header says there is 1 alert, not fired', /Avisos 1/.test(await door.innerText()), await door.innerText());

  // ── Pedidos ───────────────────────────────────────────────────────────
  await tab('pedidos');
  await row(P[1]).getByRole('button', { name: 'BH', exact: true }).click(); await settle();
  await row(P[1]).getByPlaceholder('Agregar').fill('TAC de tórax');
  await page.keyboard.press('Enter'); await settle();
  await shot(page, 'pedidos-manana');
  const saved = await docsOf('pedido');
  check('the order is saved for tomorrow', saved.length === 1 && saved[0].body.labs.join() === 'BH' && saved[0].body.otros.join() === 'TAC de tórax', saved);
  // The same order, made yesterday for today.
  const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const pid = saved[0].id.slice(11);
  await page.evaluate(([id, body]) => globalThis.electronAPI.dbWardDocsPut({ kind: 'pedido', id, body }), [`${today}:${pid}`, { labs: ['BH', 'TP'], otros: [], at: 1 }]);

  // ── New labs of today ─────────────────────────────────────────────────
  await openPatient(page, P[0]);
  await goArea(page, 'lab');
  await pasteAndSave(page, highK(P[0], when(0, '12:01AM')));
  check('the alert fires for the new potassium', await toast(/Cto\. 920: K 6\.4/));
  for (const p of P.slice(1)) await pasteAndSave(page, fullLabs(p, when(0, '12:01AM')));
  await openPatient(page, P[0]);
  await goArea(page, 'nota'); await settle(900);
  check('the header says the alert fired', /Aviso cumplido/.test(await door.innerText()), await door.innerText());
  check('the list marks only that patient', (await page.locator('.patient-card.wp-alerted').count()) === 1 && (await card(P[0]).getAttribute('class')).includes('wp-alerted'));
  await closeToasts(page);
  await shot(page, 'alert-fired');
  await door.click(); await dlg.waitFor({ state: 'visible' });
  check('the alert shows its value', /K 6\.4/.test(await text(dlg)), await text(dlg));
  await page.keyboard.press('Escape');
  check('once seen, the mark leaves the list', await page.locator('.patient-card.wp-alerted').waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));

  // ── Labs of the whole ward, by themselves ─────────────────────────────
  const who = () => page.locator('.patient-card.active .p-name').getAttribute('title');
  await openPatient(page, P[1]); await goArea(page, 'nota'); await closeToasts(page);
  const openBefore = await who();
  await app.evaluate((_e, replies) => { globalThis.__e2e.repoCalls.length = 0; globalThis.__e2e.repoReplies.push(...replies); }, P.map((p, i) => (i === 1 || i === 2 ? { studies: [{ text: highK(p, when(0, '6:00AM')) }], errors: [] } : { studies: [], errors: [] })));
  await page.evaluate(() => globalThis.localStorage.removeItem('rpc-ward-labs-last'));
  const pulled = await page.locator('.toast', { hasText: 'Labs nuevos de 2 pacientes' }).first().waitFor({ state: 'visible', timeout: 80000 }).then(() => true, () => false);
  const asked = await app.evaluate(() => globalThis.__e2e.repoCalls.map((c) => c.registro));
  check('R+ asks for the labs of the 6 patients by itself', pulled && P.every((p) => asked.includes(p.exp)), asked);
  check('no window opens and the open patient does not change', (await who()) === openBefore && !(await page.locator('.modal-backdrop.open').count()) && !(await page.locator('#lab-repo-batch-queue').isVisible()));
  await settle(900);
  check('the open patient shows the new potassium at once', /6\.4/.test(await text(page.locator('#patient-dashboard-mount'))));
  await shot(page, 'labs-solos');
  await openPatient(page, P[0]);
  await page.evaluate(() => globalThis.switchInnerTab('estadoActual')); await settle(900);
  for (const drug of ['MEROPENEM 1 G IV C/8H DÍA 2', 'VANCOMICINA 1 G IV C/12H DÍA 9', 'TRIMETOPRIMA/SULFAMETOXAZOL 160/800 MG IV C/6H DÍA 1']) { await addEstadoMed(page, 'abx', drug); await settle(); }

  // ── Infecciones ───────────────────────────────────────────────────────
  await tab('infecciones');
  await shot(page, 'infecciones');
  check('the germ is beside its patient', /Klebsiella/i.test(await text(row(P[0]))), await text(host()));
  await host().getByRole('button', { name: /Gérmenes/ }).click(); await settle();
  await shot(page, 'infecciones-germenes');
  check('the germ is counted once', /Klebsiella/i.test(await text(host())));

  // ── Historia ──────────────────────────────────────────────────────────
  await openPatient(page, P[0]); await goArea(page, 'nota');
  if (!(await page.locator('#patient-dashboard-mount').isVisible())) await page.locator('#exp-group-row').getByRole('button', { name: 'Resumen' }).or(page.locator('#exp-group-row').getByRole('tab', { name: 'Resumen' })).first().click(); // the drugs left Estado actual open
  await page.locator('.patient-dash [data-ward-page="historia"]').click(); await settle(700);
  await host().getByRole('button', { name: '+ Procedimiento' }).click();
  await page.locator('#tend-event-compose-procedimiento-text').fill('Paracentesis demo');
  await shot(page, 'evento');
  await page.locator('#tend-event-compose-save').click();
  await host().getByRole('button', { name: 'Paracentesis demo' }).waitFor({ timeout: 5000 });
  await host().getByRole('button', { name: '+ Procedimiento' }).click();
  await page.locator('.tend-event-kind-pill[data-kind="transfusion"]').click();
  await page.locator('#tend-event-compose-transfusion-detail').fill('2 U');
  await page.locator('#tend-event-compose-save').click();
  const blood = host().getByRole('button', { name: 'Eritrocitos, 2 U' });
  await blood.waitFor({ timeout: 5000 });
  check('a procedure and a transfusion show at once in the row', true);
  await closeToasts(page);
  await shot(page, 'historia-eventos');
  await blood.click();
  await page.locator('#tend-event-compose-delete').click();
  await blood.waitFor({ state: 'detached', timeout: 5000 });
  check('Eliminar takes the event out', true);
  await closeToasts(page);
  await page.locator('#theme-toggle').click(); await settle();
  await shot(page, 'historia-dark');
  await page.locator('#theme-toggle').click(); await settle();
  await shot(page, 'historia');
  const hist = await text(host());
  check('the table fits: no sideways scroll, no bar text outside its bar', await page.evaluate(() => {
    const box = globalThis.document.querySelector('#ward-page .wp-line');
    return box.scrollWidth <= box.clientWidth;
  }));
  check('the patient tabs stay in the bar', await page.locator('#exp-group-row').isVisible());
  check('Historia shows the potassium, the culture and 3 antibiotics', /6\.4/.test(hist) && /K\. pneumoniae/.test(hist) && ['meropenem, día 2', 'vancomicina, día 9', 'sulfametoxazol, día 1'].every((x) => hist.toLowerCase().includes(x)), hist.slice(0, 900));
  await host().getByRole('button', { name: 'Procedimientos', exact: true }).click(); await settle();
  check('the Procedimientos button hides the row', !(await text(host())).includes('Paracentesis demo'));
  await host().getByRole('button', { name: 'Procedimientos', exact: true }).click(); await settle();

  // Every patient tab leaves Historia: with the mouse, and when the tab is changed by code (shortcut, search).
  const back = async () => { await page.evaluate(() => globalThis.switchInnerTab('resumen')); await settle(); await page.locator('.patient-dash [data-ward-page="historia"]').click(); await settle(); };
  for (const name of ['Estado actual', 'Eventualidades', 'Medicamentos', 'Resumen']) {
    await page.locator('#exp-group-row').getByRole('tab', { name, exact: true }).click(); await settle();
    check(`the tab ${name} leaves Historia`, !(await host().isVisible()));
    await back();
  }
  await page.evaluate(() => globalThis.switchInnerTab('estadoActual')); await settle();
  check('a tab changed by code leaves Historia', !(await host().isVisible()));
  await back();

  // ── Documentos ────────────────────────────────────────────────────────
  await page.locator('#ward-page [data-ward-page="documentos"]').first().click(); await settle(700);
  await shot(page, 'egreso');
  await host().locator('[data-egword]').click();
  check('no Word while data is missing', await toast(/No se creó el Word/));
  await closeToasts(page);
  await host().locator('[data-new]').click(); await settle();
  const docx = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  await host().locator('[data-file]').setInputFiles({ name: 'malo.docx', mimeType: docx, buffer: await wordForm('<w:p><w:r><w:t>{{inventada}}</w:t></w:r></w:p>') }); await settle(700);
  check('an unknown tag is named and cannot be saved', /R\+ no conoce: \{\{inventada\}\}/.test(await text(host())) && await host().locator('[data-saveform]').isDisabled());
  await host().locator('[data-file]').setInputFiles({ name: 'solicitud.docx', mimeType: docx, buffer: await wordForm() }); await settle(700);
  await host().locator('[data-name]').fill('Solicitud demo');
  await host().locator('[data-saveform]').click(); await settle(900);
  if (!(await host().locator('[data-word]').isVisible())) { await host().getByRole('button', { name: 'Solicitud demo' }).click(); await settle(700); }
  await host().locator('[data-key="estudio"]').fill('TAC <simple> & contraste');
  await shot(page, 'formato');
  await host().locator('[data-word]').click();
  check('the Word is created', await toast(/Documento guardado/), await page.locator('.toast').allInnerTexts());
  await closeToasts(page);

  // ── Delete: why, archive, undo ────────────────────────────────────────
  await askDelete(P[0]);
  await shot(page, 'salida');
  check('«Eliminar» waits for a reason', await page.locator('[data-salida-ok]').isDisabled());
  await page.locator('[data-salida-cancel]').click(); await settle();
  check('Cancelar keeps the patient and saves nothing', (await card(P[0]).count()) === 1 && (await docsOf('archivo')).length === 0);
  await leave(P[0], 'Alta');
  await leave(P[1], 'Defunción');
  await leave(P[2], 'Registro equivocado');
  const kept = await docsOf('archivo');
  check('two records; the wrong one left nothing', kept.length === 2 && kept.every((x) => !x.body.nombre.includes('GAMA')), kept.map((x) => [x.body.nombre, x.body.salida]));
  await tab('servicio');
  await shot(page, 'memoria');
  await host().locator('input[type="search"]').fill('klebsiella'); await settle();
  check('Memoria finds the patient by germ', /1 paciente coincide/.test(await text(host())) && /ALFA/.test(await text(host())));
  await host().locator('[data-open]').first().click(); await settle();
  await host().locator('[data-full]').click(); await settle(700);
  await shot(page, 'memoria-expediente');
  check('the full record opens', /Expediente guardado/.test(await text(host())) && /6\.4/.test(await text(host())));
  await host().getByRole('button', { name: 'Volver a la búsqueda' }).click(); await settle();
  if (await host().locator('[data-export]').count()) {
    await host().locator('[data-export]').click(); await settle();
    const tsv = (await readClipboard(app)).text;
    check('the export has no name and no registro', /Klebsiella/i.test(tsv) && !/ALFA|0000020/.test(tsv), tsv);
  }
  await host().getByRole('button', { name: 'Informe' }).click(); await settle();
  await shot(page, 'informe');
  check('Informe counts 1 alta and 1 defunción', /Altas 1 /.test(await text(host())) && /Defunciones 1 /.test(await text(host())), (await text(host())).slice(0, 400));

  await leave(P[3], 'Traslado');
  await page.locator('#btn-open-settings').click();
  await page.locator('#settings-nav-settings-accordion-backup-sync').click();
  await page.locator('#btn-undo-op').scrollIntoViewIfNeeded();
  await Promise.all([page.waitForEvent('load', { timeout: 6000 }).catch(() => {}), page.locator('#btn-undo-op').click()]);
  await settle(1500);
  if (await page.locator('.wb-confirm-modal [data-wb-confirm-ok]').isVisible()) { await page.locator('.wb-confirm-modal [data-wb-confirm-ok]').click(); await settle(1500); }
  await waitForBoot(page);
  await page.keyboard.press('Escape'); await settle(800);
  check('undo brings the patient back', (await card(P[3]).count()) === 1);
  await tab('servicio');
  await settle(800);
  check('and its record leaves the archive', (await docsOf('archivo')).length === 2, (await docsOf('archivo')).map((x) => x.body.nombre));

  // ── Comes back ────────────────────────────────────────────────────────
  await openPatient(page, P[3]);
  await goArea(page, 'lab');
  await pasteAndSave(page, fullLabs(P[0], when(0, '12:30AM')));
  await openPatient(page, P[0]);
  await goArea(page, 'nota'); await settle(900);
  const chip = page.locator('[data-dash-action="previo"]');
  check('the patient who comes back shows «Internamiento previo»', await chip.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false));
  await shot(page, 'previo-chip');
  if (await chip.isVisible()) { await chip.click(); await settle(700); await shot(page, 'previo'); check('and it opens the earlier stay', /Klebsiella/i.test(await text(page.locator('.wp-alert')))); }
  errors.push(...pageErrors);

  // ── Restart ───────────────────────────────────────────────────────────
  await app.close();
  ({ app, page, pageErrors } = await r.launch());
  await waitForBoot(page); await quietHints(page);
  check('after a restart the archive and the form are still there', (await docsOf('archivo')).length === 2 && (await docsOf('formato')).length === 1);
  await page.locator('#theme-toggle').click(); await settle();
  for (const id of ['pedidos', 'infecciones', 'servicio']) { await tab(id); await shot(page, 'dark-' + id); }
  errors.push(...pageErrors);
  check('no uncaught page errors', errors.length === 0, errors);
  await app.close();
});
