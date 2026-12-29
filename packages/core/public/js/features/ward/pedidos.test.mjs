import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';
import { today } from './facts.mjs';

const saved = new Map();
const fakeApi = {
  dbWardDocsList: async () => ({ ok: true, rows: [] }),
  dbWardDocsPut: async (r) => { saved.set(r.id, r.body); return { ok: true }; },
  dbWardDocsRemove: async () => ({ ok: true }),
};

const page = await loadJsx(import.meta.url, `
  import Pedidos from './pedidos.jsx';
  import { todayRows, Today } from './pedidos.jsx';
  import { putDoc } from './store.mjs';
  export { putDoc };
  import { setPatients, setLabHistory } from '../../app-state.mjs';
  export { setPatients, setLabHistory };
  export const todayHtml = (day) => { const t = todayRows(wardList(), day); return renderToString(<Today rows={t.rows} />) + '|' + t.missing; };
  import { getPatients } from '../../app-state.mjs';
  const wardList = () => getPatients();
  export const html = () => renderToString(<Pedidos />);`);

const [d, m, y] = new Date().toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' }).split('/');

test('with no patients: honest empty state, no crash', () => {
  page.setPatients([]);
  const html = page.html();
  assert.match(html, /No hay pacientes en la lista/);
  assert.match(html, /R\+ no hace el pedido en el SOME/);
  assert.ok(html.includes('disabled'), 'copy button off');
});

test('with several patients: chips, bed order, archived left out', () => {
  page.setPatients([
    { id: 'p2', nombre: 'DEMO DOS', cuarto: '320', cama: '2' },
    { id: 'p1', nombre: 'DEMO UNO', cuarto: '312', cama: '1' },
    { id: 'p3', nombre: 'DEMO TRES', cuarto: '300', cama: '1', archived: true },
  ]);
  const html = page.html();
  assert.ok(html.indexOf('DEMO UNO') < html.indexOf('DEMO DOS'));
  assert.ok(!html.includes('DEMO TRES'));
  for (const s of ['BH', 'QS', 'ES', 'PFH', 'TP', 'Gaso']) assert.ok(html.includes('>' + s + '<'), s);
  assert.match(html, /Repetir lo de hoy/);
  assert.match(html, /Copiar lista/);
  assert.ok(!/Interconsulta/.test(html));
});

test('today tab helper: day format matches facts.today', () => {
  assert.equal(today(), `${y}-${m}-${d}`);
});

test('today tab: arrived / not arrived per study, from today\'s lab sets', async () => {
  const day = today();
  page.setPatients([{ id: 'p1', nombre: 'DEMO UNO', cuarto: '312', cama: '1' }]);
  page.setLabHistory({ p1: [{ id: 's1', fecha: `${d}/${m}/${y}`, hora: '07:00', resLabs: ['BH\tHb 9'] }] });
  globalThis.window = { electronAPI: fakeApi }; // only while saving: app code checks `window` at load
  try { await page.putDoc('pedido', `${day}:p1`, { labs: ['BH', 'QS'], otros: ['USG renal'], at: 1 }); } finally { delete globalThis.window; }
  const out = page.todayHtml(day);
  assert.match(out, /BH llegó/);
  assert.match(out, /QS no ha llegado/);
  assert.match(out, /USG renal/);
  assert.ok(out.endsWith('|1'));
  assert.ok(saved.has(`${day}:p1`));
});
