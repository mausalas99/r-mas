import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

// The module imports a .jsx view, so it is bundled like the view tests.
const { todayLabRows } = await loadJsx(import.meta.url, `export { todayLabRows } from './expediente-listado.mjs';`);

const set = (fecha, hora, parsedBySection) => ({ fecha, hora, parsedBySection });
const NOW = new Date(2026, 11, 13, 9, 0);

test('today values carry the previous one from an earlier day, never from today', () => {
  const rows = todayLabRows([
    set('12/12/2026', '07:00', { BH: { Leu: '16.8' } }),
    set('13/12/2026', '06:00', { BH: { Leu: '11' }, QS: { Cr: '0.9' } }),
    set('13/12/2026', '08:00', { BH: { Leu: '10.1*' } }),
  ], NOW);
  assert.deepEqual(rows.map((r) => [r.key, r.vs, r.phrase]), [
    ['BH.Leu', '12/12', 'LEUCOCITOS DE 16.8 A 10.1 K/µL'],
    ['QS.Cr', '', 'CREATININA 0.9 MG/DL'],
  ]);
});

test('no lab set today gives no rows', () => {
  assert.deepEqual(todayLabRows([set('12/12/2026', '07:00', { BH: { Hb: '12' } })], NOW), []);
});
