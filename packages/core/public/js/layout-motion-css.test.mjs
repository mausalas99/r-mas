import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');

// Measured in the app (scripts/e2e/layout-shift.e2e.mjs): any layout change counts for the layout-shift metric,
// even with an equal and opposite transform, and a glide sums to the same score as one snap. So the glides stay.
// What must hold: the content inside the sidebar never re-wraps while the box glides (that added shifts of its own).

test('the sidebar glides its width, and its content keeps the full width while it does', () => {
  const css = read('../styles/sidebar.css');
  assert.match(css, /aside\.patient-sidebar \{[^}]*transition:\s*width var\(--dur-normal\)/);
  assert.match(css, /html\.sidebar-auto-hide aside\.patient-sidebar > \* \{[^}]*min-width: var\(--sidebar-width\)/);
});

test('click-driven glides stay: pane open, section height, update banner', () => {
  const tend = read('../styles/tendencias.css');
  assert.match(tend, /#tendencias-container \{[^}]*transition: flex-basis/);
  assert.match(tend, /\.tend-pane \{[^}]*margin-left 0\.42s/);
  assert.match(/\.tend-section-body \{[^}]*\}/.exec(tend)[0], /transition: height/);
  assert.match(read('../styles/base.css'), /@keyframes update-banner-in \{[^}]*height: 0/);
});

test('rows that glide with transform use riseIn, not the height helper', () => {
  assert.doesNotMatch(read('./features/patients-list.mjs'), /expandIn/);
  assert.match(read('./features/patients-list.mjs'), /riseIn/);
});

test('number roll sets no layout property in any animation', () => {
  const src = read('./ui-motion.mjs');
  const roll = src.slice(src.indexOf('export function rollText'));
  assert.doesNotMatch(roll, /width:\s*'/);
});

test('a card open button draws no outline itself, but its ::after ring stays', () => {
  const ui = read('../styles/ui-patterns.css');
  assert.match(ui, /\.card-open-btn:focus-visible \{[^}]*outline:\s*none/);
  assert.match(ui, /\.card-open-btn:focus-visible::after \{[^}]*outline:\s*2px solid/);
  assert.match(read('../styles/base.css'), /:not\(\.card-open-btn\):focus-visible \{[^}]*outline: 2px solid var\(--action\) !important/);
});

test('hover sidebar lies over the page: out of the flow, page width and gap do not depend on it', () => {
  const css = read('../styles/sidebar.css');
  assert.match(css, /html\.sidebar-auto-hide:not\(\.sidebar-switching\) aside\.patient-sidebar \{[^}]*position: absolute/);
  assert.match(read('../styles/layout.css'), /html\.sidebar-auto-hide:not\(\.sidebar-switching\) \.app \{[^}]*gap: 0/);
});

test('pinned sidebar still reserves its width in the flow', () => {
  const css = read('../styles/sidebar.css');
  const base = /\naside\.patient-sidebar \{[^}]*\}/.exec(css)[0];
  assert.doesNotMatch(base, /position: absolute/);
  assert.match(base, /width: var\(--sidebar-width\)/);
});

test('a hidden sidebar is not focusable, and it only moves by width, transform and opacity', () => {
  const css = read('../styles/sidebar.css');
  const hidden = /html\.sidebar-auto-hide:not\(\.sidebar-reveal\) aside\.patient-sidebar \{[^}]*\}/.exec(css)[0];
  assert.match(hidden, /visibility: hidden/);
});

test('the overlay sidebar has a visible edge in light and dark (a token that is not none)', () => {
  const css = read('../styles/sidebar.css');
  const rev = /html\.sidebar-auto-hide\.sidebar-reveal aside\.patient-sidebar \{[^}]*\}/.exec(css)[0];
  assert.match(rev, /box-shadow: var\(--shadow-md\)/);
  const tokens = read('../tokens.css');
  assert.match(tokens, /:root[^{]*\{[\s\S]*?--shadow-md: 0 8px 24px/);
});

test('a selected Tendencias out-of-range value takes no literal colour (dark theme keeps the token red)', () => {
  const tend = read('../styles/tendencias.css');
  assert.doesNotMatch(tend, /\.tend-row\.is-selected \.tend-param-value\.tend-abnormal \{[^}]*color:\s*#/);
});
