import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neuroFocalClause, neuroOrientClause, neuroAlertaClause } from './estado-actual-text-build.mjs';
import { NEURO_ALERTA } from './estado-actual-panel-constants.mjs';

// W-06 review 2026-12-07: a value the doctor never chose must not reach the nota as a finding.
test('neuroFocalClause: sin elección deja un hueco, «Sin datos» solo si el médico lo eligió', () => {
  assert.equal(neuroFocalClause({}), 'FOCALIZACIÓN ___');
  assert.equal(neuroFocalClause({ focal: '', focalTxt: 'ignorado' }), 'FOCALIZACIÓN ___');
  assert.equal(neuroFocalClause({ focal: 'sin' }), 'SIN DATOS DE FOCALIZACIÓN');
});

test('neuroFocalClause: con datos usa el hallazgo en mayúsculas', () => {
  assert.equal(neuroFocalClause({ focal: 'con', focalTxt: ' hemiparesia derecha ' }), 'FOCALIZACIÓN: HEMIPARESIA DERECHA');
  assert.equal(neuroFocalClause({ focal: 'con', focalTxt: '' }), 'CON DATOS DE FOCALIZACIÓN');
});

test('neuroAlertaClause: sin elección deja un hueco, no «ALERTA»', () => {
  assert.equal(neuroAlertaClause({}), 'ESTADO DE ALERTA ___');
  assert.equal(neuroAlertaClause({ alerta: 'otra cosa' }), 'ESTADO DE ALERTA ___');
  assert.equal(neuroAlertaClause({ alerta: 'ALERTA' }), 'ALERTA');
  assert.equal(neuroAlertaClause({ alerta: 'SOMNOLIENTO' }), 'SOMNOLIENTO');
  assert.deepEqual(NEURO_ALERTA, ['ALERTA', 'SOMNOLIENTO', 'ESTUPOROSO', 'COMA']);
});

test('neuroOrientClause: sin orient usa el número viejo', () => {
  assert.equal(neuroOrientClause({ esferas: '3' }), 'ORIENTADO EN 3 ESFERAS');
  assert.equal(neuroOrientClause({}), 'ORIENTADO EN ___ ESFERAS');
});

test('neuroOrientClause: dice en cuáles esferas está desorientado', () => {
  assert.equal(neuroOrientClause({ orient: 'TLP' }), 'ORIENTADO EN 3 ESFERAS');
  assert.equal(neuroOrientClause({ orient: '-' }), 'DESORIENTADO EN 3 ESFERAS');
  assert.equal(neuroOrientClause({ orient: 'P' }), 'ORIENTADO EN PERSONA, DESORIENTADO EN TIEMPO Y LUGAR');
  assert.equal(neuroOrientClause({ orient: 'TL' }), 'ORIENTADO EN TIEMPO Y LUGAR, DESORIENTADO EN PERSONA');
});
