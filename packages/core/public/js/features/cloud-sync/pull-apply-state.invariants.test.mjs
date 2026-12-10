/**
 * Invariants of the Nube pull fold (past bug 2026-09-17: a partial payload wiped notes).
 * Synthetic data only. fast-check, 1000+ runs each.
 *  - a key absent from the cloud entry is absent from the LAN entry (never "cleared")
 *  - a ciphertext envelope is never copied into the LAN entry
 *  - an ops batch touching only some fields never produces the others
 *  - ops on DIFFERENT fields of one patient commute
 *  - re-applying the same op list is a no-op (idempotent fold)
 *  - a later op on a field wins; other fields keep their value
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { cloudEntryToLanEntry, opsToLanEntries, createOpFold, foldCloudOp, opFoldToLanEntries } from './pull-apply-state.mjs';

const cfg = { seed: 20261203, numRuns: Number(process.env.FC_RUNS || 1500) };
const DOC_KEYS = ['note', 'indicaciones', 'medReceta', 'vpo', 'listadoProblemas', 'medPharmProfile'];
const ENC = { enc: 1, iv: 'AAAA', ct: 'BBBB' };
const docVal = fc.dictionary(fc.constantFrom('a', 'b', 'c', 'updatedAt'), fc.string({ maxLength: 6 }), { minKeys: 1, maxKeys: 3 });
const subset = fc.subarray(DOC_KEYS);
const entryOf = (keys, vals) => ({ id: 'p1', name: 'DEMO', ...Object.fromEntries(keys.map((k, i) => [k, vals[i]])) });

test('INV absent key stays absent; present plain key is carried', () => {
  fc.assert(
    fc.property(subset, fc.array(docVal, { minLength: 6, maxLength: 6 }), (keys, vals) => {
      const lan = cloudEntryToLanEntry(entryOf(keys, vals), {});
      for (const k of DOC_KEYS) assert.equal(Object.prototype.hasOwnProperty.call(lan, k), keys.includes(k), k);
    }),
    cfg
  );
});

test('INV ciphertext envelope never reaches the LAN entry', () => {
  fc.assert(
    fc.property(subset, fc.array(docVal, { minLength: 6, maxLength: 6 }), (encKeys, vals) => {
      const e = entryOf(DOC_KEYS, vals);
      for (const k of encKeys) e[k] = { ...ENC };
      const lan = cloudEntryToLanEntry(e, {});
      for (const k of DOC_KEYS) assert.equal(k in lan, !encKeys.includes(k), k);
    }),
    cfg
  );
});

const op = (field, value) => ({ path: `entries/p1/${field}`, value });
const fieldOp = fc.tuple(fc.constantFrom(...DOC_KEYS), docVal).map(([f, v]) => op(f, v));

test('INV ops batch only yields keys it touched (partial batch never wipes the rest)', () => {
  fc.assert(
    fc.property(fc.array(fieldOp, { maxLength: 8 }), (ops) => {
      const touched = new Set(ops.map((o) => o.path.split('/')[2]));
      const lan = opsToLanEntries([op('fields', { name: 'DEMO' }), ...ops])[0];
      for (const k of DOC_KEYS) assert.equal(k in lan, touched.has(k), k);
    }),
    cfg
  );
});

test('INV ops on different fields commute', () => {
  fc.assert(
    fc.property(fc.array(fieldOp, { maxLength: 8 }), fc.nat(), (ops, seed) => {
      // keep the last op per field, then shuffle: one op per field means every order is "different fields"
      const last = new Map(ops.map((o) => [o.path, o]));
      const uniq = [...last.values()];
      const rot = uniq.length ? seed % uniq.length : 0;
      const shuffled = [...uniq.slice(rot), ...uniq.slice(0, rot)].reverse();
      assert.deepEqual(opsToLanEntries(shuffled), opsToLanEntries(uniq));
    }),
    cfg
  );
});

test('INV fold is idempotent: applying the op list twice === once', () => {
  fc.assert(
    fc.property(fc.array(fieldOp, { maxLength: 8 }), (ops) => {
      assert.deepEqual(opsToLanEntries([...ops, ...ops]), opsToLanEntries(ops));
    }),
    cfg
  );
});

test('INV later op on a field wins and leaves other fields alone', () => {
  fc.assert(
    fc.property(fc.array(fieldOp, { maxLength: 6 }), fc.constantFrom(...DOC_KEYS), docVal, (pre, f, v) => {
      const before = opsToLanEntries(pre)[0];
      const after = opsToLanEntries([...pre, op(f, v)])[0];
      assert.deepEqual(after[f], v);
      for (const k of DOC_KEYS) if (k !== f) assert.deepEqual(after?.[k], before?.[k], k);
    }),
    cfg
  );
});

test('INV total: stray paths / junk ops never throw', () => {
  fc.assert(
    fc.property(fc.array(fc.record({ path: fc.string({ maxLength: 20 }), value: fc.anything() }), { maxLength: 8 }), (ops) => {
      const fold = createOpFold();
      ops.forEach((o) => foldCloudOp(fold, o));
      opFoldToLanEntries(fold);
    }),
    cfg
  );
});

test('clinicalOps fold keeps the newest leave and rejoin stamp per (team, user)', () => {
  const T = 'team-1';
  const U = 'user-1';
  const doc = (removedAt, joinedAt) => ({
    team_membership_removals: [{ team_id: T, user_id: U, removed_at: removedAt }],
    team_membership_rejoins: [{ team_id: T, user_id: U, joined_at: joinedAt }],
  });
  const fold = createOpFold();
  foldCloudOp(fold, { path: 'clinicalOps', value: doc('2026-12-01T21:56:57.000Z', '2026-12-01T12:35:36.000Z') });
  foldCloudOp(fold, { path: 'clinicalOps', value: doc('2026-12-01T21:56:57.000Z', '2026-12-10T20:03:45.123Z') });
  foldCloudOp(fold, { path: 'clinicalOps', value: doc('2026-11-30T00:00:00.000Z', '2026-12-01T12:35:36.000Z') });
  assert.deepEqual(fold.clinicalOps.team_membership_rejoins.map((r) => r.joined_at), ['2026-12-10T20:03:45.123Z']);
  assert.deepEqual(fold.clinicalOps.team_membership_removals.map((r) => r.removed_at), ['2026-12-01T21:56:57.000Z']);
});
