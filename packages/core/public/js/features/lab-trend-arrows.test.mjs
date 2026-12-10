import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLabTrendLookup } from './lab-trend-arrows.mjs';
import { loadJsx } from './preact-view-test-helpers.mjs';

const set = (fecha, hora, bun) => ({ fecha, hora, parsedBySection: { QS: { BUN: String(bun) } } });

test('trend arrow carries the day of the set it compares to (two days)', () => {
  const cur = set('12/03/2026', '08:00', 22);
  const get = buildLabTrendLookup([set('01/03/2026', '08:00', 40), set('05/03/2026', '07:30', 30), cur], cur);
  assert.deepEqual(get('QS', 'BUN'), { trend: 'down', delta: -8, vs: '05/03' });
});

test('SOME-style English date gives the same dd/mm', () => {
  const cur = set('Mar 12 2026', '08:00', 22);
  assert.equal(buildLabTrendLookup([set('Mar 5 2026', '07:30', 10), cur], cur)('QS', 'BUN').vs, '05/03');
});

test('one set only: no arrow, no date', () => {
  const cur = set('12/03/2026', '08:00', 22);
  assert.equal(buildLabTrendLookup([cur], cur)('QS', 'BUN'), null);
});

test('same-day sets: no arrow, no date', () => {
  const cur = set('12/03/2026', '14:00', 22);
  assert.equal(buildLabTrendLookup([set('12/03/2026', '08:00', 30), cur], cur)('QS', 'BUN'), null);
});

const m = await loadJsx(import.meta.url, `import { renderToken } from '../labs.js'; export { renderToken };`);

test('result rows show no date: same arrow as before, the day rides only in data-vs for the chips', () => {
  const html = m.renderToken('22*', { trend: 'down', delta: -8, vs: '05/03' });
  assert.equal(html.replace(' data-vs="05/03"', ''), m.renderToken('22*', { trend: 'down', delta: -8 }));
  assert.match(html, /aria-label="en descenso" title="en descenso vs. toma previa"/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /05\/03/);
});

const v = await loadJsx(import.meta.url, `import { LabAlteredChips } from './lab-results-card-view.jsx';
  export const chips = (list) => renderToString(<LabAlteredChips chips={list} />);`);

test('«Alterados» chip shows the compare day muted, only with an arrow', () => {
  const html = v.chips([{ label: 'BUN', value: '22', critical: false, trend: '↓', vs: '05/03' }, { label: 'K', value: '5.8', critical: false, trend: '', vs: '' }]);
  assert.match(html, /<strong>22 ↓<\/strong><span class="lab-trend-vs" title="Cambio respecto al 05\/03">vs 05\/03<\/span>/);
  assert.equal((html.match(/lab-trend-vs/g) || []).length, 1);
});
