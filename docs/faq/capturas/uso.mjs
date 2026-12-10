/* global document */
/**
 * «Cómo usar R+» screenshots for the full user guide: patient list, Datos del
 * paciente, the Sala expediente tabs, Interconsulta, Laboratorio and Manejo in
 * depth, Agenda, Ajustes panes, help and tours. Runs after the «basico» part of
 * capturar.mjs (needs its DEMO patients, labs and receta).
 *
 *   xvfb-run -a -s "-screen 0 1600x1000x24" node docs/faq/capturas/capturar.mjs basico uso
 *
 * Synthetic DEMO patients only.
 */
import { snap, step } from './lib.mjs';
import { closeToasts, waitForBoot, dismissLearnHub, goArea, pasteAndSave } from '../../../packages/core/scripts/e2e/harness.mjs';
import { PITCH_CULTIVO_URO_SOME, PITCH_CULTIVO_HEMO_SOME } from '../../../packages/core/public/js/tour-pitch-cultivos-some.mjs';

const btn = (page, name) => page.getByRole('button', { name }).locator('visible=true').first();
const vis = (loc) => loc.locator('visible=true').first();
/** Screenshot clip around an element (with a margin), kept inside the 1440×900 window. */
export async function around(loc, m = 24) {
  const b = await loc.boundingBox();
  if (!b) return null;
  const x = Math.max(0, b.x - m), y = Math.max(0, b.y - m);
  return { x, y, width: Math.min(1440 - x, b.width + 2 * m), height: Math.min(900 - y, b.height + 2 * m) };
}
/** Second-level tab in the top bar, by its visible name. */
export const subtab = async (page, name) => {
  await vis(page.locator('body > header').getByText(name, { exact: true })).click();
  await page.waitForTimeout(900);
};
const cmdk = async (page, text) => {
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(400);
  await page.keyboard.type(text);
  await page.waitForTimeout(400);
};

export async function setView(page, view) {
  await page.evaluate((v) => localStorage.setItem('rplus-sala-view', v), view);
  await page.reload();
  await waitForBoot(page);
  await dismissLearnHub(page);
  await closeToasts(page);
  await page.waitForTimeout(800);
}

/** Open P1 from the sidebar list (bar view). */
async function openP1(page, P1) {
  await vis(page.locator(`.p-name[title*="${P1.exp}"]`)).click();
  await page.waitForTimeout(700);
}

// ── Lista de pacientes ────────────────────────────────────────────────────
export async function lista(page, { P1 }) {
  await step(page, 'uso-lista', async () => {
    await page.keyboard.press('Control+s');
    await setView(page, 'bar');
    await openP1(page, P1);
    await page.keyboard.press('Control+1');
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(800);
    await snap(page, '22-lista-01-barra', [
      { loc: page.locator('#patient-search'), n: 1 },
      { loc: page.locator('#btn-patient-filters'), n: 2, pad: 2 },
      { loc: page.locator('#btn-sala-view-cards'), n: 3, pad: 2 },
      { loc: page.locator('#btn-patient-bulk-select'), n: 4, pad: 2 },
      { loc: page.locator('#btn-sidebar-auto-hide'), n: 5, pad: 2 },
    ], { clip: { x: 0, y: 0, width: 760, height: 470 } });
    // Hover a row: pin / archive / delete appear.
    const row = page.locator('.patient-card', { has: page.locator(`.p-name[title*="${P1.exp}"]`) }).first();
    // The pin / archive / delete buttons appear only while their corner is hovered.
    await row.locator('.patient-card-toolbar').hover({ force: true });
    await page.waitForTimeout(500);
    await snap(page, '22-lista-02-fijar', [
      { loc: row.locator('.btn-pinned-text, [title="Fijar paciente"]').first(), n: 1, pad: 2 },
      { loc: row.locator('.btn-delete-card').first(), n: 3, pad: 2 },
    ], { hover: true, clip: { x: 0, y: 0, width: 720, height: 460 } });
    await row.locator('.btn-pinned-text, [title="Fijar paciente"]').first().click();
    await page.waitForTimeout(700);
    await page.mouse.move(1100, 860);
    await snap(page, '22-lista-03-fijado', [], { clip: { x: 0, y: 0, width: 720, height: 460 } });
    // Unpin again so later shots (Nube part) keep the plain list.
    const pinned = page.locator('.patient-card', { has: page.locator(`.p-name[title*="${P1.exp}"]`) }).first();
    await pinned.locator('.patient-card-toolbar').hover({ force: true });
    await pinned.locator('.btn-pinned-text').first().click().catch(() => {});
    await page.mouse.move(1100, 860);
    await page.waitForTimeout(400);
    await page.locator('#btn-patient-filters').click();
    await page.waitForTimeout(500);
    await snap(page, '22-lista-04-filtros', [], { clip: { x: 0, y: 0, width: 720, height: 460 } });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    await page.locator('#btn-patient-bulk-select').click();
    await page.waitForTimeout(400);
    await vis(page.locator('.patient-card .p-name')).click().catch(() => {});
    await page.waitForTimeout(300);
    await snap(page, '22-lista-05-varios', [{ loc: vis(page.locator('.btn-patient-bulk-delete')), n: 1, pad: 2 }, { loc: vis(page.locator('.btn-patient-bulk-cancel')), n: 2, pad: 2 }]);
    await vis(page.locator('.btn-patient-bulk-cancel')).click().catch(() => {});
    await page.waitForTimeout(300);
  });

  await step(page, 'uso-datos', async () => {
    await openP1(page, P1);
    const open = page.locator('#btn-exp-datos-open');
    await snap(page, '23-datos-01-abrir', [{ loc: open, n: 1, pad: 2 }], { clip: { x: 700, y: 0, width: 740, height: 330 } });
    await open.click();
    await page.waitForTimeout(800);
    const dlg = page.locator('[role=dialog]', { has: page.locator('#exp-datos-modal-title') }).first();
    const addDx = vis(dlg.getByRole('button', { name: '+ Agregar' }));
    const box = vis(page.locator('.modal, .wb-modal', { has: page.locator('#exp-datos-modal-title') }));
    await snap(page, '23-datos-02-censo', [
      { loc: addDx, n: 2, pad: 2 },
      { loc: vis(dlg.getByRole('button', { name: /Tomar de lista/ })), n: 3, pad: 2 },
      { loc: vis(dlg.getByRole('tab', { name: 'Cama e ingreso' }).or(dlg.getByRole('button', { name: 'Cama e ingreso' }))), n: 4, pad: 2 },
    ], { clip: await around(box) });
    await vis(dlg.getByRole('tab', { name: 'Cama e ingreso' }).or(dlg.getByRole('button', { name: 'Cama e ingreso' }))).click();
    await page.waitForTimeout(600);
    await snap(page, '23-datos-03-cama', [], { clip: await around(box) });
    await page.keyboard.press('Escape');
  });

  await step(page, 'uso-pegar', async () => {
    await cmdk(page, 'procesar');
    await snap(page, '24-pegar-01-cmdk', [], { clip: { x: 300, y: 0, width: 840, height: 520 } });
    await page.keyboard.press('Escape');
  });
}

// ── Expediente (modo Sala) ────────────────────────────────────────────────
export async function expediente(page, { P1 }) {
  await step(page, 'uso-eventualidades', async () => {
    await openP1(page, P1);
    await goArea(page, 'nota');
    await subtab(page, 'Eventualidades');
    await page.locator('#eventualidades-input').fill('Pico febril 38.6 °C a las 03:00; se tomaron hemocultivos.');
    await snap(page, '26-ev-01-escribir', [
      { loc: page.locator('#eventualidades-input'), n: 1, pad: 2 },
      { loc: page.locator('#eventualidades-add'), n: 2, pad: 2 },
    ]);
    await page.locator('#eventualidades-add').click();
    await page.waitForTimeout(800);
    await snap(page, '26-ev-02-lista');
  });

  await step(page, 'uso-med-admin', async () => {
    await subtab(page, 'Medicamentos');
    const cell = page.locator('[data-med-admin-key]').nth(1);
    await cell.click();
    await page.waitForTimeout(400);
    await snap(page, '27-adm-01-cuadricula', [
      { loc: cell, n: 1, pad: 3 },
      { loc: page.locator('.med-admin-prn-fab'), n: 2, pad: 3 },
    ]);
    await page.locator('.med-admin-prn-fab').click();
    await page.waitForTimeout(600);
    await snap(page, '27-adm-02-prn', [{ loc: vis(page.locator('.med-admin-prn-register')), n: 3, pad: 3 }]);
    await page.keyboard.press('Escape');
    await vis(page.locator('[data-med-admin-prn-close]')).click().catch(() => {});
  });

  await step(page, 'uso-listado', async () => {
    await subtab(page, 'Listado');
    const add = vis(page.getByRole('button', { name: /Agregar problema activo/ }));
    await snap(page, '28-listado-01', [{ loc: add, n: 1, pad: 2 }]);
  });

  await step(page, 'uso-vpo', async () => {
    await subtab(page, 'VPO');
    await snap(page, '29-vpo-01', [{ loc: btn(page, 'Copiar valoración completa'), n: 1, pad: 2 }]);
  });

  await step(page, 'uso-ea-graficas', async () => {
    await subtab(page, 'Estado actual');
    await page.waitForTimeout(600);
    const g = page.locator('#ea-charts-summary');
    await snap(page, '46-ea-04-acciones', [
      { loc: g, n: 1, pad: 2 },
    ]);
  });
}

// ── Modo Interconsulta ────────────────────────────────────────────────────
export async function interconsulta(page, { P1 }) {
  await step(page, 'uso-ic', async () => {
    await closeToasts(page);
    await page.keyboard.press('Control+i');
    await page.waitForTimeout(1200);
    await goArea(page, 'nota');
    await page.mouse.move(1100, 860);
    await page.waitForTimeout(900);
    await closeToasts(page);
    const assign = vis(page.getByRole('button', { name: /^Asignar ▾/ }));
    await snap(page, '32-ic-01-tablero', [
      { loc: vis(page.locator('#header-mode-seg')), n: 1, pad: 2 },
      { loc: assign, n: 2, pad: 2 },
    ]);
    const name = P1.name.split(' ').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ');
    await vis(page.getByText(name, { exact: true })).click();
    await page.waitForTimeout(1200);
    await subtab(page, 'Nota');
    await snap(page, '32-ic-02-nota', [
      { loc: btn(page, 'Traer de estado actual'), n: 1, pad: 2 },
      { loc: btn(page, 'Desde censo'), n: 2, pad: 2 },
      { loc: page.locator('#btn-gen'), n: 3, pad: 2 },
    ]);
    await subtab(page, 'Indic.');
    await snap(page, '32-ic-03-indicaciones', [
      { loc: btn(page, /^Predeterminados/), n: 1, pad: 2 },
      { loc: page.locator('#btn-gen-ind'), n: 2, pad: 2 },
    ]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(1000);
    await closeToasts(page);
  });
}

// ── Laboratorio a fondo ───────────────────────────────────────────────────
export async function laboratorio(page, { P1 }) {
  const mine = (t) => t.replace(/9000095-7/g, P1.exp).replace(/DEMO PÉREZ JUAN/g, P1.name);
  await step(page, 'uso-lab-menu', async () => {
    await openP1(page, P1);
    await goArea(page, 'lab');
    await subtab(page, 'Labs');
    await pasteAndSave(page, mine(PITCH_CULTIVO_URO_SOME));
    await pasteAndSave(page, mine(PITCH_CULTIVO_HEMO_SOME));
    await closeToasts(page);
    await subtab(page, 'Labs');
    // The cultures were pasted last (older dates): go back to today's labs.
    await page.locator('#lab-history-date-select').selectOption({ index: 0 });
    await page.waitForTimeout(900);
    await snap(page, '34-lab-01-dias', [
      { loc: page.locator('#lab-history-day-prev'), n: 1, pad: 2 },
      { loc: page.locator('#lab-history-day-next'), n: 2, pad: 2 },
      { loc: page.locator('#lab-search-input'), n: 3, pad: 2 },
    ]);
    await page.locator('#lab-bar-more > summary').click();
    await page.waitForTimeout(400);
    await snap(page, '34-lab-02-menu', [], { clip: { x: 1060, y: 50, width: 370, height: 540 } });
    await page.locator('#lab-diagrams-btn').click();
    await page.waitForTimeout(900);
    await snap(page, '34-lab-03-diagramas');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await page.locator('#lab-bar-more > summary').click();
    await page.locator('#lab-some-tables-btn').click();
    await page.waitForTimeout(900);
    await snap(page, '34-lab-04-tablas');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await page.locator('#lab-bar-more > summary').click();
    await vis(page.locator('[data-onclick-2="openLabHistoryBatchCopyModal"]')).click();
    await page.waitForTimeout(900);
    await snap(page, '34-lab-05-copiar-dias');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  });

  await step(page, 'uso-lab-externos', async () => {
    await page.locator('#lab-bar-more > summary').click();
    await page.locator('#btn-lab-paste').click();
    await page.locator('#lab-input').waitFor({ state: 'visible' });
    await snap(page, '35-ext-01-pegar', [
      { loc: page.locator('#btn-lab-manual-entry'), n: 1, pad: 2 },
      { loc: page.locator('#btn-lab-patient-separator'), n: 2, pad: 2 },
    ]);
    await page.locator('#btn-lab-manual-entry').click();
    await page.locator('#lab-manual-entry-modal').waitFor({ state: 'visible' });
    await page.waitForTimeout(500);
    await snap(page, '35-ext-02-manual', [
      { loc: page.locator('#lab-manual-type'), n: 3, pad: 2 },
      { loc: page.locator('#lab-manual-entry-confirm'), n: 4, pad: 2 },
    ]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  });

  await step(page, 'uso-tendencias', async () => {
    await subtab(page, 'Tendencias');
    await page.waitForTimeout(800);
    await snap(page, '36-tend-01-lista', [
      { loc: vis(page.locator('.tend-search-input')), n: 1, pad: 2 },
      { loc: vis(page.locator('.tend-seg-btn[data-tend-filter]').nth(1)), n: 2, pad: 2 },
      { loc: vis(page.getByRole('button', { name: /Tablas dinámicas/ })), n: 3, pad: 2 },
    ]);
    const row = vis(page.locator('.tend-row[data-series-key="BH|Hb"]'));
    await row.click({ position: { x: 20, y: 24 } });
    await page.locator('#tend-detail-backdrop').waitFor({ state: 'visible' });
    await page.waitForTimeout(900);
    await snap(page, '36-tend-02-detalle', [
      { loc: page.locator('#tend-detail-copy'), n: 4, pad: 2 },
      { loc: page.locator('#tend-detail-pivot'), n: 5, pad: 2 },
    ]);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  });

  await step(page, 'uso-cultivos', async () => {
    await subtab(page, 'Cultivos');
    await page.waitForTimeout(800);
    await snap(page, '37-cult-01', [
      { loc: vis(page.getByRole('button', { name: 'Actualizar' })), n: 1, pad: 2 },
    ]);
  });
}

// ── Manejo a fondo ────────────────────────────────────────────────────────
export async function manejo(page, { P1 }) {
  await step(page, 'uso-egreso', async () => {
    await openP1(page, P1);
    await goArea(page, 'med');
    await page.locator('#med-itab-receta').click();
    await page.waitForTimeout(700);
    await page.locator('#med-egreso-open-btn').click();
    await page.waitForTimeout(900);
    await snap(page, '42-egreso-01');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
  });
  await step(page, 'uso-perfil', async () => {
    await page.locator('#med-itab-perfil').click();
    await page.waitForTimeout(900);
    await snap(page, '43-perfil-01', [
      { loc: page.locator('#med-pharm-paste-open-btn'), n: 1, pad: 2 },
      { loc: page.locator('#med-pharm-full-btn'), n: 2, pad: 2 },
    ]);
    await page.locator('#med-itab-receta').click();
  });
}

// ── Agenda ────────────────────────────────────────────────────────────────
export async function agenda(page, { P1 }) {
  await step(page, 'uso-agenda', async () => {
    await goArea(page, 'agenda');
    await page.waitForTimeout(900);
    await snap(page, '48-agenda-01', [
      { loc: page.locator('#procedure-agenda-new'), n: 1, pad: 2 },
      { loc: page.locator('#procedure-agenda-prev'), n: 2, pad: 2 },
      { loc: page.locator('#procedure-agenda-next'), n: 3, pad: 2 },
    ]);
    await page.locator('#procedure-agenda-new').click();
    const m = page.locator('#procedure-agenda-modal');
    await m.locator('#pa-procedure').waitFor({ state: 'visible' });
    await m.locator('#pa-patient').selectOption({ label: P1.name }).catch(() => {});
    await m.locator('#pa-procedure').fill('Toracocentesis diagnóstica');
    await m.locator('#pa-location').fill('Cama 301');
    const [hour, minute] = await m.locator('.rpc-time-picker__select').all();
    await hour.selectOption('11').catch(() => {});
    await minute.selectOption('00').catch(() => {});
    await page.waitForTimeout(300);
    await snap(page, '48-agenda-02-nuevo', [{ loc: vis(m.getByRole('button', { name: 'Guardar' })), n: 4, pad: 2 }]);
    await vis(m.getByRole('button', { name: 'Guardar' })).click();
    await page.waitForTimeout(1000);
    await closeToasts(page);
    await snap(page, '48-agenda-03-agendado');
  });
}

// ── Ajustes, ayuda ────────────────────────────────────────────────────────
export async function ajustes(page) {
  await step(page, 'uso-ajustes', async () => {
    await goArea(page, 'nota');
    await closeToasts(page);
    await page.keyboard.press('Control+,');
    await page.waitForTimeout(700);
    const nav = (re) => page.locator('#settings-dropdown-backdrop').getByRole('button', { name: re }).first();
    await snap(page, '72-ajustes-00-buscar', [{ loc: page.locator('#settings-search-input'), n: 1, pad: 2 }]);
    for (const [re, name] of [[/Apariencia/, '72-ajustes-05-apariencia'], [/Plantillas/, '72-ajustes-06-plantillas'], [/Seguridad/, '72-ajustes-07-seguridad'], [/Zona de peligro/, '72-ajustes-08-peligro']]) {
      await nav(re).click();
      await page.waitForTimeout(500);
      await snap(page, name);
    }
    await page.keyboard.press('Escape');
  });
  await step(page, 'uso-ayuda', async () => {
    await page.locator('#btn-open-settings').click();
    await page.waitForTimeout(600);
    const hd = (name) => page.locator('#settings-dropdown-backdrop').getByRole('button', { name }).first();
    await snap(page, '74-ayuda-00-enlaces', [{ loc: hd('Tutoriales'), n: 1, pad: 2 }, { loc: hd(/^Centro de ayuda|^Ayuda/), n: 2, pad: 2 }],
      { clip: await around(page.locator('#settings-dropdown .wb-modal-head'), 16) });
    await hd('Tutoriales').click();
    await page.waitForTimeout(900);
    await snap(page, '74-ayuda-01-aprender');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    await dismissLearnHub(page);
    await page.keyboard.press('Control+/');
    await page.waitForTimeout(500);
    await vis(page.getByRole('button', { name: 'Centro de ayuda completo' })).click();
    await page.waitForTimeout(900);
    await snap(page, '74-ayuda-02-centro', [{ loc: page.locator('#help-search-input'), n: 1, pad: 2 }]);
    await page.keyboard.press('Escape');
  });
}

// ── Guardia: censo de 3 días ──────────────────────────────────────────────
export async function guardia(page) {
  await step(page, 'uso-guardia', async () => {
    await closeToasts(page);
    await page.keyboard.press('Control+g');
    await page.waitForTimeout(1500);
    const pick = page.getByRole('button', { name: 'Empezar guardia' });
    if (await pick.isVisible().catch(() => false)) {
      await snap(page, '60-guardia-00-activar', [{ loc: pick, n: 1 }]);
      await pick.click();
      await page.waitForTimeout(1200);
    }
    await snap(page, '62-guardia-03-barra', [
      { loc: page.locator('#guardia-btn-labs3d'), n: 1, pad: 2 },
      { loc: page.locator('#guardia-btn-cambiar-sala'), n: 2, pad: 2 },
      { loc: vis(page.locator('[data-wb-chip-id]')), n: 3, pad: 2 },
    ], { clip: { x: 0, y: 0, width: 1440, height: 330 } });
    await page.locator('#guardia-btn-labs3d').click();
    await page.waitForTimeout(1200);
    await snap(page, '62-guardia-04-labs3d');
    await page.locator('#guardia-btn-labs3d').click().catch(() => {});
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(800);
  });
}

export async function runUso(page, ctx) {
  await lista(page, ctx);
  await expediente(page, ctx);
  await interconsulta(page, ctx);
  await laboratorio(page, ctx);
  await manejo(page, ctx);
  await agenda(page, ctx);
  await guardia(page, ctx);
  await ajustes(page, ctx);
}
