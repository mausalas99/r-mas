import test from 'node:test';
import assert from 'node:assert/strict';

// Data steps only (no DOM). Synthetic data only.
const { rt } = await import('./lab-panel-runtime-state.mjs');
const { getLabHistory } = await import('../app-state.mjs');
const { normalizeLabHistoryPatientSets } = await import('../storage.js');
const hist = await import('./lab-panel-history.mjs');

const PID = 'p-test';
rt.getActiveId = () => PID;
rt.ensureParsedLabHistory = (pid) => normalizeLabHistoryPatientSets(getLabHistory()[pid]);
const set = (id, fecha, resLabs) => ({ ...(id ? { id } : {}), fecha, resLabs });
const stored = () => getLabHistory()[PID] || [];

test('removing one set of a day leaves the other set of that day', () => {
  const a = set('a', '01/12/2026', ['BH: Hb 12']);
  const b = set('b', '01/12/2026', ['QS: Glu 90']);
  getLabHistory()[PID] = [a, b];
  hist.removeLabHistorySets(PID, [a]);
  assert.deepEqual(stored(), [b]);
});

test('removing the last line of one set leaves every other set as it was', () => {
  const a = set('a', '02/12/2026', ['BH: Hb 12', 'ES: Na 140']);
  const b = set('b', '02/12/2026', ['ES: K 4.0']);
  const c = set('c', '01/12/2026', ['ES: Cl 100']);
  // Kept by storage because it has source text; the old cleanup dropped it.
  const emptyOther = { ...set('d', '30/11/2026', []), sourceText: 'synthetic paste' };
  const emptySameDay = { ...set('e', '02/12/2026', []), sourceText: 'synthetic paste' };
  getLabHistory()[PID] = [a, b, c, emptyOther, emptySameDay];
  const plain = (s) => ({ id: s.id, fecha: s.fecha, resLabs: s.resLabs, sourceText: s.sourceText });
  const copies = [a, c, emptyOther, emptySameDay].map(plain);
  const res = hist.dropLabHistoryLine(PID, ['a', 'b', 'e'], 'ES: K 4.0', [b]);
  assert.equal(res.touched, 1);
  assert.deepEqual(stored().map(plain), copies);
  res.undo();
  assert.deepEqual(stored().map((s) => s.id).sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(stored().find((s) => s.id === 'b').resLabs, ['ES: K 4.0']);
});

test('a position ref (__idx_) never edits a set', () => {
  const older = set('', '01/12/2026', ['ES: Cl 100']);
  const newer = set('', '02/12/2026', ['ES: K 4.0', 'ES: Na 140']);
  getLabHistory()[PID] = [older, newer];
  assert.equal(hist.dropLabHistoryLine(PID, ['__idx_0'], 'ES: K 4.0', null), null);
  assert.deepEqual(stored().map((s) => s.resLabs), [['ES: Cl 100'], ['ES: K 4.0', 'ES: Na 140']]);
});

test('removing a line that does not empty its set keeps the edit and undo restores it', () => {
  getLabHistory()[PID] = [set('a', '02/12/2026', ['ES: K 4.0', 'ES: Na 140']), set('b', '02/12/2026', ['ES: K 4.0'])];
  const res = hist.dropLabHistoryLine(PID, ['a', 'b'], 'ES: Na 140', null);
  assert.deepEqual(stored().map((s) => s.resLabs), [['ES: K 4.0'], ['ES: K 4.0']]);
  res.undo();
  assert.deepEqual(stored().map((s) => s.resLabs), [['ES: K 4.0', 'ES: Na 140'], ['ES: K 4.0']]);
});

test('undo puts a removed set back', () => {
  const a = set('a', '01/12/2026', ['BH: Hb 12']);
  const b = set('b', '01/12/2026', ['QS: Glu 90']);
  getLabHistory()[PID] = [a, b];
  const removed = hist.removeLabHistorySets(PID, [a]);
  hist.restoreLabHistorySets(PID, removed);
  assert.deepEqual(stored().map((s) => s.id).sort(), ['a', 'b']);
});
