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
  fc.assert(fc.property(dmy, (x) => assert.match(normalizeFechaLabHistory(x), /^\d{2}\/\d{2}\/\d{4}$/)), cfg);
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
    fc.property(dmy, fc.integer({ min: 0, max: 1438 }), (d, mins) => {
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
