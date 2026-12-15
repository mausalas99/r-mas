import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { BootLoading, SessionBlock, LocalOnlyConfirm, LoadError, SyncModeChoice, TeamStep } from './clinical-onboarding-view.jsx';
  export const boot = (p) => renderToString(<BootLoading {...p} />);
  export const session = (p) => renderToString(<SessionBlock {...p} />);
  export const local = () => renderToString(<LocalOnlyConfirm />);
  export const syncMode = () => renderToString(<SyncModeChoice />);
  export const team = (p) => renderToString(<TeamStep {...p} />);
  export const error = (message) => renderToString(<LoadError message={message} />);`);

// UI review 2026-12-07, A-03: first run asks about the daily backup. Owner 2026-12-08: the box starts unchecked.
test('step 1 offers the daily backup, unchecked, and says the copy stays inside R+', () => {
  const html = view.syncMode();
  const box = html.match(/<input[^>]*id="onboard-auto-backup"[^>]*>/);
  assert.ok(box, 'checkbox');
  assert.match(box[0], /type="checkbox"/);
  assert.doesNotMatch(box[0], /checked/);
  assert.match(html, /dentro de R\+/);
  assert.doesNotMatch(html, /Descargas/);
});
