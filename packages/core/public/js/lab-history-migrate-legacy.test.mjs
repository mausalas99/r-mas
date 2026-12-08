import test from 'node:test';
import assert from 'node:assert/strict';

// migrateLabHistory (lab-history-maint.mjs) is a one-time move of old
// note-text labs into labHistory. It runs on every boot where localStorage has
// no rpc-labHistory key. «Borrado completo» removes that key but keeps the
// clinical DB, so on the next boot it overwrote each patient's real lab
// history with {fecha: 'Anterior'} built from the note: lab dates lost.
// Found 2026-12-07 by e2e:backup-restore (export after restart ≠ original).
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
let idle = null;
globalThis.requestIdleCallback = (fn) => { idle = fn; };
globalThis.window ||= globalThis;

const state = await import('./app-state.mjs');
await import('./lab-history-maint.mjs');

test('legacy lab migration never overwrites a patient that already has lab history', () => {
  const realSet = { id: 'lab-1', fecha: '12/03/2026', hora: '08:00', resLabs: 'BH Hb 11.8', parsed: {} };
  state.setPatients([{ id: 'p1', nombre: 'DEMO MIGRA' }]);
  state.setNotes({ p1: { estudios: 'BH Hb 11.8\nQS Glu 94\nESC Na 138\nPFH Alb 4.1', fecha: '07/12/2026' } });
  state.setLabHistory({ p1: [realSet] });
  assert.equal(typeof idle, 'function', 'migration is scheduled on idle');
  idle();
  assert.deepEqual(state.getLabHistory().p1.map((s) => s.fecha), ['12/03/2026']);
});
