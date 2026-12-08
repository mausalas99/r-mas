/**
 * Invariants of the lab date/time helpers (fast-check).
 *  - normalizeFechaLabHistory and normalizeHoraLabHistory are idempotent
 *  - normalizing a date never changes the instant it parses to
 *  - hora is clamped to 00:00-23:59
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { normalizeFechaLabHistory, normalizeHoraLabHistory, parseFechaLabToMs } from './tend-core.mjs';

const cfg = { seed: 20261203, numRuns: Number(process.env.FC_RUNS || 2000) };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const dmy = fc
  .tuple(fc.integer({ min: 1, max: 31 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 2000, max: 2099 }), fc.constantFrom('/', '-'), fc.boolean())
  .map(([d, m, y, sep, short]) => d + sep + m + sep + (short ? String(y).slice(2) : y));
const validDmy = dmy.filter((x) => parseFechaLabToMs(x) != null); // drops 31/02 and the like
const en = fc
  .tuple(fc.integer({ min: 1, max: 31 }), fc.integer({ min: 0, max: 11 }), fc.integer({ min: 2000, max: 2099 }))
  .map(([d, m, y]) => MON[m] + ' ' + d + ' ' + y);
const fecha = fc.oneof(dmy, en, fc.constant('Anterior'), fc.constant(''), fc.string({ maxLength: 12 }));
const hora = fc.oneof(
  fc.tuple(fc.integer({ min: 0, max: 99 }), fc.integer({ min: 0, max: 99 }), fc.option(fc.integer({ min: 0, max: 99 })))
    .map(([h, m, s]) => h + ':' + String(m).padStart(2, '0') + (s == null ? '' : ':' + String(s).padStart(2, '0'))),
  fc.string({ maxLength: 8 })
);

test('INV normalizeFecha idempotent: n(n(x)) === n(x)', () => {
  fc.assert(fc.property(fecha, (x) => assert.equal(normalizeFechaLabHistory(normalizeFechaLabHistory(x)), normalizeFechaLabHistory(x))), cfg);
});

test('INV normalizeFecha keeps the instant: parse(n(x)) === parse(x)', () => {
  fc.assert(fc.property(fecha, hora, (x, h) => assert.equal(parseFechaLabToMs(normalizeFechaLabHistory(x), h), parseFechaLabToMs(x, h))), cfg);
});

test('INV normalizeFecha output for d/m/y is dd/mm/yyyy', () => {
  fc.assert(fc.property(validDmy, (x) => assert.match(normalizeFechaLabHistory(x), /^\d{2}\/\d{2}\/\d{4}$/)), cfg);
});

test('INV normalizeHora idempotent and always "" or in range HH:MM', () => {
  fc.assert(
    fc.property(hora, (x) => {
      const n = normalizeHoraLabHistory(x);
      assert.equal(normalizeHoraLabHistory(n), n);
      if (n) {
        assert.match(n, /^\d{2}:\d{2}$/);
        assert.ok(n.slice(0, 2) <= '23' && n.slice(3) <= '59');
      }
    }),
    cfg
  );
});

test('INV parseFechaLabToMs is monotone in hora for a fixed valid day', () => {
  fc.assert(
    fc.property(validDmy, fc.integer({ min: 0, max: 1438 }), (d, mins) => {
      const hh = (n) => String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0');
      assert.ok(parseFechaLabToMs(d, hh(mins + 1)) > parseFechaLabToMs(d, hh(mins)));
    }),
    cfg
  );
});

test('INV total: never throws on arbitrary input', () => {
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.integer(), fc.constant(null), fc.constant(undefined)), fc.oneof(fc.string(), fc.integer(), fc.constant(null), fc.constant(undefined)), (a, b) => {
      normalizeFechaLabHistory(a); normalizeHoraLabHistory(b); parseFechaLabToMs(a, b);
    }),
    cfg
  );
});

// Clock fixed at 2027-01-02: a date with no year is never in the future.
const jan2 = new Date(2027, 0, 2, 12);
const yearless = [
  ['30/12', '30/12/2026'],
  ['02/01', '02/01/2027'],
  ['05/01', '05/01/2026'], // later than today, so last year
];

test('date with no year takes the newest year that is not in the future', () => {
  for (const [raw, full] of yearless) {
    assert.equal(normalizeFechaLabHistory(raw, jan2), full);
    assert.equal(parseFechaLabToMs(raw, '', jan2), parseFechaLabToMs(full, ''));
  }
});

test('29/02 with no year takes last year only when that year has it', () => {
  assert.equal(normalizeFechaLabHistory('29/02', new Date(2029, 0, 2)), '29/02/2028');
  assert.equal(parseFechaLabToMs('29/02', '', jan2), null);
});

test('impossible dates are rejected', () => {
  for (const raw of ['31/02', '31/02/2026', 'Feb 31 2026', '10/13/2026', '00/01/2026']) {
    assert.equal(parseFechaLabToMs(raw, '', jan2), null, raw);
    assert.equal(normalizeFechaLabHistory(raw, jan2), raw);
  }
});

test('a date with a year does not depend on the clock', () => {
  assert.equal(normalizeFechaLabHistory('30/12/2027', jan2), '30/12/2027');
  assert.equal(parseFechaLabToMs('30/12/27', '08:30', jan2), new Date(2027, 11, 30, 8, 30).getTime());
});
