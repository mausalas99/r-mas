/**
 * Property tests from past fixes (fast-check, synthetic text only):
 *  - 1dd1ef58: a parasitology (heces) paste must not leak into other sections.
 *    ERITROCITOS in the stool block is not BH RBC (the next number, the lab
 *    doctor's license, was read as RBC) and the signature line after an empty
 *    OBSERVACIONES row is not the Obs value.
 */
import { test } from 'node:test';
import fc from 'fast-check';
import { procesarLabs } from './labs.js';

const SEED = Number(process.env.FC_SEED || 20260928);
const RUNS = Number(process.env.FC_RUNS || 60);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

const word = fc.constantFrom('NEGATIVO', 'ESCASAS', 'MODERADAS', 'ABUNDANTES');
const sig = fc.constantFrom('DR.', 'DRA.', 'Q.F.B.');
const name = fc.constantFrom('FICTICIO EJEMPLO', 'SINTETICO PRUEBA', 'GENERICO SUPUESTO');
const cedula = fc.integer({ min: 1000000, max: 99999999 });

function heces({ pH, prot, glu, leu, eri, grasa, fib, copro, s, n, ced, obs }) {
  const row = (k, v, ref = 'NEGATIVO') => `${k}\n*\n${v}\n${ref}\n`;
  return (
    'Expediente:\t9000017-4\tSolicitud:\t9000000022\nNombre:\tGENERICO SUPUESTO CASOAN\nSexo:\tMASCULINO\n\n' +
    'PARASITOLOGIA\nEstudio\t\tResultado\tUnidades\tValor de Referencia\nFISICOQUIMICO DE HECES\n' +
    row('ASPECTO', '6', 'TIPO 3 Y 4 G.BRISTOL') +
    row('PH', pH.toFixed(1), '7.0') +
    row('PROTEINAS', prot) +
    row('GLUCOSA', glu) +
    row('LEUCOCITOS', leu) +
    row('ERITROCITOS', eri) +
    row('GRASA', grasa) +
    row('FIBRAS MUSCULARES', fib) +
    row('COPROPARASITOSCOPICO INMEDIATO', copro) +
    `OBSERVACIONES\n${obs}\n${s} ${n}\nCED. PROF. ${ced}\n`
  );
}
const hecesArb = fc.record({
  pH: fc.double({ min: 5, max: 8, noNaN: true }),
  prot: word, glu: word, leu: word, eri: word, grasa: word, fib: word, copro: word,
  s: sig, n: name, ced: cedula,
  obs: fc.constant('*'),
});

test('property: a stool-only report never yields a BH row nor a signature in HECES Obs (1dd1ef58)', () => {
  fc.assert(
    fc.property(hecesArb, (r) => {
      const { resLabs } = procesarLabs(heces(r));
      if (resLabs.some((l) => l.startsWith('BH'))) return false;
      const h = resLabs.find((l) => l.startsWith('HECES'));
      return !!h && !/DRA?\.|Q\.F\.B|CED|Obs/.test(h) && !h.includes(String(r.ced));
    }),
    opts()
  );
});
