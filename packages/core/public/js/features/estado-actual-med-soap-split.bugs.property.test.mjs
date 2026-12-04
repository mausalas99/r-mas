/**
 * Property tests from past fixes (fast-check, synthetic med lines only):
 *  - 5756d2b9: the NM split for SOAP keeps basal and PREPRANDIAL insulin lines
 *    (in input order), drops only rescate and bomba lines, and leaves
 *    non-diabetic meds in "other".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { partitionNmMedsForSoap } from './estado-actual-med-soap-split.mjs';

const SEED = Number(process.env.FC_SEED || 20260928);
const RUNS = Number(process.env.FC_RUNS || 100);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

const u = fc.integer({ min: 1, max: 60 });
const kept = fc.oneof(
  u.map((n) => `INSULINA GLARGINA ${n} U SC C/24H`),
  u.map((n) => `INSULINA PREPRANDIAL: ${n} U PREVIO A COMIDAS`)
);
const dropped = fc.constantFrom('RESCATES DE INSULINA', 'BOMBA DE INSULINA');
const other = fc.constantFrom('OMEPRAZOL 40 MG', 'LOSARTAN 50 MG', 'ENOXAPARINA 40 MG');

test('property: preprandial and basal insulin stay in SOAP insulin; rescate/bomba and other meds never do (5756d2b9)', () => {
  fc.assert(
    fc.property(
      fc.array(fc.oneof(kept.map((s) => ['k', s]), dropped.map((s) => ['d', s]), other.map((s) => ['o', s])), { minLength: 1, maxLength: 8 }),
      (items) => {
        const p = partitionNmMedsForSoap(items.map((i) => i[1]).join(' | '));
        const pick = (t) => items.filter((i) => i[0] === t).map((i) => i[1]).join(' | ');
        assert.equal(p.insulin, pick('k'));
        assert.equal(p.other, pick('o'));
      }
    ),
    opts()
  );
});
