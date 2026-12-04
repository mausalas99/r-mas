/**
 * Property tests from past fixes (fast-check, synthetic vitals only):
 *  - 7d44e436: the shared vitals time axis.
 *    - a timed reading is "altered" only when out of range (a time is not a flag).
 *    - readings group by their own time, not by their position in each sign list.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { buildSharedVitalRows } from './estado-actual-charts-series.mjs';

const SEED = Number(process.env.FC_SEED || 20260929);
const RUNS = Number(process.env.FC_RUNS || 80);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

// Independent oracle for the ranges (tas 90-140, fc 60-100, sat >= 94).
const OUT = { tas: (v) => v < 90 || v > 140, fc: (v) => v < 60 || v > 100, sat: (v) => v < 94 };
const VAL = { tas: [70, 180], fc: [40, 140], sat: [80, 100] };
const KEYS = ['tas', 'fc', 'sat'];
const hour = (h) => String(h).padStart(2, '0') + ':00';

const reading = (k) => fc.integer({ min: VAL[k][0], max: VAL[k][1] });
// per sign: distinct hours (sorted; the app keeps at most 4 per sign per registro) with a value each
const series = (k) =>
  fc.uniqueArray(fc.integer({ min: 0, max: 23 }), { maxLength: 4 }).chain((hs) =>
    fc.tuple(...hs.sort((a, b) => a - b).map((h) => reading(k).map((value) => ({ value, time: hour(h) }))))
  );
const registro = fc.record({ tas: series('tas'), fc: series('fc'), sat: series('sat') });
const histOf = (vitalSeries) => [{ recordedAt: new Date(2026, 9, 2, 23, 59).toISOString(), vitalSeries }];

test('property: a timed reading is altered only when out of range (7d44e436)', () => {
  fc.assert(
    fc.property(registro, (vs) => {
      const rows = buildSharedVitalRows(histOf(vs), KEYS);
      return rows.every((r) => Object.entries(r.vitalPoint).every(([k, p]) => p.altered === OUT[k](p.value)));
    }),
    opts()
  );
});

test('property: readings group by their own time: one point per distinct time, holding exactly the signs read then (7d44e436)', () => {
  fc.assert(
    fc.property(registro, (vs) => {
      const expected = {};
      KEYS.forEach((k) => vs[k].forEach((rd) => ((expected[rd.time] ||= []).push(k))));
      const rows = buildSharedVitalRows(histOf(vs), KEYS);
      const got = rows.map((r) => [String(new Date(r.recordedAt).getHours()).padStart(2, '0') + ':00', Object.keys(r.vitalPoint).sort()]);
      const want = Object.keys(expected).sort().map((t) => [t, expected[t].sort()]);
      assert.deepEqual(got, want);
    }),
    opts()
  );
});
