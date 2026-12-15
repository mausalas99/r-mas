import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { IncomingStrip } from './clinical-rotation-view.jsx';
  export const strip = (chips) => renderToString(<IncomingStrip chips={chips} />);`);

// `locked` comes in already decided (the .mjs applies the date rule), so no dates are read here.
const chips = [
  { id: 'p1', effectiveAt: '2026-11-05T12:00:00Z', bed: '4-1', dx: 'Sin dx', locked: true },
  { id: 'p<2>', effectiveAt: '', bed: '—', dx: 'Neumonía <grave> & "x"', locked: false },
  { id: "p'3", effectiveAt: '2026-10-01T00:00:00Z', bed: "O'B", dx: 'IRA', locked: false },
];

test('only locked chips say so in the label; the count follows the rows', () => {
  const html = view.strip(chips);
  assert.equal((html.match(/bloqueado hasta vigencia/g) || []).length, 1);
  assert.match(html, /guardia-incoming-count">3</);
});
