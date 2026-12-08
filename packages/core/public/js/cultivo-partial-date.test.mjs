import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completePartialFechaForCultivo } from './cultivo-block-core.mjs';

test('culture sample date takes its year from the report date, never after it', () => {
  assert.equal(completePartialFechaForCultivo('30/12', { fecha: '02/01/2027' }), '30/12/2026');
  assert.equal(completePartialFechaForCultivo('18/09', { fecha: '20/09/2026' }), '18/09/2026');
  assert.equal(completePartialFechaForCultivo('31/02', { fecha: '05/03/2026' }), '31/02');
});
