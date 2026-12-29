import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRows, filterRows, countRows, germTable, cultureCell } from './infecciones-model.mjs';

const TODAY = '2026-05-10';
const cx = (o) => ({ type: 'Urocultivo', kind: 'uro', day: '2026-05-08', state: 'final', organism: '', resistance: '', sensitivity: [], isNew: false, ...o });
const sens = (o) => Object.entries(o).map(([drug, result]) => ({ drug, result }));

test('rows: only patients with an antibiotic, longest first, unknown day last', () => {
  const rows = buildRows([
    { id: 1, bed: '3 · 2', name: 'DEMO UNO', abx: [{ name: 'Cefepime', day: 2 }], cultures: [] },
    { id: 2, bed: '', name: 'DEMO DOS', abx: [], cultures: [] },
    { id: 3, bed: '', name: 'DEMO TRES', abx: [{ name: 'Meropenem', day: 9 }, { name: 'Vancomicina', day: 4 }], cultures: [cx({ state: 'pendiente', day: '2026-05-08' })] },
    { id: 4, bed: '', name: 'DEMO CUATRO', abx: [{ name: 'Ertapenem', day: null }], cultures: [cx({ isNew: true, organism: 'ESCHERICHIA COLI', resistance: 'BLEE' })] },
  ], TODAY);
  assert.deepEqual(rows.map((r) => r.id), [3, 1, 4]);
  assert.equal(rows[0].abx, 'Meropenem + Vancomicina');
  assert.equal(rows[0].day, 9);
  assert.equal(rows[0].cx.tagText, 'Pendiente, 2 días');
  assert.equal(rows[2].cx.text, 'Urocultivo: Escherichia coli BLEE');
  assert.deepEqual(countRows(rows), { todos: 3, nuevo: 1, pend: 1, largo: 1 });
  assert.deepEqual(filterRows(rows, 'largo').map((r) => r.id), [3]);
  assert.equal(cultureCell([], TODAY), null);
});

test('germs: one isolate per germ per patient, no percent under 10', () => {
  const ec = (r) => cx({ organism: 'ESCHERICHIA COLI', sensitivity: sens(r) });
  const entries = [
    { id: 1, cultures: [ec({ MEROPENEM: 'S', CEFTRIAXONA: 'R' }), ec({ MEROPENEM: 'R' })] }, // second is older or same day: still one isolate
    { id: 2, cultures: [ec({ MEROPENEM: 'S' }), cx({ kind: 'gram', organism: 'COCOS GRAM +' })] },
    { id: 3, cultures: [cx({ organism: '' })] },
    { id: 4, cultures: [] },
  ];
  const t = germTable(entries);
  assert.equal(t.patients, 4);
  assert.equal(t.withGerm, 2);
  assert.equal(t.isolates, 2);
  assert.equal(t.rows.length, 1);
  assert.equal(t.rows[0].germ, 'Escherichia coli');
  assert.equal(t.rows[0].n, 2);
  assert.deepEqual(t.rows[0].cells.MEROPENEM, { s: 2, t: 2, pct: null });
  assert.deepEqual(t.rows[0].cells.CEFTRIAXONA, { s: 0, t: 1, pct: null });
  assert.equal(t.drugs[0], 'MEROPENEM');
});

test('germs: percent from 10 tested', () => {
  const entries = Array.from({ length: 10 }, (_, i) => ({ id: i, cultures: [cx({ organism: 'KLEBSIELLA PNEUMONIAE', sensitivity: sens({ AMIKACINA: i < 7 ? 'S' : 'R' }) })] }));
  const c = germTable(entries).rows[0].cells.AMIKACINA;
  assert.deepEqual(c, { s: 7, t: 10, pct: 70 });
  assert.deepEqual(germTable([]).rows, []);
});
