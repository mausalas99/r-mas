import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const page = await loadJsx(import.meta.url, `
  import { AvisameDialog } from './avisame.jsx';
  import { setPatients, setLabHistory } from '../../app-state.mjs';
  export { setPatients, setLabHistory };
  export const html = (id) => renderToString(<AvisameDialog patientId={id} onClose={() => {}} />);`);

test('patient with labs: limits, last value, no "guardia", note kept', () => {
  page.setPatients([{ id: 'p1', nombre: 'DEMO UNO', cuarto: '312', cama: '2' }, { id: 'p2', nombre: 'DEMO DOS', cuarto: '320' }]);
  page.setLabHistory({ p1: [{ id: 's1', fecha: '28/12/2026', hora: '07:00', resLabs: ['QS\tK 6.1'], parsedBySection: { ESC: { K: 6.1 } } }] });
  const html = page.html('p1');
  assert.match(html, /Cto\. 312 · Cama 2 · DEMO UNO/);
  for (const k of ['>K<', '>Na<', '>Cr<', '>Hb<', '>Leu<', '>Plt<', 'Labs nuevos', 'Resultado de cultivo']) assert.ok(html.includes(k), k);
  assert.match(html, /Último: 6\.1\. Ya lo pasa\. Avisa con el próximo\./);
  assert.match(html, /Un aviso no reemplaza revisar los labs\./);
  assert.ok(!/guardia/i.test(html));
});

test('patient with no labs and no patients: honest text, no crash', () => {
  page.setPatients([]);
  page.setLabHistory({});
  const html = page.html('nobody');
  assert.match(html, /Sin valor todavía/);
  assert.match(html, /Guardar aviso/);
});
