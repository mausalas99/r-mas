/**
 * Property tests from past fixes (fast-check, synthetic text only):
 *  - 8905cbce: runs of blank lines must not freeze the CITOQUIMICO / BACTERIOLOGIA
 *    block regexes, and the block must still stop at the next department header.
 *  - 7131728c: «CLORO= n» in a urine panel's COMENTARIO DE MUESTRA goes to the
 *    urine electrolytes line (EU), never to serum Cl.
 */
import { test } from 'node:test';
import fc from 'fast-check';
import { citoquimicoBlocksNormText_ } from './labs-fluidos.mjs';
import { parseExtendedLabPanels_ } from './labs-panel-parse.mjs';
import { parseElectrolitosOrina_ } from './labs-fluidos-misc.mjs';
import { parseESC_ } from './labs-chemistry.mjs';

const SEED = Number(process.env.FC_SEED || 20260927);
const RUNS = Number(process.env.FC_RUNS || 60);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

test('property: blank-line runs never freeze the block regexes (8905cbce)', () => {
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 4000 }), fc.constantFrom('CITOQUIMICO', 'BACTERIOLOGIA'), (n, head) => {
      const t0 = Date.now();
      const blanks = '\n'.repeat(n);
      if (head === 'CITOQUIMICO') citoquimicoBlocksNormText_(head + '\n' + blanks + 'x');
      else parseExtendedLabPanels_(head + '\n' + blanks + 'x');
      return Date.now() - t0 < 1000;
    }),
    opts()
  );
});

test('property: CITOQUIMICO block stops at the next department header whatever the blank lines (8905cbce)', () => {
  const header = fc.constantFrom('BIOMETRIA', 'QUIMICA CLINICA', 'HEMATOLOGIA', 'COAGULACION');
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 40 }), header, fc.integer({ min: 1, max: 99 }), (extra, h, v) => {
      const txt = 'CITOQUIMICO\nGLU ' + v + '\n' + '\n'.repeat(extra) + h + '\nHB 12';
      const blocks = citoquimicoBlocksNormText_(txt);
      return blocks.length === 1 && blocks[0].includes('GLU ' + v) && !blocks[0].includes('HB 12');
    }),
    opts()
  );
});

test('property: «CLORO= n» in urine comment goes to EU, not serum Cl (7131728c)', () => {
  const val = fc.tuple(fc.integer({ min: 1, max: 300 }), fc.integer({ min: 0, max: 9 })).map(([a, b]) => a + '.' + b);
  fc.assert(
    fc.property(val, fc.constantFrom('=', ':'), (cl, sep) => {
      const r = `POTASIO EN ORINA\t\nB\n30\nmmol/L\t40 - 80\nSODIO EN ORINA\t\nB\n59\nmmol/L\t80 - 180\nCREATININA EN ORINA\t\nA\n106.53\nmg/dL\t0.00 - 0.00\nCOMENTARIO DE MUESTRA\t\n*\nCLORO${sep} ${cl}`;
      const eu = parseElectrolitosOrina_(r);
      return eu.startsWith('EU\t') && eu.includes('Cl ' + cl) && parseESC_(r, {}) === '';
    }),
    opts()
  );
});
