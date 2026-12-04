/**
 * Invariants of acceso-fecha conversions and lab-set date helpers (fast-check).
 *  - ISO -> display -> input value round-trips
 *  - DMY -> input value -> display gives zero-padded DMY
 *  - isValidLabFecha accepts everything normalizeFecha-style formats produce; repairedLabFecha is always valid
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { accesoFechaToDateInputValue, dateInputValueToAccesoFecha, formatAccesoFechaDisplay } from './patient-date-fields.mjs';
import { formatDMYDate, repairedLabFecha, isValidLabFecha, inferFechaLabSetFromId } from './lab-set-date.mjs';

const cfg = { seed: 20261203, numRuns: Number(process.env.FC_RUNS || 2000) };
const iso = fc.date({ min: new Date('1900-01-02'), max: new Date('2199-12-30'), noInvalidDate: true }).map((d) => d.toISOString().slice(0, 10));

test('INV ISO accepted by the input converter is unchanged (input(iso) === iso)', () => {
  fc.assert(fc.property(iso, (s) => { assert.equal(accesoFechaToDateInputValue(s), s); assert.equal(dateInputValueToAccesoFecha(s), s); }), cfg);
});

test('INV display is DMY and parses back: input(display(iso)) === iso', () => {
  fc.assert(fc.property(iso, (s) => assert.equal(accesoFechaToDateInputValue(formatAccesoFechaDisplay(s)), s)), cfg);
});

test('INV legacy d/m/yyyy -> input value is a padded ISO that displays as dd/mm/yyyy', () => {
  const dmy = fc.tuple(fc.integer({ min: 1, max: 31 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1000, max: 9999 }));
  fc.assert(
    fc.property(dmy, ([d, m, y]) => {
      const v = accesoFechaToDateInputValue(`${d}/${m}/${y}`);
      assert.match(v, /^\d{4}-\d{2}-\d{2}$/);
      assert.equal(formatAccesoFechaDisplay(v), `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`);
    }),
    cfg
  );
});

test('INV total + converters only output "" or ISO', () => {
  fc.assert(
    fc.property(fc.anything(), (x) => {
      assert.match(accesoFechaToDateInputValue(x), /^(\d{4}-\d{2}-\d{2})?$/);
      assert.match(dateInputValueToAccesoFecha(x), /^(\d{4}-\d{2}-\d{2})?$/);
      formatAccesoFechaDisplay(x);
    }),
    cfg
  );
});

test('INV formatDMYDate output is always valid per isValidLabFecha', () => {
  fc.assert(fc.property(fc.date({ min: new Date('1970-01-02'), max: new Date('2999-01-01'), noInvalidDate: true }), (d) => assert.ok(isValidLabFecha(formatDMYDate(d)))), cfg);
});

test('INV repairedLabFecha(set) is always a valid fecha', () => {
  const set = fc.record(
    { id: fc.oneof(fc.string({ maxLength: 15 }), fc.integer({ min: 0, max: 4e12 }).map(String)), fecha: fc.string({ maxLength: 8 }), updatedAt: fc.oneof(fc.constant(''), fc.date({ min: new Date('1970-01-02'), max: new Date('2999-01-01'), noInvalidDate: true }).map((d) => d.toISOString())) },
    { requiredKeys: [] }
  );
  fc.assert(fc.property(set, (s) => assert.ok(isValidLabFecha(repairedLabFecha(s)), JSON.stringify(s))), cfg);
});

test('INV inferFechaLabSetFromId is "" for Anterior and never throws', () => {
  fc.assert(fc.property(fc.anything(), (s) => { inferFechaLabSetFromId(s); }), cfg);
  assert.equal(inferFechaLabSetFromId({ fecha: 'Anterior', id: '1700000000000' }), '');
});
