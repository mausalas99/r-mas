import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx, settingsDropdownHtml } from './preact-view-test-helpers.mjs';
import { addWard, defaultServiceConfig } from '../../../lib/clinical-ward-config.mjs';

const view = await loadJsx(import.meta.url, `import { SettingsService } from './settings-service-view.jsx';
  export const html = (initial, code) => renderToString(<SettingsService initial={initial} code={code} />);`);
const CODE = 'pin-demo-123';

test('Servicio shows every active ward, its rotations, counts and file actions', () => {
  const config = addWard(defaultServiceConfig(), { label: 'Terapia intermedia' });
  config.wards.find((w) => w.id === 'Eme').retired = true;
  const html = view.html({ config, usage: { 'Sala E': { users: 3, teams: 1 } }, adminCodeSet: true }, CODE);
  for (const label of ['Sala 1', 'Torre HU', 'Terapia intermedia', 'UCI', 'Exportar ajustes', 'Importar…', 'Nombre del servicio']) {
    assert.ok(html.includes(label), label);
  }
  assert.ok(html.includes('Retiradas (1)'));
  assert.ok(!html.includes('cambios sin guardar'), 'no save bar before an edit');
  assert.match(html, /role="radiogroup" aria-label="Guardia de Sala 1"/);
});

test('Servicio before unlock says what to do', () => {
  assert.match(view.html(undefined), /Abre R\+ con tu contraseña/);
});

test('Ajustes has a Servicio section in the team group', () => {
  assert.match(settingsDropdownHtml(), /id="settings-accordion-service"[^>]*data-settings-icon="servicio"[\s\S]*?<summary>Servicio<\/summary>[\s\S]*?id="settings-service-body"/);
});

// Owner 2026-12-11: "have it ask for admin code whenever someone tries to enter that screen".
test('Servicio is locked until the admin code is checked: heading, one line, the PIN button, no editor', () => {
  const html = view.html({ config: defaultServiceConfig(), usage: {}, adminCodeSet: true });
  assert.match(html, /<h5 id="svc-lock-title"[^>]*>Sección protegida<\/h5>/);
  assert.match(html, /Escribe el PIN de administrador para cambiar el servicio\./);
  assert.match(html, />Escribir PIN</);
  for (const editor of ['Nombre del servicio', 'Exportar ajustes', 'Importar…', 'Agregar sala', 'Sala 1']) {
    assert.ok(!html.includes(editor), `no ${editor} while locked`);
  }
});

test('Servicio with no admin code on this computer asks to create one first', () => {
  const html = view.html({ config: defaultServiceConfig(), usage: {}, adminCodeSet: false });
  assert.match(html, /Crea un PIN de administrador para cambiar el servicio\./);
  assert.match(html, />Crear PIN</);
  assert.ok(!html.includes('Nombre del servicio'));
});

// Server PIN mode: this computer cannot know (offline) whether Nube holds a PIN yet,
// so the card says nothing about it; the dialog picks verify or setup.
test('Servicio locked in server PIN mode shows one neutral line and «Escribir PIN»', () => {
  for (const adminCodeSet of [true, false]) {
    const html = view.html({ config: defaultServiceConfig(), usage: {}, adminCodeSet, adminPinServer: true });
    assert.match(html, /Esta sección se abre con el PIN del servicio\./);
    assert.match(html, />Escribir PIN</);
    assert.ok(!/Crea un PIN|Crear PIN|de administrador/.test(html), html);
  }
});

test('Servicio unlocked: the editor shows and the save bar has no code field', () => {
  const html = view.html({ config: defaultServiceConfig(), usage: {}, adminCodeSet: true }, CODE);
  assert.ok(html.includes('Nombre del servicio'));
  assert.ok(!html.includes('svc-lock-title'));
  assert.ok(!html.includes('Código de administrador'));
});

test('lock logic: a checked code opens, cancel and a wrong code (prompt never resolves to a code) stay locked, leaving relocks', async () => {
  const { unlockService, relockService } = await import('./settings-service-model.mjs');
  assert.deepEqual(await unlockService(async () => CODE), { code: CODE, cancelled: false });
  assert.deepEqual(await unlockService(async () => null), { code: null, cancelled: true });
  assert.deepEqual(relockService(), { code: null, cancelled: false });
});
