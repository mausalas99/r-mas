#!/usr/bin/env node
/* global document, window */
/**
 * Live screenshots for the user FAQ (docs/faq). Drives the real R+ app
 * against a LOCAL copy of the Nube Worker with DEMO patients only.
 *
 *   xvfb-run -a -s "-screen 0 1600x1000x24" node docs/faq/capturas/capturar.mjs [parte...]
 *
 * Parts: basico (primer uso + uso diario), uso (la app a fondo: lista, expediente, IC, labs,
 * manejo, agenda, guardia, ajustes, ayuda; needs basico), nube (sync, errores, segundo equipo, móvil).
 */
import {
  createRun, closeToasts, waitForBoot, dismissLearnHub, goArea, pasteAndSave, pasteAndProcess, openPatient, until, quietHints,
} from '../../../packages/core/scripts/e2e/harness.mjs';
import {
  startWorker, stopWorker, nubeDevices, PASSWORD, roomMeta, patientVisible, BASE,
} from '../../../packages/core/scripts/e2e/nube-worker.mjs';
import { fullLabs } from '../../../packages/core/scripts/e2e/some-fixtures.mjs';
import { snap, step, sizeWindow, writeLog, log } from './lib.mjs';
import { runNube } from './nube.mjs';
import { runUso } from './uso.mjs';

const PARTS = new Set(process.argv.slice(2).length ? process.argv.slice(2) : ['basico', 'uso', 'nube']);

export const P1 = { exp: '7100101-1', name: 'DEMO GARCIA LUIS', room: '301' };
export const P2 = { exp: '7100102-2', name: 'DEMO LOPEZ ANA', room: '302' };
export const P3 = { exp: '7100103-3', name: 'DEMO RUIZ PEDRO', room: '303' };
export const USER_A = { username: 'dra_demo', name: 'Dra. Demo Residente', rank: 'R2', sala: 'Sala 1' };
export const USER_B = { username: 'dr_companero', name: 'Dr. Demo Compañero', rank: 'R1', sala: 'Sala 1' };

const today = new Date();
const D = [today.getDate(), today.getMonth() + 1, today.getFullYear()].map((n) => String(n).padStart(2, '0')).join('/');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const someWhen = (daysAgo, hhmm = '8:00AM') => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo);
  return `${MON[d.getMonth()]} ${String(d.getDate()).padStart(2, ' ')} ${d.getFullYear()} ${hhmm}`;
};
let n = 0;
const row = (...cols) => [`${D} 08:${String(10 + n++).padStart(2, '0')} a.m.`, ...cols, 'NW'].join('\t');
export const RECETA = [
  row('DIETAS', 'BLANDA PICADA', '1500 KCAL + 60 GR DE PROTEINA'),
  row('ESTUDIOS', 'BIOMETRÍA HEMÁTICA', '', 'EN AM', 'UNICA VEZ'),
  row('MEDICAMENTOS', 'CEFTRIAXONA 1 G SOL INY (*)', 'VIA INTRAVENOSA', '1 G // *DIA# 3*', 'CADA 24 HORAS'),
  row('MEDICAMENTOS', 'ENOXAPARINA 40 MG SOL INY 0.4 ML (+*)', 'VIA SUBCUTANEA', '40 MG //', 'CADA 24 HORAS'),
  row('MEDICAMENTOS', 'LOSARTAN 50 MG COMPRIMIDO (*)', 'VIA ORAL', '50 MG //', 'CADA 24 HORAS'),
  row('MEDICAMENTOS', 'PARACETAMOL 1 G SOL INY 100 ML (*)', 'VIA INTRAVENOSA', '1 G //', 'CADA 8 HORAS'),
  row('MEDICAMENTOS P2', 'ONDANSETRON 8 MG SOL INY 4 ML', 'VIA INTRAVENOSA', '8 MG // CRITERIO PRN: EN CASO DE NAUSEAS', 'PRN'),
].join('\n');

const r = createRun('faq-capturas');
const launchDevice = nubeDevices(r);

export const ctx = { r, launchDevice };

const id = (page, sel) => page.locator(sel);
/** Click a sub-tab in the header row by its visible name. */
const subtab = async (page, name) => {
  await page.locator('header').getByText(name, { exact: true }).locator('visible=true').first().click();
  await page.waitForTimeout(700);
};
const btn = (page, name) => page.getByRole('button', { name }).locator('visible=true').first();

async function prep(page) {
  await page.evaluate(() => {
    localStorage.setItem('rplus-sala-view', 'cards');
  });
}

/** First run → Nube account, with a shot per screen. */
export async function onboardWithShots(page, user, prefix, { shots = true } = {}) {
  const s = (name, marks) => (shots ? snap(page, `${prefix}-${name}`, marks) : null);
  const nube = page.locator('[data-sync-mode="nube"]');
  await nube.waitFor({ state: 'visible', timeout: 60000 });
  await page.waitForTimeout(800);
  await s('01-modo', [{ loc: nube, n: 1 }]);
  await nube.click();
  await page.locator('#onboard-username').waitFor();
  await page.locator('#onboard-username').fill(user.username);
  await s('02-usuario', [{ loc: page.locator('#onboard-username'), n: 1 }, { loc: btn(page, 'Siguiente'), n: 2 }]);
  await btn(page, 'Siguiente').click();
  await page.locator('#onboard-clinical-name').fill(user.name);
  await s('03-nombre', [{ loc: page.locator('#onboard-clinical-name'), n: 1 }, { loc: btn(page, 'Siguiente'), n: 2 }]);
  await btn(page, 'Siguiente').click();
  await page.locator('#onboard-rank').selectOption(user.rank || 'R2');
  await page.locator('#onboard-sala').selectOption(user.sala || 'Sala 1');
  await page.locator('#onboard-nube-password').fill(PASSWORD);
  await s('04-rango-sala', [
    { loc: page.locator('#onboard-rank'), n: 1 }, { loc: page.locator('#onboard-sala'), n: 2 },
    { loc: page.locator('#onboard-nube-password'), n: 3 }, { loc: btn(page, 'Guardar perfil'), n: 4 },
  ]);
  await btn(page, 'Guardar perfil').click();
  const cont = page.locator('button:visible', { hasText: /^Continuar/ });
  await cont.waitFor({ timeout: 30000 });
  const chk = page.getByText('Lo guardé en un lugar seguro');
  await s('05-codigo', [{ loc: page.getByRole('button', { name: /Copiar/ }).locator('visible=true'), n: 1 }, { loc: chk, n: 2 }, { loc: cont, n: 3 }]);
  await chk.click();
  await cont.click();
  const landing = user.rank === 'R4' ? page.locator('.topbar-area-btn') : page.getByRole('button', { name: 'Abrir Mi rotación' });
  await landing.waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  if (user.rank !== 'R4') await s('06-listo', [{ loc: landing, n: 1 }]);
}

async function basico(A) {
  const { page, app } = A;

  await step(page, 'equipo-crear', async () => {
    await btn(page, 'Abrir Mi rotación').click();
    await page.locator('#btn-clinical-team-create-open').waitFor();
    await page.waitForTimeout(500);
    await snap(page, '10-equipo-01-mi-rotacion', [{ loc: page.locator('#btn-clinical-team-create-open'), n: 1 }]);
    await page.locator('#btn-clinical-team-create-open').click();
    await page.locator('#clinical-team-create-name').fill('EQUIPO 1 SALA 1');
    await page.locator('#clinical-team-create-sala').selectOption('Sala 1').catch(() => {});
    await snap(page, '10-equipo-02-crear', [
      { loc: page.locator('#clinical-team-create-name'), n: 1 },
      { loc: page.locator('#clinical-team-create-sala'), n: 2 },
      { loc: page.locator('#clinical-team-create-form [type="submit"]'), n: 3 },
    ]);
    await page.locator('#clinical-team-create-form [type="submit"]').click();
    await page.waitForTimeout(1500);
    await snap(page, '10-equipo-03-creado');
    await closeToasts(page);
    await page.locator('#btn-connection-dropdown-close').click().catch(() => {});
    await page.keyboard.press('Escape');
    await dismissLearnHub(page);
  });

  await step(page, 'pantalla-vacia', async () => {
    await page.keyboard.press('Escape');
    await closeToasts(page);
    await page.waitForTimeout(800);
    await snap(page, '20-pantalla-00-vacia');
    // Work in the sidebar view (the paste box lives there); cards come back for the home shot.
    await page.evaluate(() => localStorage.setItem('rplus-sala-view', 'bar'));
    await page.reload();
    await waitForBoot(page);
    await dismissLearnHub(page);
  });

  await step(page, 'labs-pegar', async () => {
    await goArea(page, 'lab');
    await closeToasts(page);
    await page.waitForTimeout(500);
    await snap(page, '30-labs-01-menu', [{ loc: page.locator('#lab-bar-more > summary'), n: 1 }]);
    await page.locator('#lab-bar-more > summary').click();
    await page.waitForTimeout(300);
    await snap(page, '30-labs-02-pegar-some', [{ loc: page.locator('#btn-lab-paste'), n: 2 }]);
    await page.locator('#btn-lab-paste').click();
    await page.locator('#lab-input').waitFor({ state: 'visible' });
    await page.locator('#lab-input').fill(fullLabs(P1, someWhen(1)));
    await snap(page, '30-labs-03-procesar', [{ loc: page.locator('#lab-input'), n: 3 }, { loc: page.locator('#btn-procesar'), n: 4 }]);
    await page.locator('#btn-procesar').click();
    const confirm = page.locator('#lab-bulk-preview-confirm');
    if (await confirm.waitFor({ state: 'visible', timeout: 8000 }).then(() => true, () => false)) {
      await page.waitForTimeout(400);
      await snap(page, '30-labs-04-confirmar', [{ loc: confirm, n: 5 }]);
      await confirm.click();
    }
    await page.waitForTimeout(2000);
    await snap(page, '30-labs-05-resultado');
    await pasteAndSave(page, fullLabs(P1, someWhen(0, '7:30AM')));
    await pasteAndSave(page, fullLabs(P2, someWhen(0, '7:45AM')));
    await pasteAndSave(page, fullLabs(P3, someWhen(0, '8:10AM')));
    await closeToasts(page);
  });

  await step(page, 'completar-ingreso', async () => {
    // First open of a stub patient asks for room/bed: show it once.
    await page.locator(`.p-name[title*="${P1.exp}"]`).locator('visible=true').first().click();
    const svc = page.locator('#m-servicio');
    if (await svc.waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)) {
      await svc.fill('MEDICINA INTERNA');
      await page.locator('#m-cuarto').fill(P1.room);
      await page.locator('#m-cama').fill('01');
      await snap(page, '25-pac-03-completar-ingreso', [
        { loc: page.locator('#m-cuarto'), n: 1 }, { loc: page.locator('#m-cama'), n: 2 },
        { loc: btn(page, 'Agregar Paciente'), n: 3 },
      ]);
      await btn(page, 'Agregar Paciente').click();
      await page.locator('#m-cuarto').waitFor({ state: 'hidden' });
    }
    await openPatient(page, P2);
    await openPatient(page, P3);
    await openPatient(page, P1);
    await closeToasts(page);
  });

  await step(page, 'labs-vistas', async () => {
    await goArea(page, 'lab');
    await page.waitForTimeout(1000);
    await snap(page, '30-labs-06-dia', [{ loc: page.locator('#btn-lab-repo-batch'), n: 1, label: 'Actualizar labs' }]);
    await page.locator('#btn-lab-repo-batch').click();
    await page.waitForTimeout(800);
    await snap(page, '30-labs-07-actualizar-labs');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await subtab(page, 'Tendencias');
    await page.waitForTimeout(1200);
    await snap(page, '30-labs-08-tendencias');
    await page.keyboard.press('Escape');
  });

  await step(page, 'labs-error', async () => {
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await goArea(page, 'lab');
    await subtab(page, 'Labs');
    await pasteAndProcess(page, 'hola esto no es un reporte');
    await page.waitForTimeout(800);
    await snap(page, '80-err-labs-01-no-parece', [{ loc: page.locator('.toast').first(), n: '!' }], { toasts: true });
    await page.keyboard.press('Escape');
    await closeToasts(page);
  });

  await step(page, 'manejo', async () => {
    await closeToasts(page);
    await goArea(page, 'med');
    await page.locator('#med-itab-receta').click();
    await page.waitForTimeout(500);
    await snap(page, '40-manejo-01-vacio', [{ loc: page.locator('#med-import-open-btn'), n: 1 }]);
    await page.locator('#med-import-open-btn').click();
    await page.locator('#med-input').fill(RECETA);
    await snap(page, '40-manejo-02-pegar', [{ loc: page.locator('#med-input'), n: 2 }, { loc: btn(page, 'Procesar receta'), n: 3 }]);
    await btn(page, 'Procesar receta').click();
    const ok = page.locator('[data-abx-dia-ok]');
    if (await ok.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) {
      await snap(page, '40-manejo-03-dias-atb', [{ loc: ok, n: 4 }]);
      await ok.click();
    }
    await page.waitForTimeout(1200);
    await snap(page, '40-manejo-04-lista', [
      { loc: btn(page, 'Enviar a Estado Actual'), n: 5 },
      { loc: page.locator('#med-egreso-open-btn'), n: 6, label: 'Egreso' },
    ]);
    await btn(page, 'Enviar a Estado Actual').click();
    const ok2 = page.locator('[data-abx-dia-ok]');
    if (await ok2.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) await ok2.click();
    await page.waitForTimeout(1200);
    await closeToasts(page);
  });

  await step(page, 'estado-actual', async () => {
    await goArea(page, 'nota');
    await subtab(page, 'Estado actual');
    await page.locator('#ea-snapshot').waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForTimeout(800);
    const reg = btn(page, 'Registro manual');
    await snap(page, '45-ea-01-panel', [{ loc: reg, n: 1 }]);
    await page.evaluate(() => localStorage.setItem('ea-registro-auto-advance', '0'));
    await reg.click();
    const form = page.locator('#ea-form');
    await form.waitFor({ state: 'visible' });
    for (const [k, v] of [['tas', 118], ['tad', 72], ['fc', 84], ['fr', 18], ['temp', 36.8], ['sat', 95]]) {
      await form.locator(`[data-ea-vital="${k}"][data-ea-layer-idx="0"]`).fill(String(v)).catch(() => {});
    }
    await page.waitForTimeout(300);
    await snap(page, '45-ea-02-registro', [
      { loc: form.locator('[data-ea-vital-stack="tas"]'), n: 2 },
      { loc: page.locator('.ea-steps-rail [data-ea-step-go="3"]'), n: 3 },
    ]);
    await page.locator('.ea-steps-rail [data-ea-step-go="3"]').click();
    await page.locator('.ea-registro-submit').waitFor({ state: 'visible' });
    await snap(page, '45-ea-02b-revisar', [{ loc: page.locator('.ea-registro-submit'), n: 4 }]);
    await page.locator('.ea-registro-submit').click();
    await form.waitFor({ state: 'hidden' });
    await page.waitForTimeout(1200);
    const conf = btn(page, 'Confirmar dieta');
    const marks = (await conf.count()) ? [{ loc: conf, n: 3 }] : [];
    await snap(page, '45-ea-03-resultado', marks);
    await closeToasts(page);
  });

  await step(page, 'pendientes', async () => {
    await subtab(page, 'Pendientes');
    await page.waitForTimeout(700);
    const add = btn(page, '+ Pendiente');
    await snap(page, '50-pend-01-lista', [{ loc: add, n: 1 }]);
    await add.click();
    await page.waitForTimeout(500);
    const box = page.getByPlaceholder('Describe el pendiente').locator('visible=true').first();
    await box.fill('Pasar resultado de cultivo a la nota');
    await snap(page, '50-pend-02-nuevo', [{ loc: box, n: 2 }, { loc: btn(page, 'Agregar pendiente'), n: 3 }]);
    await btn(page, 'Agregar pendiente').click();
    await page.waitForTimeout(800);
    await closeToasts(page);
  });

  await step(page, 'resumen', async () => {
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(1200);
    await snap(page, '20-pantalla-03-resumen');
  });

  await step(page, 'cards-home', async () => {
    await page.evaluate(() => localStorage.setItem('rplus-sala-view', 'cards'));
    await page.reload();
    await waitForBoot(page);
    await dismissLearnHub(page);
    await closeToasts(page);
    await page.waitForTimeout(1500);
    await snap(page, '20-pantalla-02-camas', [{ loc: page.getByRole('button', { name: 'Actualizar labs' }).locator('visible=true').first(), n: 1 }, { loc: page.getByRole('button', { name: '+ Agregar' }).locator('visible=true').first(), n: 2 }]);
    await page.getByText(P1.name, { exact: true }).locator('visible=true').first().click().catch(() => {});
    await page.waitForTimeout(1200);
    await closeToasts(page);
  });

  await step(page, 'topbar', async () => {
    await closeToasts(page);
    const t = (sel) => page.locator(sel).first();
    await snap(page, '20-pantalla-01-barra', [
      { loc: t('.topbar-area-btn'), n: 1, pad: 3 },
      { loc: t('#btn-header-cmdk'), n: 2, pad: 1 },
      { loc: t('#btn-export-censo-header'), n: 3, pad: 1 },
      { loc: t('#header-mode-seg'), n: 4, pad: 1 },
      { loc: t('#btn-header-team-sync'), n: 5, pad: 1 },
      { loc: t('#profile-toggle-btn'), n: 6, pad: 1 },
      { loc: t('#btn-open-settings'), n: 7, pad: 1 },
    ]);
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(500);
    await page.keyboard.type('labs');
    await page.waitForTimeout(400);
    await snap(page, '20-pantalla-04-buscador');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+/');
    await page.waitForTimeout(600);
    await snap(page, '20-pantalla-05-atajos');
    await page.keyboard.press('Escape');
  });

  await step(page, 'agregar-paciente', async () => {
    await page.keyboard.press('Control+n');
    await page.waitForTimeout(600);
    const reg = page.locator('#modal input:visible').first();
    await snap(page, '25-pac-01-agregar-registro', [{ loc: reg, n: 1 }, { loc: btn(page, 'Agregar Paciente'), n: 2 }]);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const cancel = page.getByRole('button', { name: /Cerrar sin guardar/ });
    if (await cancel.isVisible().catch(() => false)) await cancel.click();
  });

  await step(page, 'listado-docx', async () => {
    await goArea(page, 'nota');
    await subtab(page, 'Listado');
    await page.waitForTimeout(800);
    const gen = page.getByRole('button', { name: /Generar Listado/ }).locator('visible=true').first();
    await snap(page, '55-doc-01-listado', [{ loc: gen, n: 1 }]);
  });

  await step(page, 'censo', async () => {
    await closeToasts(page);
    await page.locator('#btn-export-censo-header').click();
    await page.waitForTimeout(800);
    await snap(page, '55-doc-02-censo-dialogo', [{ loc: btn(page, 'Vista previa'), n: 1 }]);
    await btn(page, 'Vista previa').click();
    await page.waitForTimeout(1500);
    await snap(page, '55-doc-03-censo-preview', [{ loc: btn(page, 'Generar PDF'), n: 2 }]);
    await btn(page, 'Cerrar').click().catch(() => {});
    await page.waitForTimeout(500);
    await btn(page, 'Cancelar').click().catch(() => {});
    await page.keyboard.press('Escape');
  });

  await step(page, 'guardia', async () => {
    await closeToasts(page);
    await page.keyboard.press('Control+g');
    await page.waitForTimeout(1500);
    const pick = page.getByRole('button', { name: 'Empezar guardia' });
    if (await pick.isVisible().catch(() => false)) {
      await snap(page, '60-guardia-00-activar', [{ loc: pick, n: 1 }]);
      await pick.click();
      await page.waitForTimeout(1200);
    }
    const firstRow = page.locator('#appcontent-guardia').getByText('DEMO GARCIA').locator('visible=true').first();
    await snap(page, '60-guardia-01-tablero', [{ loc: firstRow, n: 1 }]);
    await firstRow.click();
    await page.waitForTimeout(900);
    await snap(page, '60-guardia-02-entrega', [{ loc: btn(page, 'Guardar paciente'), n: 2 }]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(800);
  });

  await step(page, 'perfil', async () => {
    await closeToasts(page);
    await page.locator('#profile-toggle-btn').click();
    await page.waitForTimeout(900);
    await snap(page, '70-perfil-01');
    await page.keyboard.press('Escape');
  });

  await step(page, 'ajustes', async () => {
    await page.locator('#btn-open-settings').click();
    await page.waitForTimeout(700);
    const nav = (re) => page.locator('#settings-dropdown-backdrop').getByRole('button', { name: re }).first();
    for (const [re, name] of [[/Respaldos/, '72-ajustes-01-respaldos'], [/Laboratorio/, '72-ajustes-02-laboratorio'], [/Documentos/, '72-ajustes-03-documentos'], [/^Aplicaci/, '72-ajustes-04-aplicacion']]) {
      await nav(re).click().catch(() => page.getByText(re).first().click());
      await page.waitForTimeout(500);
      await snap(page, name);
    }
    await page.keyboard.press('Escape');
  });
}

await r.finish('FAQ capturas', async () => {
  await startWorker();
  const A = await launchDevice('a', 3791);
  ctx.A = A;
  await sizeWindow(A.app);
  await prep(A.page);
  await A.page.reload();
  await quietHints(A.page);
  await A.page.reload();
  await onboardWithShots(A.page, USER_A, '05-inicio');
  if (PARTS.has('basico')) await basico(A);
  if (PARTS.has('basico') && PARTS.has('uso')) await runUso(A.page, { P1, P2, P3 });
  if (PARTS.has('nube')) await runNube(ctx, { startWorker, stopWorker, BASE, roomMeta, patientVisible, onboardWithShots, USER_B, P1, P2, P3, until });
  writeLog();
  console.log(log.filter((l) => /FAIL|not visible/.test(l)).join('\n'));
});
