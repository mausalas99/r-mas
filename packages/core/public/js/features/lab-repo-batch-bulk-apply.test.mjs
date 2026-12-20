import test from 'node:test';
import assert from 'node:assert/strict';

// Synthetic DEMO patients only. The module graph touches the DOM at import: a permissive stub is enough.
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'length' ? 0 : stub()), apply: () => stub(), construct: () => stub(), set: () => true });
globalThis.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], body: null, addEventListener() {}, documentElement: stub(), createElement: () => stub(), head: stub() };
globalThis.window = globalThis.window || stub();
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };

const { rt } = await import('./lab-panel-runtime-state.mjs');
const { getLabHistory } = await import('../app-state.mjs');
const apply = await import('./lab-repo-batch-bulk-apply.mjs');
const { formatLabRepoBatchSummaryToast } = await import('./lab-repo-batch-model.mjs');
const { buildBulkLabPreview } = await import('../lab-bulk-paste.mjs');
const { gas } = await import('../../../scripts/e2e/some-fixtures.mjs');

const N = 24;
const census = Array.from({ length: N }, (_, k) => ({ id: 'B' + (k + 1), registro: String(9400001 + k) }));
census.push({ id: 'B9b', registro: String(9400009) }); // same chart number as B9: twice in the census
const find = (reg) => census.find((p) => p.registro === String(reg).trim()) || null;
const brt = { findPatientByRegistro: find, getActiveId: () => 'NONE' };
rt.getActiveId = () => 'NONE';
rt.findPatientByRegistro = find;

const rep = (i, day) => gas({ exp: String(9400000 + i), name: 'DEMO ' + i }, `Dec ${day} 2026 8:00AM`, '7.31');
const group = (i, texts, rowId) => ({ row: { id: rowId || 'B' + i, registro: String(9400000 + i) }, studies: texts.map((t) => ({ text: t })), errors: [] });
const newTotals = () => ({ reviewTexts: [], importedPatients: 0, unchanged: 0, repeated: 0, empty: 0, failed: 0 });
const days = (id) => (getLabHistory()[id] || []).map((s) => s.fecha);

// Same loop as runBatchFetches in lab-repo-batch-import.mjs, minus the network.
function run(groups) {
  const totals = newTotals();
  const statuses = groups.map((g) => apply.applyStudyGroupToTotals(g.row, g.studies, g.errors, totals, brt));
  const toast = formatLabRepoBatchSummaryToast({
    attempted: groups.length, importedPatients: totals.importedPatients, unchanged: totals.unchanged, repeated: totals.repeated,
    empty: totals.empty, skippedNoRegistro: 0, failed: totals.failed, needsReview: totals.reviewTexts.length, aborted: false,
  });
  return { totals, statuses, toast };
}

test('one patient whose save throws does not stop the next patients', () => {
  const real = rt.rebuildEstudiosFromLabHistory;
  rt.rebuildEstudiosFromLabHistory = (id) => { if (id === 'B1') throw new Error('synthetic save failure'); return real && real(id); };
  const errors = console.error;
  console.error = () => {};
  try {
    const r = run([group(1, [rep(1, 10)]), group(2, [rep(2, 10)]), group(3, [rep(3, 10)])]);
    assert.deepEqual(r.statuses, ['error', 'ok', 'ok']);
    assert.equal(r.totals.failed, 1);
    assert.deepEqual([days('B2'), days('B3')], [['10/12/2026'], ['10/12/2026']]);
    assert.match(r.toast, /2 pacientes actualizados · 1 con error/);
  } finally {
    rt.rebuildEstudiosFromLabHistory = real;
    console.error = errors;
  }
});

test('a census row with a repeated chart number is reported and not counted as updated', () => {
  const first = apply.applyBatchStudyGroupNow(group(9, [rep(9, 11)]), brt);
  const second = apply.applyBatchStudyGroupNow(group(9, [rep(9, 11)], 'B9b'), brt);
  assert.equal(first.imported, 1);
  assert.equal(days('B9b').length, 0);
  assert.deepEqual([second.imported, second.unchanged, second.repeated], [0, 0, 1]);
  const toast = formatLabRepoBatchSummaryToast({ attempted: 2, importedPatients: 1, unchanged: 0, repeated: 1, empty: 0, failed: 0, needsReview: 0 });
  assert.equal(toast, '1 paciente actualizado · Registro repetido en el censo: sin guardar');
});

test('patients with nothing new are «sin cambios», not «actualizados»', () => {
  const g = Array.from({ length: 5 }, (_, k) => group(k + 10, [rep(k + 10, 12)]));
  const first = run(g);
  assert.equal(first.toast, '5 pacientes actualizados');
  const second = run(g); // same reports again
  assert.deepEqual(second.statuses, Array(5).fill('unchanged'));
  assert.equal(second.toast, '5 sin cambios');
  const mixedRun = run(g.slice(0, 3).concat([group(15, [rep(15, 12)])]));
  assert.equal(mixedRun.toast, '1 paciente actualizado · 3 sin cambios');
});

test('mix guard: the refused set is the same, nothing refused is saved, and review is counted per patient', () => {
  const other = (k) => (k % N) + 1;
  const groups = Array.from({ length: N }, (_, k) => group(k + 1, k < 15 ? [rep(k + 1, 20), rep(other(k + 1), 20)] : [rep(k + 1, 20)]));
  // Pinned before the change: the guard refuses patients 1..15 and no others.
  const paste = groups.map((g) => g.studies.map((s) => s.text).join('\n')).join('\n\n--- PACIENTE ---\n\n');
  const refused = buildBulkLabPreview(paste, { findPatientByRegistro: find }).map((b, i) => (b.status === 'mixed-expediente' ? i + 1 : 0)).filter(Boolean);
  assert.deepEqual(refused, Array.from({ length: 15 }, (_, k) => k + 1));
  const r = run(groups);
  assert.equal(r.totals.reviewTexts.length, 15);
  assert.deepEqual(r.statuses.slice(0, 15), Array(15).fill('review'));
  assert.deepEqual(r.statuses.slice(15), Array(9).fill('ok'));
  for (let i = 1; i <= 15; i++) assert.ok(!days('B' + i).includes('20/12/2026'), 'refused patient ' + i + ' was saved');
  for (let i = 16; i <= N; i++) assert.ok(days('B' + i).includes('20/12/2026'));
  assert.equal(r.toast, '9 pacientes actualizados · 15 para revisar');
});
