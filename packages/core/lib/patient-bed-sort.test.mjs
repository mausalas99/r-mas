import test from 'node:test';
import assert from 'node:assert/strict';
import { comparePatientsByBed } from './patient-bed-sort.mjs';

const ORDER = ['4-1-1', '4-1-2', '4-2-1', '4-2-2', '4-3-2', '4-4-2', '4-5', '4-7', '4-8', '4-9', '4-10', '4-11', '4-12', '5-1-1', '5-4-1', '5-4-2', '5-9'];
const split = {
  'floor | room-bed': (b) => { const [floor, ...rest] = b.split('-'); return { cuarto: floor, cama: rest.join('-') }; },
  'floor-room | bed': (b) => { const n = b.split('-'); return { cuarto: n.slice(0, 2).join('-'), cama: n[2] || '' }; },
  'one label': (b) => ({ bed_label: b }),
};

for (const [how, toPatient] of Object.entries(split)) {
  test(`Torre beds sort by floor, room, bed (${how})`, () => {
    const shuffled = ORDER.map((b, i) => ({ b, ...toPatient(b), k: (i * 7) % ORDER.length })).sort((x, y) => x.k - y.k);
    assert.deepEqual(shuffled.sort(comparePatientsByBed).map((p) => p.b), ORDER);
  });
}

test('a patient with no bed goes last', () => {
  const rows = [{ nombre: 'A' }, { nombre: 'B', cuarto: '207', cama: '4' }, { nombre: 'C', bed_label: '—' }];
  assert.deepEqual(rows.sort(comparePatientsByBed).map((p) => p.nombre), ['B', 'A', 'C']);
});
