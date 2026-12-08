import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx, settingsDropdownHtml } from './preact-view-test-helpers.mjs';
import { addWard, defaultServiceConfig } from '../../../lib/clinical-ward-config.mjs';

const view = await loadJsx(import.meta.url, `import { SettingsService } from './settings-service-view.jsx';
  export const html = (initial) => renderToString(<SettingsService initial={initial} />);`);

test('Servicio shows every active ward, its rotations, counts and file actions', () => {
  const config = addWard(defaultServiceConfig(), { label: 'Terapia intermedia' });
  config.wards.find((w) => w.id === 'Eme').retired = true;
  const html = view.html({ config, usage: { 'Sala E': { users: 3, teams: 1 } }, adminCodeSet: false });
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
