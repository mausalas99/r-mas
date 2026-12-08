import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDocuments, checkDatabase } from './estado-selfcheck.mjs';

test('the three shipped templates fill with a synthetic patient', async () => {
  const docs = await checkDocuments();
  assert.deepEqual(docs.map((d) => d.generator), ['nota', 'indicaciones', 'listado']);
  for (const d of docs) assert.deepEqual([d.problems, d.error], [[], null], d.generator);
});

test('a broken template gives an error, not a crash', async () => {
  const docs = await checkDocuments({ readTemplate: async () => Buffer.from('not a docx') });
  assert.ok(docs.every((d) => d.error));
});

const db = (rows, state = 'unlocked') => ({ getState: () => state, getDb: () => ({ pragma: () => rows }) });

test('database damage check uses the SQLite quick_check answer', () => {
  assert.equal(checkDatabase(db([{ quick_check: 'ok' }])).damaged, false);
  assert.equal(checkDatabase(db([{ quick_check: 'row 3 missing' }])).damaged, true);
  assert.equal(checkDatabase(db([], 'locked')).damaged, null);
  assert.equal(checkDatabase(null).state, null);
});
