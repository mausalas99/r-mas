/**
 * a7c99073: «µG» must never upper-case to Greek «ΜG» (reads as MG, 1000x dose).
 * Property: any micro sign in a pasted pharmacy row leaves no Greek/micro letter
 * in the parsed dose, and the dose never reads as MG.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { parseSomePharmMonthPaste } from './med-pharm-profile-core.mjs';
import { parseMedicationPaste } from './med-receta-parse.mjs';

const SEED = Number(process.env.FC_SEED || 20260927);
const RUNS = Number(process.env.FC_RUNS || 100);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });
const micro = fc.constantFrom('µ', 'μ');
const GREEK = /[µμΜ]/;

test('property: pharm month paste never keeps a micro sign in the dose (a7c99073)', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 999 }), micro, fc.array(fc.integer({ min: 1, max: 28 }), { minLength: 1, maxLength: 5 }), (n, mu, days) => {
      const header = ['Medicamento', 'Dosis', 'Frec', 'Via'].concat(Array.from({ length: 28 }, (_, i) => String(i + 1))).join('\t');
      const cells = Array.from({ length: 28 }, (_, i) => (days.includes(i + 1) ? '1' : '-'));
      const row = ['FENTANILO', n + ' ' + mu + 'G', 'Q8H', 'IV'].concat(cells).join('\t');
      const out = parseSomePharmMonthPaste(header + '\n' + row, { year: 2026, monthIndex: 1 });
      return out.rows.length === 1 && !GREEK.test(out.rows[0].dosis) && !/\bMG\b/i.test(out.rows[0].dosis);
    }),
    opts()
  );
});

test('property: medication paste never turns µG into MG (a7c99073)', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 999 }), micro, (n, mu) => {
      const line = `02/05/2026 08:31:32 a.m.\tMEDICAMENTOS\tFENTANILO AMPOLLETA\tVIA INTRAVENOSA\t${n} ${mu}G //\tCADA 8 HORAS\tNW`;
      const r = parseMedicationPaste(line);
      const d = r.items[0].dosisRaw.toUpperCase();
      assert.ok(!GREEK.test(d) && !/\bMG\b/.test(d), d);
      return /\bMCG\b/.test(d);
    }),
    opts()
  );
});
