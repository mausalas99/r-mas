import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';
import { PITCH_CULTIVO_URO_SOME, PITCH_CULTIVO_ASPIRADO_1805_SOME } from '../tour-pitch-cultivos-some.mjs';

/** Same shape as the trend lookup the lab panel builds: (section, field) → {trend, delta} | null. */

const S = (med, mic, interp) => ({ med, mic, interp });

/** Antibiogram rows + the optional "ext" (Cultivos cards): built fresh each call (ext holds row identities). */

/** resLab cultivo chunks as the lab output draws them: [text, sourceText]. */
const CULTIVO_CHUNKS = {
  withAtb: [
    'UROCULTIVO POR SONDA 05/05: PSEUDOMONAS AERUGINOSA\nCuenta: 50,000 UFC/mL\nATB\tAMIKACINA >32 R\nUSER SIMULADO\nLabo-12 Campo 1 AB 5',
    PITCH_CULTIVO_URO_SOME,
  ],
  noSource: ['UROCULTIVO POR SONDA 05/05: PSEUDOMONAS AERUGINOSA\nCuenta: 50,000 UFC/mL\nATB\tAMIKACINA >32 R', ''],
  twoChunks: [
    'ASPIRADO TRAQUEAL 18/05: ESCHERICHIA COLI · BLEE\nCuenta: 50,000 UFC/mL\nATB\n\nUROCULTIVO POR SONDA 05/05: PSEUDOMONAS AERUGINOSA\nATB',
    PITCH_CULTIVO_ASPIRADO_1805_SOME + '\n' + PITCH_CULTIVO_URO_SOME,
  ],
  escapes: ['CULTIVO 01/01: GERMEN <i> & "x"\nCuenta: <1', ''],
};

/** Text the "copy" buttons put on the clipboard (functions untouched by the port; pinned all the same). */
const COPY_CHUNKS = [
  'UROCULTIVO POR SONDA 05/05: PSEUDOMONAS AERUGINOSA · Preliminar\nCuenta: 50,000 UFC/mL\nATB\nAMIKACINA\n>32\tR\nUSER SIMULADO',
  'CULTIVO 01/01: X\nOtra línea sin ATB',
];
const COPY_SENS = [S('AMIKACINA', '>32', 'R'), S('PIP/TAZO', '<=16', 's'), S('GENTAMICINA', '', 'I')];

// One bundle, so the builders, the scenarios and the app state share the same instances.
const m = await loadJsx(import.meta.url, `
  import { renderEntry, renderEntryNodes, renderToken, isLabSectionHeaderHtml, isLabSectionHeaderNodes, nodesToHtml } from '../labs.js';
  import { buildAtbRisSummaryHtml, buildAtbRisSummaryNodes, formatCultivoCondensedForCopy, formatSensCrudasBlockForCopy } from '../labs-cultivo-atb.mjs';
  import { buildCultivoOutputNodes } from './expediente/expediente-cultivos-parse.mjs';
  import { buildCultivoAntibiogramCellNodes } from './expediente/expediente-cultivos-atb-ui.mjs';
  import { setLabHistory } from '../app-state.mjs';
  import { HNodes } from './expediente/expediente-cultivos-table-view.jsx';
  export { renderEntry, renderEntryNodes, renderToken, isLabSectionHeaderHtml, isLabSectionHeaderNodes, nodesToHtml };
  export { buildAtbRisSummaryHtml, buildAtbRisSummaryNodes, formatCultivoCondensedForCopy, formatSensCrudasBlockForCopy };
  export { buildCultivoOutputNodes };
  export const drawn = (nodes) => renderToString(<HNodes nodes={nodes} />);
  export const cellNodes = (c, pid, sets) => { setLabHistory({ [pid]: sets }); return buildCultivoAntibiogramCellNodes(c.r, c.pid); };
  export const settle = () => new Promise((r) => setTimeout(r, 100));`);
// The lazy CLSI data module loads after import; wait so the cell scenarios see it, as they did when the olds were taken.
await m.settle();

// Exact output of the string builders before they returned nodes (labs-display / labs-cultivo-atb / expediente-cultivos-*).
const { default: OLD } = await import('./lab-output-nodes.old.json', { with: { type: 'json' } });

// Preact escapes quotes in text and writes single-quoted attributes with double quotes; HTML reads both the same.

for (const [name, [text, source]] of Object.entries(CULTIVO_CHUNKS)) {
  test(`cultivo output chunk ${name}: one card per germ, escaped`, () => {
    const html = m.drawn(m.buildCultivoOutputNodes(text, source));
    assert.equal((html.match(/class="cult-card/g) || []).length, text.split(/\n\n+/).length);
    assert.ok(!html.includes('<i>'), 'germ text is escaped');
  });
}

test('cultivo output chunk: germ head, count in the head, antibiogram rows from the source', () => {
  const [text, source] = CULTIVO_CHUNKS.withAtb;
  const html = m.drawn(m.buildCultivoOutputNodes(text, source));
  assert.ok(html.includes('<span class="cult-germ">Pseudomonas aeruginosa</span>'));
  assert.ok(html.includes('<span class="cult-count">50,000 UFC/mL</span>'));
  assert.ok(html.includes('cult-abx-row'));
  assert.ok(!html.includes('Cuenta:'));
  assert.ok(!m.drawn(m.buildCultivoOutputNodes(CULTIVO_CHUNKS.noSource[0], '')).includes('cult-abx-mic'));
});

test('cultivo output chunk: a negative culture is one row', () => {
  const html = m.drawn(m.buildCultivoOutputNodes('HEMOCULTIVO (MIEMBRO SUPERIOR DERECHO) 13/11: CULTIVO NEGATIVO DESPUES DE 5 DIAS DE INCUBACION', ''));
  assert.ok(html.includes('<span class="cult-neg-name">Hemocultivo</span>'));
  assert.ok(html.includes('Miembro superior derecho · 13/11'));
  assert.ok(html.includes('Negativo a 5 días'));
});

test('cultivo output chunk: ATB summary without source becomes one row per group', () => {
  const html = m.drawn(m.buildCultivoOutputNodes('UROCULTIVO POR MICCION 13/11: ENTEROCOCCUS FAECALIS\nATB R: AMP | S: AMIK, GENT\nCuenta: +100,000 UFC/ML', ''));
  assert.ok(html.includes('<span class="cult-abx-name">AMIK</span>'));
  assert.ok(html.includes('cult-abx-row--r'));
  assert.ok(html.includes('2 sensibles'));
  assert.ok(html.includes('<span class="cult-count">+100,000 UFC/ML</span>'));
});

test('copied text is unchanged', () => {
  assert.deepEqual(COPY_CHUNKS.map((c) => m.formatCultivoCondensedForCopy(c, '')), OLD.copy.condensed);
  assert.equal(m.formatSensCrudasBlockForCopy(COPY_SENS), OLD.copy.sens);
});
