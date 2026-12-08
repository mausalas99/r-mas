import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const ok = { id: 'db', title: 'Base de datos', state: 'ok', line: 'Sin daños.', action: null };
const bad = { id: 'backup', title: 'Último respaldo', state: 'bad', line: 'Hace 23 días.', action: { id: 'backup', label: 'Respaldar ahora' } };
const warn = { id: 'auto', title: 'Respaldo automático', state: 'warn', line: 'Apagado.', action: { id: 'enable-auto', label: 'Activar diario' } };

async function render(rows) {
  const mod = await loadJsx(import.meta.url, `import { EstadoView } from './view.jsx';
    export const html = () => renderToString(<EstadoView rows={${JSON.stringify(rows)}} />);`);
  return mod.html();
}

test('problems come first, failures before warnings, the rest is folded', async () => {
  const html = await render([ok, warn, bad]);
  assert.match(html, /Hay 1 cosa que arreglar/);
  assert.ok(html.indexOf('Hace 23 días') < html.indexOf('Apagado.'));
  assert.match(html, /<details[^>]*><summary[^>]*>Lo demás está bien \(1\)/);
  assert.match(html, /Respaldar ahora/);
});

test('all green and warning-only verdicts', async () => {
  const green = await render([ok]);
  assert.match(green, /Todo está bien/);
  assert.doesNotMatch(green, /<details/);
  assert.match(await render([ok, warn]), /Hay 1 cosa por revisar/);
});

test('Ajustes has the section first, and the header has a hidden pill', () => {
  const read = (rel) => fs.readFileSync(new URL(`../../../partials/${rel}`, import.meta.url), 'utf8');
  const html = read('modals/settings-dropdown.html');
  const estado = html.indexOf('id="settings-accordion-estado"');
  assert.ok(estado > 0 && estado < html.indexOf('id="settings-accordion-appearance"'));
  assert.match(html, /id="settings-estado-body"/);
  assert.match(read('chrome/header.html'), /id="btn-estado-pill"[^>]*hidden/);
});
