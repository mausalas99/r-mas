import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLabRepoBatchSummaryToast, jobStatusFromApply, jobStatusFromFetchKind } from './lab-repo-batch-model.mjs';

const S = (o) => formatLabRepoBatchSummaryToast(Object.assign({ attempted: 1, importedPatients: 0, empty: 0, skippedNoRegistro: 0, failed: 0, needsReview: 0 }, o));

test('row status comes from what happened after the save; review is never «ok»', () => {
  assert.equal(jobStatusFromApply({ imported: 1 }), 'ok');
  assert.equal(jobStatusFromApply({ unchanged: 1 }), 'unchanged');
  assert.equal(jobStatusFromApply({ repeated: 1 }), 'unchanged');
  assert.equal(jobStatusFromApply({ reviewText: 'x' }), 'review');
  assert.equal(jobStatusFromApply({ failed: true }), 'error');
  assert.equal(jobStatusFromFetchKind('empty'), 'empty');
  assert.equal(jobStatusFromFetchKind('connection'), 'error');
});

test('summary toast: words as shown', () => {
  assert.equal(S({ importedPatients: 9, needsReview: 15 }), '9 pacientes actualizados · 15 para revisar');
  assert.equal(S({ importedPatients: 1, unchanged: 3 }), '1 paciente actualizado · 3 sin cambios');
  assert.equal(S({ repeated: 1 }), 'Registro repetido en el censo: sin guardar');
  assert.equal(S({ repeated: 2 }), '2 registros repetidos en el censo: sin guardar');
  assert.equal(S({ importedPatients: 2, failed: 1 }), '2 pacientes actualizados · 1 con error');
  assert.equal(S({ attempted: 4 }), 'Sin cambios en 4 pacientes');
  assert.equal(S({ importedPatients: 1, empty: 1 }), '1 paciente actualizado · 1 sin estudios en el rango');
});
