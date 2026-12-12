/**
 * The pull fold mirrors the Worker's deletion rule: within one pulled batch, an identity
 * op clears the patient's tombstone only when it is not older than the delete. Checked
 * 1 ms on either side, for the entry root and for /fields, plus non-identity paths.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOpFold, foldCloudOp } from './pull-apply-state.mjs';

const DELETED = '2026-08-05T12:00:00.000Z';
const MINUS_1MS = '2026-08-05T11:59:59.999Z';
const PLUS_1MS = '2026-08-05T12:00:00.001Z';

function foldAll(ops) {
  const fold = createOpFold();
  for (const op of ops) foldCloudOp(fold, op);
  return fold;
}
const tomb = (deletedAt = DELETED) => ({ path: 'tombstones/p1', value: deletedAt ? { deletedAt } : {}, updatedAt: DELETED, actorId: 'a' });

describe('pull fold: tombstone vs identity op clock', () => {
  for (const path of ['entries/p1', 'entries/p1/fields']) {
    it(`${path} 1 ms older than the delete keeps the tombstone`, () => {
      const fold = foldAll([tomb(), { path, value: { nombre: 'X' }, updatedAt: MINUS_1MS, actorId: 'b', readmit: true }]);
      assert.deepEqual(fold.tombstones.p1, { deletedAt: DELETED, actorId: 'a' });
    });

    it(`${path} 1 ms newer than the delete clears it`, () => {
      const fold = foldAll([tomb(), { path, value: { nombre: 'X' }, updatedAt: PLUS_1MS, actorId: 'b', readmit: true }]);
      assert.equal(fold.tombstones.p1, undefined);
    });
  }

  it('a content op (note, labs), however new, does not clear the tombstone', () => {
    const fold = foldAll([
      tomb(),
      { path: 'entries/p1/note', value: { text: 'x' }, updatedAt: PLUS_1MS, actorId: 'b' },
      { path: 'labSidecars/p1/s1', value: {}, updatedAt: PLUS_1MS, actorId: 'b' },
    ]);
    assert.ok(fold.tombstones.p1);
  });

  it('an identity op for another patient leaves this tombstone alone', () => {
    const fold = foldAll([tomb(), { path: 'entries/p2/fields', value: {}, updatedAt: PLUS_1MS, actorId: 'b' }]);
    assert.ok(fold.tombstones.p1);
  });

  it('a later delete in the same batch re-deletes a patient re-admitted earlier in it', () => {
    const fold = foldAll([
      tomb(),
      { path: 'entries/p1/fields', value: {}, updatedAt: PLUS_1MS, actorId: 'b', readmit: true },
      { path: 'tombstones/p1', value: { deletedAt: '2026-08-05T15:00:00.000Z' }, updatedAt: '2026-08-05T15:00:00.000Z', actorId: 'a' },
    ]);
    assert.equal(fold.tombstones.p1.deletedAt, '2026-08-05T15:00:00.000Z');
  });
});
