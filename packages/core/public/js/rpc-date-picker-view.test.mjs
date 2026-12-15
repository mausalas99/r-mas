import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './features/preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { DatePopover, CalendarIcon } from './rpc-date-picker-view.jsx';
  const noop = () => {};
  export const pop = (p) => renderToString(<DatePopover {...p} onNav={noop} onPick={noop} onClear={noop} onToday={noop} />);
  export const icon = () => renderToString(<CalendarIcon />);`);

test('selected and today days carry their classes', () => {
  const html = view.pop({ year: 2026, month: 1, selectedIso: '2026-02-14', today: '2026-02-10' });
  assert.match(html, /is-selected[^>]*data-iso="2026-02-14"/);
  assert.match(html, /is-today[^>]*data-iso="2026-02-10"/);
});
