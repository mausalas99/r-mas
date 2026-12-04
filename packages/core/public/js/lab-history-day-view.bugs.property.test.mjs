/**
 * Property tests from past fixes (fast-check, synthetic lab rows only):
 *  - d638a817: day view of lab sets.
 *    - a report with GASES + other studies is not gas-only: a later ESC-only
 *      report stays its own toma.
 *    - an hour-less copy whose rows all sit in a timed report is dropped.
 *    - a row repeated across tomas of one day shows only in the earliest.
 *    - merging ESC rows: the newest value of an analyte wins, flagged or not.
 */
import { test } from 'node:test';
import fc from 'fast-check';
import { clusterDayLabSets } from './lab-history-day-view.mjs';

const SEED = Number(process.env.FC_SEED || 20261119);
const RUNS = Number(process.env.FC_RUNS || 60);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

const FECHA = '18/11/2026';
const num = (lo, hi) => fc.integer({ min: lo * 10, max: hi * 10 }).map((n) => (n / 10).toFixed(1));
const flag = fc.constantFrom('', '*');
const hhmm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

test('property: a full report with GASES and a later ESC-only report stay two tomas (d638a817)', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 8 * 60 }),
      fc.integer({ min: 6 * 60, max: 10 * 60 }),
      num(120, 150), num(2, 7), num(7, 7.5), num(20, 60),
      (m1, gap, na, k1, ph, pco2) => {
        const k2 = (Number(k1) + 1).toFixed(1); // distinct from k1: an identical row would be deduped by design
        const am = { id: '1', fecha: FECHA, hora: hhmm(m1), resLabs: ['BH\tHb 9.1', 'QS\tGlu 92', `ESC\tNa ${na} K ${k1}`, `GASES\tpH ${ph} pCO2 ${pco2}`], sourceText: 'x' };
        const pm = { id: '2', fecha: FECHA, hora: hhmm(m1 + gap), resLabs: [`ESC\tNa ${na} K ${k2}`], sourceText: 'y' };
        return clusterDayLabSets([pm, am]).length === 2;
      }
    ),
    opts()
  );
});

test('property: hour-less partial copy of a timed report never adds a group (d638a817)', () => {
  const pool = ['BH: Hb 8.45', 'QS: Glu 97', 'ESC\tNa 136 K 4.1', 'PFH\tAlb 3.1'];
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 22 * 60 }), fc.subarray(pool, { minLength: 1 }), (m, sub) => {
      const timed = { fecha: FECHA, hora: hhmm(m), resLabs: pool, sourceText: 'x' };
      const bare = { fecha: FECHA, hora: '', resLabs: sub, sourceText: 'x' };
      return clusterDayLabSets([timed, bare]).length === 1;
    }),
    opts()
  );
});

test('property: a row repeated across tomas of one day shows only in the earliest (d638a817)', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 6 * 60 }),
      fc.integer({ min: 4 * 60, max: 9 * 60 }),
      num(5, 15), num(60, 200), num(60, 200),
      (m1, gap, hb, g1, g2) => {
        const shared = `BH: Hb ${hb}`;
        const a = { fecha: FECHA, hora: hhmm(m1), resLabs: [shared, `QS: Glu ${g1}`], sourceText: 'x' };
        const b = { fecha: FECHA, hora: hhmm(m1 + gap), resLabs: [shared, `QS: Glu ${g2}.5`], sourceText: 'y' };
        const groups = clusterDayLabSets([a, b]);
        const holders = groups.filter((g) => g.resLabs.includes(shared));
        return holders.length === 1 && holders[0].hora === a.hora;
      }
    ),
    opts()
  );
});

test('property: the newest ESC value of an analyte wins inside one merged group, flagged or not (d638a817)', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 20 * 60 }),
      fc.integer({ min: 20, max: 60 }),
      num(2, 7), flag, num(2, 7), flag,
      (m, gap, kOld, fOld, kNew, fNew) => {
        const old = { fecha: FECHA, hora: hhmm(m), resLabs: [`ESC\tNa 136 K ${kOld}${fOld}`], sourceText: 'x' };
        const nu = { fecha: FECHA, hora: hhmm(m + gap), resLabs: [`ESC\tNa 134 K ${kNew}${fNew}`], sourceText: 'y' };
        const groups = clusterDayLabSets([nu, old]);
        const esc = groups.flatMap((g) => g.resLabs).filter((r) => r.startsWith('ESC'));
        return esc.length === 1 && /K (\S+)/.exec(esc[0])[1] === kNew + fNew;
      }
    ),
    opts()
  );
});
