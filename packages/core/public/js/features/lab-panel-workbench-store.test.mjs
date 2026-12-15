import test from 'node:test';
import assert from 'node:assert/strict';

// Synthetic data only. renderLabHistoryPanel is a real import: an empty document stub lets it run.
globalThis.document = {
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  body: null,
  addEventListener() {},
};
const { rt } = await import('./lab-panel-runtime-state.mjs');
const { labPanelBridge } = await import('./lab-panel-bridge.mjs');
const { getLabHistory } = await import('../app-state.mjs');
const { storeBulkLabBlocks } = await import('./lab-panel-workbench-store.mjs');

const OPEN = 'p-open';
const OTHER = 'p-other';
let redraws = 0;
rt.getActiveId = () => OPEN;
labPanelBridge.setActiveLab = () => {
  redraws += 1;
};

const block = (id, i, fecha) => ({
  blockIndex: i,
  patient: { id, registro: '' },
  reports: [
    {
      ok: true,
      reportText: 'synthetic',
      result: { patient: { fecha, hora: '08:00' }, fecha, hora: '08:00', resLabs: ['QS: Glu 90'] },
    },
  ],
});
const run = (blocks) => {
  redraws = 0;
  return storeBulkLabBlocks(blocks, blocks, {});
};

test('labs of a not-open patient are saved without redrawing the open panel', () => {
  const s = run([block(OTHER, 0, '01/12/2026')]);
  assert.equal(s.storedSets, 1);
  assert.equal((getLabHistory()[OTHER] || []).length, 1);
  assert.equal(redraws, 0);
});

test('labs of the open patient redraw the panel once', () => {
  const s = run([block(OPEN, 0, '02/12/2026')]);
  assert.equal(s.storedSets, 1);
  assert.equal(redraws, 1);
});

test('one call with both patients redraws once', () => {
  const s = run([block(OPEN, 0, '03/12/2026'), block(OTHER, 1, '03/12/2026')]);
  assert.equal(s.storedSets, 2);
  assert.equal(redraws, 1);
});
