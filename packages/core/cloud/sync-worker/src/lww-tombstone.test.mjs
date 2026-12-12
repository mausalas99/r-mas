/**
 * Patient deletion (tombstones) at the clock boundary. A deleted patient may come back only
 * through an explicit re-admit on an identity path whose clock is not older than the delete,
 * or through a new patient id carrying the same chart number after the delete. Each case is
 * checked 1 ms on either side of the deletion, and every refusal also checks that the op is
 * not reported as applied (an applied op is broadcast, and a peer applying it would recreate
 * the patient).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, emptyState } from './lww.js';

const BEFORE = '2026-08-05T10:00:00.000Z';
const DELETED = '2026-08-05T12:00:00.000Z';
const MINUS_1MS = '2026-08-05T11:59:59.999Z';
const PLUS_1MS = '2026-08-05T12:00:00.001Z';

const fields = (pid, updatedAt, extra = {}) => ({
  path: `entries/${pid}/fields`,
  value: { nombre: 'REINGRESO', registro: '9000013-4' },
  updatedAt,
  actorId: 'b',
  ...extra,
});
const root = (pid, updatedAt, extra = {}) => ({
  path: `entries/${pid}`,
  value: { id: pid, cama: '12' },
  updatedAt,
  actorId: 'b',
  ...extra,
});
const tombstone = (pid, updatedAt, value = { registro: '9000013-4', deletedAt: updatedAt }) => ({
  path: `tombstones/${pid}`,
  value,
  updatedAt,
  actorId: 'a',
});

/** p1 admitted, then deleted at DELETED. */
function deletedP1(tomb = tombstone('p1', DELETED)) {
  const { state } = applyOps(emptyState(), [
    { path: 'entries/p1/fields', value: { nombre: 'ORIGINAL', registro: '9000013-4' }, updatedAt: BEFORE, actorId: 'a' },
    { path: 'labSidecars/p1/set1', value: { resLabs: [] }, updatedAt: BEFORE, actorId: 'a' },
    tomb,
  ]);
  assert.equal(state.entries.length, 0);
  assert.ok(state.tombstones.p1);
  return state;
}

/** The op was refused as tombstoned: not applied, no entry, tombstone and versions untouched. */
function assertStaysDeleted(out, op) {
  assert.deepEqual(out.applied, [], 'nothing may be broadcast to peers');
  assert.deepEqual(out.rejected.map((r) => [r.op.path, r.reason]), [[op.path, 'tombstoned']]);
  assert.deepEqual(out.state.entries, []);
  assert.ok(out.state.tombstones.p1, 'tombstone kept');
  assert.equal(out.state.entityVersions[op.path]?.updatedAt === op.updatedAt, false, 'clock not advanced');
}

describe('re-admit of the same patient id, at the deletion clock boundary', () => {
  for (const make of [fields, root]) {
    const kind = make === fields ? 'fields' : 'root';

    it(`${kind}: a re-admit 1 ms older than the delete does not bring the patient back`, () => {
      const op = make('p1', MINUS_1MS, { readmit: true });
      assertStaysDeleted(applyOps(deletedP1(), [op]), op);
    });

    it(`${kind}: a re-admit 1 ms newer than the delete brings the patient back`, () => {
      const op = make('p1', PLUS_1MS, { readmit: true });
      const out = applyOps(deletedP1(), [op]);
      assert.deepEqual(out.applied, [op]);
      assert.deepEqual(out.rejected, []);
      assert.equal(out.state.tombstones.p1, undefined);
      assert.deepEqual(out.state.entries.map((e) => e.id), ['p1']);
      assert.deepEqual(out.state.entityVersions[op.path], { updatedAt: PLUS_1MS, actorId: 'b' });
    });

    it(`${kind}: without readmit, even a much newer copy stays deleted`, () => {
      const op = make('p1', '2026-08-06T00:00:00.000Z');
      assertStaysDeleted(applyOps(deletedP1(), [op]), op);
    });
  }

  it('readmit on a content path (note, labs) never revives, however new', () => {
    for (const op of [
      { path: 'entries/p1/note', value: { text: 'x' }, updatedAt: PLUS_1MS, actorId: 'b', readmit: true },
      { path: 'labSidecars/p1/set2', value: { resLabs: [] }, updatedAt: PLUS_1MS, actorId: 'b', readmit: true },
    ]) {
      assertStaysDeleted(applyOps(deletedP1(), [op]), op);
    }
  });

  it('readmit for one patient does not clear another patient’s tombstone', () => {
    let s = deletedP1();
    s = applyOps(s, [tombstone('p2', DELETED, { deletedAt: DELETED })]).state;
    const out = applyOps(s, [fields('p2', PLUS_1MS, { readmit: true, value: { nombre: 'OTRO' } })]);
    assert.equal(out.state.tombstones.p2, undefined);
    assert.ok(out.state.tombstones.p1, 'p1 still deleted');
    assert.deepEqual(out.state.entries.map((e) => e.id), ['p2']);
  });

  it('the boundary is the stored deletedAt, not the tombstone op clock', () => {
    // A tombstone pushed late: op clock 13:00, but the patient was deleted at 12:00.
    const s = deletedP1(tombstone('p1', '2026-08-05T13:00:00.000Z', { deletedAt: DELETED }));
    assert.equal(s.tombstones.p1.deletedAt, DELETED);
    assert.equal(applyOps(s, [fields('p1', PLUS_1MS, { readmit: true })]).state.tombstones.p1, undefined);
  });

  it('a tombstone without deletedAt falls back to its op clock as the boundary', () => {
    const s = deletedP1(tombstone('p1', DELETED, {}));
    assert.equal(s.tombstones.p1.deletedAt, DELETED);
    const early = fields('p1', MINUS_1MS, { readmit: true });
    assertStaysDeleted(applyOps(s, [early]), early);
    assert.equal(applyOps(s, [fields('p1', PLUS_1MS, { readmit: true })]).state.tombstones.p1, undefined);
  });

  it('in one batch, a delete followed by an older re-admit leaves the patient deleted', () => {
    const s = applyOps(emptyState(), [fields('p1', BEFORE, { actorId: 'a' })]).state;
    const out = applyOps(s, [tombstone('p1', DELETED), fields('p1', MINUS_1MS, { readmit: true })]);
    assert.deepEqual(out.state.entries, []);
    assert.ok(out.state.tombstones.p1);
    assert.deepEqual(out.applied.map((o) => o.path), ['tombstones/p1']);
  });
});

describe('after a valid re-admit', () => {
  it('replaying the original delete (same clock) is stale and does not delete again', () => {
    const s = applyOps(deletedP1(), [fields('p1', PLUS_1MS, { readmit: true })]).state;
    const out = applyOps(s, [tombstone('p1', DELETED)]);
    assert.deepEqual(out.rejected.map((r) => r.reason), ['stale']);
    assert.deepEqual(out.state.entries.map((e) => e.id), ['p1']);
    assert.equal(out.state.tombstones.p1, undefined);
  });

  it('a new delete with a newer clock deletes again, and wipes labs added since', () => {
    let s = applyOps(deletedP1(), [
      fields('p1', PLUS_1MS, { readmit: true }),
      { path: 'labSidecars/p1/set3', value: { resLabs: [] }, updatedAt: PLUS_1MS, actorId: 'b' },
    ]).state;
    assert.ok(s.labSidecars.p1.set3);
    s = applyOps(s, [tombstone('p1', '2026-08-05T15:00:00.000Z')]).state;
    assert.deepEqual(s.entries, []);
    assert.equal(s.labSidecars.p1, undefined);
    assert.equal(s.tombstones.p1.deletedAt, '2026-08-05T15:00:00.000Z');
  });
});

describe('re-admit under a new patient id with the same chart number', () => {
  const newAdmit = (updatedAt, value = { nombre: 'NUEVO', registro: '9000013-4' }) => ({
    path: 'entries/p-new/fields',
    value,
    updatedAt,
    actorId: 'b',
  });

  it('1 ms before the delete: the old tombstone stays (the new patient is still admitted)', () => {
    const out = applyOps(deletedP1(), [newAdmit(MINUS_1MS)]);
    assert.ok(out.state.tombstones.p1, 'an op older than the delete cannot clear it');
    assert.deepEqual(out.state.entries.map((e) => e.id), ['p-new']);
  });

  it('1 ms after the delete: the old tombstone is cleared', () => {
    const out = applyOps(deletedP1(), [newAdmit(PLUS_1MS)]);
    assert.equal(out.state.tombstones.p1, undefined);
    assert.deepEqual(out.state.entries.map((e) => e.id), ['p-new']);
  });

  it('a different chart number, or none, leaves the tombstone alone', () => {
    for (const value of [{ nombre: 'NUEVO', registro: '1111-1' }, { nombre: 'NUEVO' }]) {
      assert.ok(applyOps(deletedP1(), [newAdmit(PLUS_1MS, value)]).state.tombstones.p1, JSON.stringify(value));
    }
  });

  it('only the matching tombstone clears when several patients are deleted', () => {
    let s = deletedP1();
    s = applyOps(s, [tombstone('p2', DELETED, { registro: '2222-2', deletedAt: DELETED })]).state;
    s = applyOps(s, [newAdmit(PLUS_1MS)]).state;
    assert.equal(s.tombstones.p1, undefined);
    assert.ok(s.tombstones.p2);
  });
});
