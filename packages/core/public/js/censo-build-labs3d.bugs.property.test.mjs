/**
 * Property tests from past fixes (fast-check, synthetic EGO chunks only):
 *  - a9cfe7f9: urine (EGO) text values (color, pH, Prot, Leu) stored in a
 *    set's "EGO:" chunk must show in the 3-day labs text, oldest to newest,
 *    with the "*" abnormal marker kept.
 */
import { test } from 'node:test';
import fc from 'fast-check';
import { labs3DiasText } from './censo-build.mjs';

const SEED = Number(process.env.FC_SEED || 20261113);
const RUNS = Number(process.env.FC_RUNS || 60);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

const color = fc.constantFrom('AMARILLO', 'AMBAR', 'PAJA');
const ph = fc.integer({ min: 50, max: 90 }).map((n) => (n / 10).toFixed(1));
const prot = fc.constantFrom('NEG', 'TRAZAS', '30', '100');
const star = fc.constantFrom('', '*');
const day = fc.record({ color, ph, phS: star, prot, protS: star });

test('property: EGO values of up to 3 days print oldest to newest with their * marker (a9cfe7f9)', () => {
  fc.assert(
    fc.property(fc.array(day, { minLength: 1, maxLength: 3 }), (days) => {
      const hist = days.map((d, i) => ({
        fecha: `0${i + 1}/01/2026`,
        hora: '08:00',
        resLabs: [`EGO:\n  ${d.color}  pH ${d.ph}${d.phS}\n  Prot ${d.prot}${d.protS}\n  Leu 0-2`],
        parsedBySection: {},
      }));
      const out = labs3DiasText('p1', () => hist);
      const line = (label, cells) => `${label}  ${cells.join(' · ')}`;
      return (
        out.includes(line('Color', days.map((d) => d.color))) &&
        out.includes(line('pH', days.map((d) => d.ph + d.phS))) &&
        out.includes(line('Prot', days.map((d) => d.prot + d.protS)))
      );
    }),
    opts()
  );
});
