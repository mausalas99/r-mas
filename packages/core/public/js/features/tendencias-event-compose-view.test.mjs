import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { TendEventCompose } from './tendencias-event-compose-view.jsx';
  import * as store from './eventualidades-store.mjs';
  export const html = (p) => renderToString(<TendEventCompose {...p} store={store} />);`);

const at = '2026-11-07T10:00:00';
const picked = (html, attr) => (html.match(new RegExp('is-active" ' + attr + '="([a-z]+)"')) || [])[1];
const field = (html, id) => (html.match(new RegExp('<(?:input|textarea)[^>]*id="tend-event-compose-' + id + '"[^>]*>')) || [''])[0];

test('new: transfusion is picked, or the category the caller asks for; no Eliminar', () => {
  const html = view.html({ defaultDate: '2026-11-09', entry: null });
  assert.match(html, /Nueva eventualidad/);
  assert.equal(picked(html, 'data-kind'), 'transfusion');
  assert.equal(picked(html, 'data-product'), 'eritrocitos');
  assert.match(field(html, 'date'), /value="2026-11-09"/);
  assert.doesNotMatch(html, /Eliminar/);
  assert.equal(picked(view.html({ defaultDate: '2026-11-09', entry: null, startKind: 'procedimiento' }), 'data-kind'), 'procedimiento');
});

test('edit: category, product and text come from the entry, text is escaped, Eliminar shows', () => {
  const blood = view.html({ defaultDate: '2026-11-07', entry: { id: 'a', kind: 'transfusion', transfusionProduct: 'plaquetas', text: 'x', at } });
  assert.equal(picked(blood, 'data-product'), 'plaquetas');
  const biopsy = view.html({ defaultDate: '2026-11-07', entry: { id: 'b', kind: 'biopsia', text: 'Riñón "<x>"', at } });
  assert.equal(picked(biopsy, 'data-kind'), 'biopsia');
  assert.match(field(biopsy, 'biopsia-site'), /value="Riñón &quot;/);
  assert.match(biopsy, /Editar eventualidad[\s\S]*Eliminar/);
  const proc = view.html({ defaultDate: '2026-11-07', entry: { id: 'c', kind: 'procedimiento', text: 'Paracentesis', at } });
  assert.match(field(proc, 'procedimiento-text'), /value="Paracentesis"/);
  assert.equal(picked(view.html({ defaultDate: '2026-11-07', entry: { id: 'd', kind: 'raro', text: 'algo', at } }), 'data-kind'), 'otro');
});
