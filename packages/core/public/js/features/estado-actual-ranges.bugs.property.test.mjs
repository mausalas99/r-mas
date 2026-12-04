/**
 * Property tests from past fixes (fast-check, synthetic vitals only):
 *  - 7d44e436: isVitalKeyAltered covers base signs, their Extra/Peak twins and
 *    glucose with the same range check (Guardia census and Inicio de turno list
 *    only out-of-range readings through it).
 */
import { test } from 'node:test';
import fc from 'fast-check';
import { isVitalKeyAltered } from './estado-actual-ranges.mjs';

const SEED = Number(process.env.FC_SEED || 20260929);
const RUNS = Number(process.env.FC_RUNS || 200);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

// Independent oracle (tas 90-140, tad 60-90, fc 60-100, fr 12-20, temp 36-37.5, sat >= 94, glu 70-180).
const OUT = {
  tas: (v) => v < 90 || v > 140,
  tad: (v) => v < 60 || v > 90,
  fc: (v) => v < 60 || v > 100,
  fr: (v) => v < 12 || v > 20,
  temp: (v) => v < 36 || v > 37.5,
  sat: (v) => v < 94,
  glu: (v) => v < 70 || v > 180,
};

test('property: Extra/Peak twins and glu are altered exactly when out of range (7d44e436)', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...Object.keys(OUT)),
      fc.constantFrom('', 'Extra', 'Peak'),
      fc.integer({ min: 300, max: 2200 }).map((n) => n / 10),
      (base, suffix, v) => {
        if (base === 'glu' && suffix) return true;
        return isVitalKeyAltered(base + suffix, v) === OUT[base](v);
      }
    ),
    opts()
  );
});
