import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');
const css = (f) => read('../styles/' + f + '.css');
/** The body of the first rule whose selector list ends with `sel`. */
const rule = (src, sel) => {
  const at = src.indexOf('\n' + sel + ' {');
  return at < 0 ? '' : src.slice(at, src.indexOf('}', at));
};

test('Tendencias: text at the right end keeps clear of the round copy button', () => {
  assert.match(css('tendencias'), /html\.lab-copy-fab-active :is\(\.tend-section-head, \.tend-esc-hint\) \{ padding-right: 72px; \}/);
});

test('start: the old layout stays hidden until the top bar is ready, for 1.5 s at most, in R+ only', () => {
  const src = read('../index.src.html');
  assert.match(src, /html:not\(\.rpc-topbar, \.rpc-mobile-web, \.clinical-onboarding-active\) \.app \{ animation: wait-topbar 1\.5s step-end; \}/);
  assert.match(src, /@keyframes wait-topbar \{ from \{ visibility: hidden; \} \}/);
  for (const app of ['hf', 'neumo']) {
    const list = JSON.parse(read(`../../../${app}/scripts/vendor-core-manifest.json`));
    assert.ok(!list.some((f) => /public\/index(\.src)?\.html$/.test(f)), app + ' does not copy this page');
    for (const f of list.filter((x) => /\.css$/.test(x))) {
      const p = new URL('../../' + f, import.meta.url);
      if (fs.existsSync(p)) assert.doesNotMatch(fs.readFileSync(p, 'utf8'), /wait-topbar/, app + ' ' + f);
    }
  }
});

test('windows that closed at once fade for 120 ms and take no clicks meanwhile', () => {
  const m = css('motion');
  const at = m.indexOf('/* Windows with no close move of their own');
  assert.ok(at > 0);
  const r = m.slice(at, at + 1400);
  for (const s of ['.modal-backdrop', '.ea-charts-backdrop', '.ea-vital-history-backdrop', '.ea-paste-nested-backdrop', '.templates-modal-backdrop']) assert.ok(r.includes(s), s);
  assert.match(r, /opacity: 0;[^}]*pointer-events: none;[^}]*transition: opacity var\(--dur-fast\) var\(--ease-out\), display var\(--dur-fast\) allow-discrete/);
});

test('dark Estado actual: an empty input has a visible box', () => {
  assert.match(rule(css('estado-actual'), 'html.dark .estado-actual-panel .ea-input'), /border-color: var\(--border\)/);
});

test('the patient picker uses the window style, no fixed colours', () => {
  const src = read('./features/lab-panel-workbench.mjs');
  const fn = src.slice(src.indexOf('lab-picker-overlay') - 200, src.indexOf('async function copiarLabsAlPortapapeles'));
  assert.doesNotMatch(fn, /#[0-9a-f]{6}/i);
  assert.match(fn, /lab-conflict-backdrop/);
  assert.match(fn, /wb-modal-head/);
  assert.match(fn, /wb-modal-close/);
  assert.match(fn, /Escape/);
  assert.match(css('modals'), /\.lab-picker-list \.wb-btn \{[^}]*text-align: left;[^}]*text-overflow: ellipsis;/);
});

test('Plantillas: the Guardar bar is solid down to the edge', () => {
  const r = /\.formats-defaults-editor-footer \{[^}]*\}/.exec(css('settings') + css('expediente') + css('workbench-kit') + css('pase-board') + css('modals') + css('components') + css('base') + css('lab'));
  assert.ok(r);
  assert.match(r[0], /background: var\(--surface\)/);
  assert.match(r[0], /bottom: -/);
});

test('Aprender R+ slides from the right: 200 ms in, 160 ms out', () => {
  const m = css('modals');
  assert.match(rule(m, '.learn-hub-sheet'), /transform: translateX\(100%\);\s*transition: transform var\(--dur-normal\) var\(--ease-out\)/);
  assert.match(m, /\.learn-hub-backdrop\.open \.learn-hub-sheet \{ transform: none; transition-duration: var\(--dur-slow\); \}/);
  assert.match(m, /@starting-style \{[^@]*\.learn-hub-backdrop\.open \.learn-hub-sheet \{ transform: translateX\(100%\); \}/);
  assert.doesNotMatch(css('motion'), /learn-hub/);
});

test('no fold animates a made-up 2400 px height', () => {
  for (const f of ['settings', 'expediente', 'motion']) assert.doesNotMatch(css(f), /2400px/, f);
});

test('priority chip pulse and field shake are short and small', () => {
  const m = css('motion');
  assert.match(m, /todo-prio-pulse \{[^@]*scale\(1\.04\)/);
  assert.match(rule(m, '.todo-prio-chip.todo-prio-chip--pulse'), /todo-prio-pulse var\(--dur-slow\)/);
  assert.match(rule(m, '.field-shake'), /field-shake 0\.28s/);
});

test('the tour box moves by transform and has no coloured side stripe', () => {
  const m = css('modals');
  assert.doesNotMatch(rule(m, '#tour-dock'), /transition:[^;]*(left|right)/);
  assert.match(rule(m, '#tour-dock.tour-dock-pos-left'), /transform: translateX\(/);
  assert.doesNotMatch(rule(m, '#tour-dock.tour-dock--guardia .tour-dock-inner'), /border-left/);
});

test('the top bar mode control changes width at once', () => {
  const r = rule(css('layout'), '.header-mode-seg-btn');
  assert.doesNotMatch(/transition:[^;]*/.exec(r)[0], /max-width|padding/);
});

test('Tendencias pane: the close sets the table width once and the pane slides over it', () => {
  const t = css('tendencias');
  assert.match(rule(t, '.tend-split:not(.is-open) > #tendencias-container'), /transition: none/);
  assert.match(rule(t, '.tend-split:not(.is-open) > .tend-pane'), /transition: opacity [^;]*, transform [^;]*, visibility/);
  assert.doesNotMatch(rule(t, '.tend-split:not(.is-open) > .tend-pane'), /transition:[^;]*margin-left/);
});

test('animations nobody uses are gone', () => {
  assert.doesNotMatch(css('motion'), /@keyframes toast-(in|out)\b/);
  assert.doesNotMatch(css('lab'), /rpc-tab-content-in/);
});

test('hover, press and click area: one step each, and nothing changes size', () => {
  const p = css('controls');
  assert.match(p, /:hover[^{]*\{[^}]*box-shadow: inset 0 0 0 99em var\(--state-hover-bg\)/);
  assert.match(p, /:active[^{]*\{[^}]*scale: var\(--press-scale\)/);
  assert.match(p, /::after \{[^}]*position: absolute;[^}]*inset: min\(0px, 50% - 12px\)/);
  assert.doesNotMatch(p, /\b(width|height|padding|margin|font-size|border-width)\s*:/);
});

test('patient switch by arrow key has no dim, a click keeps it', () => {
  const src = read('./features/patients-select.mjs');
  assert.match(src, /var ev = [^;]*window\.event[\s\S]*var byKey = [^;]*keydown/);
  assert.match(src, /if \(patientChanged && prevId != null && prevId !== '' && !byKey\)/);
});

test('the real dialog scrims (interconsulta pickers) fade their grey', () => {
  const c = css('patient-dashboard');
  assert.match(c, /#patient-svc-pick-scrim \{[^}]*transition: background-color var\(--dur-fast\)/);
  assert.match(c, /#patient-ic-scrim\.is-closing,\s*#patient-svc-pick-scrim\.is-closing \{ background-color: transparent; \}/);
});

test('Censo view: the preview frame corner is the window corner less its padding', () => {
  assert.match(css('layout'), /\.censo-preview-frame \{[^}]*border-radius: 16px;/);
});
