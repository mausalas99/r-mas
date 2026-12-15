import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';
import { gridWithSectionExpanded, gridWithRows, gridWithRowOrder } from './tendencias-grid-model.mjs';

const m = await loadJsx(import.meta.url, `
  import { tendSectionModel, tendSummaryModel } from './tendencias-grid-model.mjs';
  import { buildTextSkeletonPanel } from '../ui-skeleton.mjs';
  import { tendToolbarModel, tendHiddenChipsModel, tendHiddenSeriesWrite } from './tendencias-series.mjs';
  import { tendEventsLegendModel } from './tendencias-event-context.mjs';
  import { Section, Summary, Toolbar, HiddenChips, EmptyNote, Skeleton } from './tendencias-render-view.jsx';
  import { EventsLegend } from './tendencias-ui-detail-view.jsx';
  export const section = (key, expanded, fields, index) =>
    renderToString(<Section s={tendSectionModel(key, fields.map((f) => ({ sectionKey: key, fieldKey: f })), index, expanded)} />);
  export const summary = (history, oor, total) => renderToString(<Summary m={tendSummaryModel(history, oor, total)} />);
  export const toolbar = (s) => renderToString(<Toolbar m={tendToolbarModel(s.hidden, { total: s.total, oor: s.oor, gaso: s.gaso, on: s.on })} />);
  export const hidden = (keys) => { tendHiddenSeriesWrite(keys); const h = renderToString(<HiddenChips chips={tendHiddenChipsModel()} />); tendHiddenSeriesWrite([]); return h; };
  export const skeleton = (n) => ({ now: renderToString(<Skeleton lines={n} />), old: buildTextSkeletonPanel('tend-skeleton skel-panel', n) });
  export const note = (kind) => renderToString(<EmptyNote kind={kind} />);
  export const legend = (s) => {
    const byIndex = new Map(s.markers.map(([i, kind, entries]) => [i, { kind, entries }]));
    return renderToString(<EventsLegend items={tendEventsLegendModel({ indices: s.markers.map((x) => x[0]), byIndex }, s.labels)} />);
  };`);

// Preact leaves '>' unescaped, writes an empty class / value bare and escapes quotes in text; HTML parses all of it the same.
const norm = (s) => s.replace(/(<input(?:[^>"]|"[^"]*")*?)\/>/g, '$1>').replace(/&gt;/g, '>').replace(/ (class|value)(?=[ >])/g, ' $1=""').replace(/&#34;|&quot;/g, '"').replace(/<(path|circle|line)([^>]*)><\/\1>/g, '<$1$2/>').replace(/&#39;/g, "'");

for (const n of [4, 1, 3]) {
  test(`tendencias loading skeleton HTML equals the old builder: ${n} lines`, () => {
    const { now, old } = m.skeleton(n);
    assert.equal(norm(now), norm(old));
  });
}

const base = { toolbar: {}, summary: {}, sections: [
  { key: 'BH', expanded: true, rows: [{ key: 'BH|Hb', latest: 1 }, { key: 'BH|Hto', latest: 2 }] },
  { key: 'QS', expanded: false, rows: [{ key: 'QS|Glu', latest: 3 }] },
] };

test('grid model: opening a section changes only that section', () => {
  const next = gridWithSectionExpanded(base, 'QS', true);
  assert.equal(next.sections[1].expanded, true);
  assert.equal(next.sections[0], base.sections[0]);
  assert.equal(base.sections[1].expanded, false);
});

test('grid model: new rows replace by key, an unknown key gives null', () => {
  const next = gridWithRows(base, { 'BH|Hto': { key: 'BH|Hto', latest: 9 } });
  assert.deepEqual(next.sections[0].rows.map((r) => r.latest), [1, 9]);
  assert.equal(gridWithRows(base, { 'XX|Nope': {} }), null);
  assert.equal(gridWithRows(base, {}), null);
});

test('grid model: a dragged order is kept, unlisted rows go last', () => {
  const next = gridWithRowOrder(base, 'BH', ['BH|Hto']);
  assert.deepEqual(next.sections[0].rows.map((r) => r.key), ['BH|Hto', 'BH|Hb']);
  assert.equal(next.sections[1], base.sections[1]);
});
