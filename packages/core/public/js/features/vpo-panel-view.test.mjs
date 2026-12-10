import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';
import { buildScaleLines, refreshScaleResults, rememberCalculatedResults } from '../vpo-calc.mjs';
import { emptyVpoState } from '../vpo-data.mjs';
import { buildVpoRiskBlock, staleResultsNote, VPO_SUGGESTED_SCALES } from '../vpo-text.mjs';
import { SCENARIOS } from './vpo-panel-view-scenarios.mjs';

const view = await loadJsx(import.meta.url, `import { VpoPanel } from './vpo-panel-view.jsx';
  export const html = (p) => renderToString(<VpoPanel {...p} />);`);

// Exact markup the old string builders (buildVpoPanelInnerHtml and friends) made before the port,
// captured from the old code with the scenarios in vpo-panel-view-scenarios.mjs.
const { default: OLD } = await import('./vpo-panel-view.old.json', { with: { type: 'json' } });

// Preact writes void tags as <x/>, a boolean attribute as ="true", an empty value as a bare attribute and leaves '>' unescaped in text; HTML parses both the same.
// Results are now a textarea with display lines; compare it as the one input it replaced.
const norm = (s) => s
  .replace(/<label class="vpo-row-(?:head|rest)[^"]*"[^>]*>.*?<\/label>/g, '')
  .replace(/<textarea rows="1" id="[^"]*" class="vpo-row-val"( data-vpo-scale="[^"]*")((?: [a-z-]+(?:="[^"]*")?)*)>([^<]*)<\/textarea>/g, '<input type="text" class="vpo-row-val"$1 value="$3"$2>')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
  .replace(/ ?\/>/g, '>')
  .replace(/ (data-vpo-(?:close|dx-paste))="(?:true)?"/g, ' $1')
  .replace(/( (?:value|placeholder))(?=[ >])/g, '$1=""');

for (const [name, sc] of Object.entries(SCENARIOS)) {
  test(`VPO panel HTML equals the old builder: ${name}`, () => {
    const state = sc.state();
    const lines = sc.calc ? buildScaleLines(state) : {};
    assert.equal(norm(view.html({ state, calc: sc.calc, lines, note: sc.note })), norm(OLD[name]));
  });
}

test('calculator scenarios draw «Falta» rows and the calc host', () => {
  assert.match(OLD.calcOnMissing, /vpo-row-miss/);
  assert.match(OLD.calcOnMissing, /vpo-risk-in/);
  assert.doesNotMatch(OLD.empty, /vpo-risk-in/);
});

test('W-32: an empty «Separar por +» paste gives one message, at the field, and no toast', async () => {
  const { handleVpoDxDelegationAction } = await import('./vpo-panel-helpers.mjs');
  const errEl = {};
  const prevDoc = globalThis.document;
  globalThis.document = { getElementById: () => errEl };
  try {
    const ta = { id: 'dx-paste', value: '', dataset: { invalidWired: '1' }, setAttribute() {}, focus() {} };
    const toasts = [];
    handleVpoDxDelegationAction({ querySelector: () => ta }, 'dx-split-plus', {}, { showToast: (m, t) => toasts.push([m, t]) });
    assert.deepEqual(toasts, []);
    assert.equal(errEl.textContent, 'Pega diagnósticos separados por +');
  } finally {
    globalThis.document = prevDoc;
  }
});

/** A synthetic patient with two scales already calculated, as the panel holds it. */
function calculatedState() {
  const state = Object.assign(emptyVpoState(), { edad: '64', creatinina: '2.4', hemoglobina: '13', asaKey: 'asa-ii', procedureId: 'gupta-foregut-hpb', valoracionIntro: 'VALORACIÓN' });
  const lines = buildScaleLines(state);
  state.scaleResults.gupta = lines.gupta.text;
  state.scaleResults.rcri = lines.rcri.text;
  rememberCalculatedResults(state);
  return state;
}

/** What a field commit does in vpo-panel.mjs, then what the panel draws and copies. */
function commit(state) {
  const note = staleResultsNote(refreshScaleResults(state).cleared);
  return { note, html: norm(view.html({ state, calc: true, lines: buildScaleLines(state), note })), copy: buildVpoRiskBlock(state) };
}

const label = (key) => VPO_SUGGESTED_SCALES.find((s) => s.key === key).label;

test('a bad value takes the number off the row, says so and off the copied text', () => {
  const state = calculatedState();
  const old = state.scaleResults.gupta;
  assert.ok(norm(view.html({ state, calc: true, lines: buildScaleLines(state), note: '' })).includes(old));
  state.edad = '640';
  const after = commit(state);
  assert.equal(after.note, 'Faltan datos: ' + label('gupta') + ' (edad).');
  assert.ok(!after.html.includes(old));
  assert.ok(after.html.includes(after.note));
  assert.ok(after.copy.includes(label('gupta') + ': —'), after.copy);
});

test('an emptied creatinine takes the RCRI number off', () => {
  const state = calculatedState();
  const old = state.scaleResults.rcri;
  state.creatinina = '';
  const after = commit(state);
  // Gupta MICA also reads creatinine, so it leaves too.
  assert.equal(after.note, 'Faltan datos: ' + label('rcri') + ' (creatinina); ' + label('gupta') + ' (creatinina).');
  assert.ok(!after.html.includes(old));
  assert.ok(after.copy.includes(label('rcri') + ': —'), after.copy);
});

test('a new creatinine shows the new RCRI on the row and in the copied text, with no note', () => {
  const state = calculatedState();
  state.creatinina = '1.0';
  refreshScaleResults(state);
  const old = state.scaleResults.rcri;
  state.creatinina = '3.0';
  const after = commit(state);
  const now = buildScaleLines(state).rcri.text;
  assert.notEqual(now, old);
  assert.equal(after.note, '');
  assert.ok(after.html.includes(now) && !after.html.includes(old));
  assert.ok(after.copy.includes(now) && !after.copy.includes(old));
});

test('a warning sits under the number on its row and stays out of the copied text', () => {
  const state = calculatedState();
  const html = norm(view.html({ state, calc: true, lines: buildScaleLines(state), note: '', warns: { rcri: 'Revisa: sodio 14 mmol/L' } }));
  assert.ok(html.includes('<span class="vpo-row-warn">Revisa: sodio 14 mmol/L</span>'), html);
  assert.ok(html.includes(state.scaleResults.rcri));
  assert.doesNotMatch(buildVpoRiskBlock(state), /Revisa/);
});

test('a long result shows two lines under one field with one accessible name; a short one shows none', () => {
  const state = calculatedState();
  state.scaleResults.rcri = '2 PUNTOS. CLASE III. 5% DE IAM, EDEMA PULMONAR, FV O PARO CARDIACO, O BAV COMPLETO.';
  state.scaleResults.gupta = 'UNO\r\nDOS';
  const html = view.html({ state, calc: true, lines: buildScaleLines(state), note: '' });
  assert.match(html, /<textarea rows="1" id="vpo-val-rcri" class="vpo-row-val" data-vpo-scale="rcri"[^>]*aria-label="[^"]+">2 PUNTOS[^<]*<\/textarea>/);
  assert.match(html, /<label class="vpo-row-head" for="vpo-val-rcri" aria-hidden="true">2 PUNTOS\. CLASE III\.<\/label><label class="vpo-row-rest is-stat" for="vpo-val-rcri" aria-hidden="true">5% DE IAM, EDEMA PULMONAR, FV O PARO CARDIACO, O BAV COMPLETO\.<\/label>/);
  assert.match(html, />UNODOS<\/textarea>/);
  assert.doesNotMatch(html, /for="vpo-val-gupta"/);
  assert.equal(state.scaleResults.gupta, 'UNO\r\nDOS', 'drawing changes nothing saved');
});
