import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

// The real panel code, with the two drawing files stubbed and the calculator setting on: there is no DOM here.
const built = await esbuild.build({
  stdin: {
    contents: `export { renderVpoPanel } from './vpo-panel.mjs';
      export * as app from '../app-state.mjs';
      export { buildScaleLines } from '../vpo-calc.mjs';
      export { emptyVpoState } from '../vpo-data.mjs';
      export { buildVpoRiskBlock } from '../vpo-text.mjs';`,
    resolveDir: path.dirname(fileURLToPath(import.meta.url)),
  },
  bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', jsxImportSource: 'preact',
  plugins: [{
    name: 'no-draw',
    setup(b) {
      b.onLoad({ filter: /vpo-panel-view\.jsx$/ }, () => ({ contents: 'export const drawVpoPanel = (m, p) => { m.drawn = p; }, drawVpoNoPatient = () => {}, drawVpoDxList = () => {};' }));
      b.onResolve({ filter: /profile-prefs\.mjs$/ }, (a) => (a.importer.endsWith('vpo-panel.mjs') ? { path: 'on', namespace: 'calc-on' } : undefined));
      b.onLoad({ filter: /.*/, namespace: 'calc-on' }, () => ({ contents: 'export const isVpoCalculatorEnabled = () => true;' }));
      b.onLoad({ filter: /vpo-calc-form\.jsx$/ }, () => ({ contents: 'export const mountCalcForm = () => {}, unmountCalcForm = () => {}, focusMissingInput = () => {};' }));
    },
  }],
});
const m = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

/** A saved VPO from before this change: RCRI calculated, no note of how. */
function saved(extra) {
  const state = Object.assign(m.emptyVpoState(), { edad: '64', creatinina: '1.0', hemoglobina: '13', asaKey: 'asa-ii', procedureId: 'gupta-foregut-hpb' });
  state.scaleResults.rcri = m.buildScaleLines(state).rcri.text;
  return Object.assign(state, { editedAt: '2026-01-01T00:00:00.000Z' }, extra);
}

function open(doc) {
  const on = {};
  const form = { addEventListener: (type, fn) => { on[type] = fn; } };
  const mount = { querySelector: (s) => (s === '.vpo-form' ? form : null), querySelectorAll: () => [], addEventListener() {} };
  m.app.setVpoByPatient({ p1: doc });
  m.app.noteArtifactBaseline('vpo', 'p1', doc);
  m.renderVpoPanel(mount, 'p1');
  return { on, mount, stored: () => m.app.getVpoByPatient().p1 };
}

test('opening, drawing and copying a stale result leaves the stored VPO byte-equal, clock included', () => {
  // A first open fills the defaults the app adds; the saved copy then holds a stale number.
  const first = open(saved());
  const doc = structuredClone(first.stored());
  // Caprini is current, RCRI is not: neither may write anything.
  doc.scaleResults.caprini = m.buildScaleLines(doc).caprini.text;
  assert.ok(doc.scaleResults.caprini);
  doc.calc = Object.assign({ touched: {} }, doc.calc);
  doc.calc.results = { rcri: { text: doc.scaleResults.rcri, inputs: ['creatinina'] } };
  doc.creatinina = '640';
  const before = JSON.stringify(doc);
  const panel = open(doc);
  const copy = m.buildVpoRiskBlock(panel.stored());
  m.app.stampArtifactEditClocks('p1');
  assert.ok(!copy.includes(doc.scaleResults.rcri), copy);
  assert.equal(JSON.stringify(panel.stored()), before);
});

test('a person changing creatinine recalculates an old result and moves the clock', (t) => {
  // The save and redraw timers need a DOM: held, never run.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const panel = open(saved());
  const old = panel.stored().scaleResults.rcri;
  const el = { value: '3.0', type: 'text', getAttribute: (a) => (a === 'data-vpo-field' ? 'creatinina' : null) };
  panel.on.input({ target: el });
  panel.on.change({ target: el });
  m.app.stampArtifactEditClocks('p1');
  assert.notEqual(panel.stored().scaleResults.rcri, old);
  assert.equal(panel.stored().scaleResults.rcri, m.buildScaleLines(panel.stored()).rcri.text);
  assert.notEqual(panel.stored().editedAt, '2026-01-01T00:00:00.000Z');
});

/** A saved VPO with MELD calculated from the sodium given. */
function liver(na) {
  const doc = saved();
  doc.calc = { touched: { na: true }, bili: '3', alb: '3', inr: '1.8', sex: 'M', na };
  doc.scaleResults.meld = m.buildScaleLines(doc).meld.text;
  return doc;
}

test('opening a saved sodium 14 shows the warning and writes nothing', () => {
  const doc = structuredClone(open(liver('14')).stored());
  const before = JSON.stringify(doc);
  const panel = open(doc);
  m.app.stampArtifactEditClocks('p1');
  assert.equal(panel.mount.drawn.warns.meld, 'Revisa: sodio 14 mmol/L');
  assert.equal(JSON.stringify(panel.stored()), before);
});

test('a corrected sodium takes the warning away even when MELD gives the same number', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const prev = globalThis.document;
  globalThis.document = { activeElement: null, getElementById: () => null };
  t.after(() => { globalThis.document = prev; });
  const panel = open(liver('14'));
  const meld = panel.stored().scaleResults.meld;
  // MELD reads 14 and 125 alike.
  const el = { value: '125', type: 'text', getAttribute: (a) => (a === 'data-vpo-calc' ? 'na' : null) };
  panel.on.input({ target: el });
  panel.on.change({ target: el });
  t.mock.timers.tick(0);
  assert.equal(panel.stored().scaleResults.meld, meld);
  assert.deepEqual(panel.mount.drawn.warns, {});
});
