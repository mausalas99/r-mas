/**
 * Invariants of the Nube/LAN merge helpers (fast-check, synthetic data).
 * Rule under test: a merge never drops what only one side has.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { mergeAnteriores, withMergedAnteriores, anteriorKey, incomingDocWinsLww, mergeLabHistorySets, DOC_ANTERIORES_MAX } from './patient-merge.mjs';

const cfg = { seed: 20261203, numRuns: Number(process.env.FC_RUNS || 1500) };
const iso = fc.integer({ min: 0, max: 400 }).map((d) => new Date(Date.UTC(2026, 0, 1) + d * 3600e3).toISOString());
const ant = fc.record({ fecha: fc.constantFrom('01/01/2026', '02/01/2026', '03/01/2026', '04/01/2026', '05/01/2026', ''), guardada: iso, texto: fc.string({ maxLength: 5 }) });
const ants = fc.array(ant, { maxLength: 10 });
const keys = (l) => new Set(l.map(anteriorKey));

test('INV mergeAnteriores: keeps every fecha either side has (under the cap)', () => {
  fc.assert(fc.property(ants, ants, (a, b) => {
    const got = keys(mergeAnteriores(a, b));
    for (const k of [...keys(a), ...keys(b)]) assert.ok(got.has(k), k);
  }), cfg);
});

test('INV mergeAnteriores: one per fecha, newest-first, capped, and idempotent', () => {
  const big = fc.array(fc.record({ fecha: fc.stringMatching(/^[0-9]{2}\/[0-9]{2}\/2026$/), guardada: iso }), { maxLength: 80 });
  fc.assert(fc.property(big, big, (a, b) => {
    const m = mergeAnteriores(a, b);
    assert.ok(m.length <= DOC_ANTERIORES_MAX);
    assert.equal(keys(m).size, m.length);
    for (let i = 1; i < m.length; i++) assert.ok(m[i - 1].guardada >= m[i].guardada);
    assert.deepEqual(mergeAnteriores(m, m), m);
  }), cfg);
});

test('INV mergeAnteriores: commutative on the set of kept fechas', () => {
  fc.assert(fc.property(ants, ants, (a, b) => assert.deepEqual(keys(mergeAnteriores(a, b)), keys(mergeAnteriores(b, a)))), cfg);
});

test('INV mergeAnteriores: total on junk', () => {
  fc.assert(fc.property(fc.anything(), fc.anything(), (a, b) => { assert.ok(Array.isArray(mergeAnteriores(a, b))); }), cfg);
});

test('INV withMergedAnteriores: keeps every winner field; adds no other field', () => {
  const doc = fc.record({ updatedAt: iso, a: fc.string({ maxLength: 4 }), anteriores: ants }, { requiredKeys: ['updatedAt', 'a'] });
  fc.assert(fc.property(doc, fc.oneof(doc, fc.constant(null), fc.constant(undefined)), (w, o) => {
    const r = withMergedAnteriores(w, o);
    for (const k of ['updatedAt', 'a']) assert.equal(r[k], w[k]);
    assert.ok(Object.keys(r).every((k) => k in w || k === 'anteriores'));
    for (const k of keys(w.anteriores || [])) assert.ok(keys(r.anteriores || []).has(k));
  }), cfg);
});

test('INV incomingDocWinsLww: with both clocks, exactly one side wins unless tie (tie -> local)', () => {
  fc.assert(fc.property(iso, iso, (l, r) => {
    const inc = incomingDocWinsLww({ updatedAt: l }, { updatedAt: r });
    const loc = incomingDocWinsLww({ updatedAt: r }, { updatedAt: l });
    assert.equal(inc, r > l);
    if (l !== r) assert.notEqual(inc, loc); else assert.ok(!inc && !loc);
  }), cfg);
});

test('INV incomingDocWinsLww: a clocked local doc never loses to a clockless, null or empty room copy', () => {
  fc.assert(fc.property(iso, (t) => {
    assert.equal(incomingDocWinsLww({}, { updatedAt: t }), true);
    assert.equal(incomingDocWinsLww({ updatedAt: t }, { evolucion: 'X' }), false);
    assert.equal(incomingDocWinsLww({ updatedAt: t }, {}), false);
    assert.equal(incomingDocWinsLww({ updatedAt: t }, null), false);
    assert.equal(incomingDocWinsLww({ evolucion: 'A' }, { evolucion: 'B' }), true);
  }), cfg);
});

// Sets without resLabs/sourceText cannot be deduplicated, so none may be dropped.
// fecha/hora derive from the id: two empty sets with the same day+hora are (by design) analyte duplicates.
const bareSet = fc
  .record({ n: fc.integer({ min: 0, max: 400 }), updatedAt: iso, tag: fc.string({ maxLength: 3 }) })
  .map(({ n, updatedAt, tag }) => ({ id: String(1000000000000 + n), fecha: `${String((n % 28) + 1).padStart(2, '0')}/${String((n % 12) + 1).padStart(2, '0')}/${2020 + (n % 7)}`, hora: `${String(n % 24).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`, updatedAt, tag }));
const sets = fc.array(bareSet, { maxLength: 8 });

test('INV mergeLabHistorySets: result ids === union of ids (no drop, no invention)', () => {
  fc.assert(fc.property(sets, sets, (a, b) => {
    const ids = new Set(mergeLabHistorySets(a, b).map((s) => s.id));
    assert.deepEqual(ids, new Set([...a, ...b].map((s) => s.id)));
  }), cfg);
});

test('INV mergeLabHistorySets: idempotent on ids and commutative on ids', () => {
  fc.assert(fc.property(sets, sets, (a, b) => {
    const ids = (l) => new Set(l.map((s) => s.id));
    const m = mergeLabHistorySets(a, b);
    assert.deepEqual(ids(mergeLabHistorySets(m, m)), ids(m));
    assert.deepEqual(ids(mergeLabHistorySets(b, a)), ids(m));
  }), cfg);
});

test('INV mergeLabHistorySets: for a shared id the newer updatedAt wins', () => {
  fc.assert(fc.property(bareSet, iso, fc.string({ maxLength: 3 }), (s, t2, tag2) => {
    const other = { ...s, updatedAt: t2, tag: tag2 };
    const [r] = mergeLabHistorySets([s], [other]);
    assert.equal(r.tag, t2 >= s.updatedAt ? tag2 : s.tag);
  }), cfg);
});
