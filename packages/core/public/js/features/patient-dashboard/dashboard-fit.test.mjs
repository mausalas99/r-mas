import test from 'node:test';
import assert from 'node:assert/strict';
import { watchDashboardFit } from './dashboard-fit.mjs';

test('while the width slides the rows are counted once at the end; a height change counts at once', async () => {
  let fire;
  globalThis.document = {};
  globalThis.ResizeObserver = class { constructor(cb) { fire = cb; } observe() {} disconnect() {} };
  let fits = 0;
  const mount = { clientWidth: 600, isConnected: true, querySelector: () => ({}), querySelectorAll: () => { fits += 1; return []; } };
  watchDashboardFit(mount);
  assert.equal(fits, 1);
  fire();
  assert.equal(fits, 2, 'labs arrived: same width');
  for (let w = 610; w <= 800; w += 10) { mount.clientWidth = w; fire(); }
  assert.equal(fits, 2, 'the sidebar is still sliding');
  await new Promise((f) => setTimeout(f, 150));
  assert.equal(fits, 3, 'one count after the slide');
});
