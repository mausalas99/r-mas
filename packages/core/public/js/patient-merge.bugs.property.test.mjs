/**
 * Property tests from past fixes (fast-check, synthetic docs only):
 *  - b0ebda95: a pulled / merged nota or indicaciones doc keeps "Anteriores"
 *    copies from BOTH sides. A partial or empty incoming doc (no `anteriores`
 *    field, empty list, null) never wipes the copies the other side has, and
 *    per fecha the newest `guardada` survives.
 * (mergePatientDocuments, the old caller, is gone; the shared helper is tested.)
 */
import { test } from 'node:test';
import fc from 'fast-check';
import { withMergedAnteriores, anteriorKey, DOC_ANTERIORES_MAX } from './patient-merge.mjs';

const SEED = Number(process.env.FC_SEED || 20260719);
const RUNS = Number(process.env.FC_RUNS || 300);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

const iso = fc.integer({ min: 0, max: 400 }).map((d) => new Date(Date.UTC(2026, 0, 1) + d * 3600e3).toISOString());
const fechas = ['01/01/2026', '02/01/2026', '03/01/2026', '04/01/2026', '05/01/2026', '06/01/2026'];
const copy = fc.record({ fecha: fc.constantFrom(...fechas), guardada: iso, texto: fc.string({ maxLength: 5 }) });
const copies = fc.uniqueArray(copy, { maxLength: 6, selector: (c) => c.fecha });
// A doc side: full, partial (no anteriores field), empty list, or absent.
const side = fc.oneof(
  fc.record({ updatedAt: iso, texto: fc.string({ maxLength: 4 }), anteriores: copies }),
  fc.record({ updatedAt: iso, texto: fc.string({ maxLength: 4 }) }),
  fc.record({ updatedAt: iso, anteriores: fc.constant([]) }),
  fc.constant(null),
  fc.constant(undefined)
);
const winnerArb = fc.oneof(
  fc.record({ updatedAt: iso, texto: fc.string({ maxLength: 4 }), anteriores: copies }),
  fc.record({ updatedAt: iso, texto: fc.string({ maxLength: 4 }) }),
  fc.record({ updatedAt: iso, anteriores: fc.constant([]) })
);
const list = (d) => (d && Array.isArray(d.anteriores) ? d.anteriores : []);

test('property: a partial or empty side never wipes the other side\'s copies; newest guardada wins per fecha (b0ebda95)', () => {
  fc.assert(
    fc.property(winnerArb, side, (w, o) => {
      const r = withMergedAnteriores(w, o);
      const newest = new Map();
      for (const c of [...list(w), ...list(o)]) {
        const k = anteriorKey(c);
        if (!newest.has(k) || c.guardada > newest.get(k)) newest.set(k, c.guardada);
      }
      const got = new Map(list(r).map((c) => [anteriorKey(c), c.guardada]));
      if (newest.size > DOC_ANTERIORES_MAX) return true;
      return [...newest].every(([k, g]) => got.get(k) === g) && got.size === newest.size;
    }),
    opts()
  );
});

test('property: which side wins the doc does not change which copies survive (b0ebda95)', () => {
  fc.assert(
    fc.property(winnerArb, winnerArb, (a, b) => {
      const ks = (d) => list(d).map(anteriorKey).sort().join('|');
      return ks(withMergedAnteriores(a, b)) === ks(withMergedAnteriores(b, a));
    }),
    opts()
  );
});
