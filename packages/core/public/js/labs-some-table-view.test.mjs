import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSomeTablesModel } from './labs-some-table-render.mjs';

test('SOME tables model is null without departments', () => {
  assert.equal(buildSomeTablesModel({ departments: [] }), null);
});
