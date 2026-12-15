import test from 'node:test';
import assert from 'node:assert/strict';

// Rows that can animate, so the old "wait for the exit, then splice" code would have waited.
const animRow = () => ({ dataset: {}, offsetHeight: 30, animate: () => ({ finished: new Promise(() => {}), cancel() {} }), getBoundingClientRect: () => ({ top: 0 }) });
globalThis.matchMedia = () => ({ matches: false });
globalThis.document = {
  getElementById: () => null,
  querySelectorAll: () => [animRow(), animRow(), animRow(), animRow()],
  documentElement: { classList: { contains: () => false } },
};

const { getNotes, getIndicaciones } = await import('../app-state.mjs');
const mod = await import('./notes-indicaciones.mjs');
let active = 'A';
mod.registerNotesIndicacionesRuntime({ getActiveId: () => active });

test('two deletes on two rows, no wait between: exactly those two rows go', () => {
  active = 'A';
  getNotes().A = { diagnosticos: ['d0', 'd1', 'd2', 'd3'], tratamiento: ['t0', 't1', 't2', 't3'] };
  mod.removeDx(1); mod.removeDx(1);
  assert.deepEqual(getNotes().A.diagnosticos, ['d0', 'd3']);
  mod.removeTx(0); mod.removeTx(0);
  assert.deepEqual(getNotes().A.tratamiento, ['t2', 't3']);
});

test('delete, then switch patient with no wait: the other patient is untouched', () => {
  getNotes().A = { diagnosticos: ['a0', 'a1'], tratamiento: ['x0', 'x1'] };
  getNotes().B = { diagnosticos: ['b0', 'b1'], tratamiento: ['y0', 'y1'] };
  active = 'A';
  mod.removeDx(0); mod.removeTx(0);
  active = 'B';
  assert.deepEqual(getNotes().A.diagnosticos, ['a1']);
  assert.deepEqual(getNotes().A.tratamiento, ['x1']);
  assert.deepEqual(getNotes().B.diagnosticos, ['b0', 'b1']);
  assert.deepEqual(getNotes().B.tratamiento, ['y0', 'y1']);
});

test('otros: delete then patient switch removes from the first patient only', () => {
  getIndicaciones().A = { otros: [{ titulo: 'p' }, { titulo: 'q' }] };
  getIndicaciones().B = { otros: [{ titulo: 'r' }, { titulo: 's' }] };
  active = 'A';
  mod.removeOtro(0);
  active = 'B';
  assert.deepEqual(getIndicaciones().A.otros.map((o) => o.titulo), ['q']);
  assert.deepEqual(getIndicaciones().B.otros.map((o) => o.titulo), ['r', 's']);
});

test('VPO dx: two deletes with no wait remove exactly the two clicked rows', async () => {
  const { handleVpoDxRemoveRow } = await import('./vpo-panel-helpers.mjs');
  const state = { diagnosticosList: ['v0', 'v1', 'v2', 'v3'] };
  const mount = { querySelectorAll: () => [animRow(), animRow(), animRow(), animRow()] };
  const deps = { commitDxList() {} };
  const btn = (i) => ({ getAttribute: () => String(i), closest: () => animRow() });
  handleVpoDxRemoveRow(mount, btn(1), state, deps);
  handleVpoDxRemoveRow(mount, btn(1), state, deps);
  assert.deepEqual(state.diagnosticosList, ['v0', 'v3']);
});
