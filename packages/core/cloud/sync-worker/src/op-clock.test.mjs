/**
 * The Worker refuses op clocks that are not in toISOString form, per op, because clocks
 * are compared as strings and any other shape can order an older edit or re-admit first.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isCanonicalIsoClock } from './op-clock.js';
import { applyOps, emptyState } from './lww.js';

const OK = '2026-08-05T12:00:00.000Z';
const BAD = [
  '2026-08-05T12:00:00Z', // no milliseconds: sorts after 12:00:00.001Z as text
  '2026-08-05T14:00:00.000+02:00', // offset: compared as text, ignores the +02:00
  '2026-08-05T12:00:00.000', // no zone
  '2026-08-05 12:00:00.000Z',
  '2026-02-30T12:00:00.000Z', // not a real date
  '2026-08-05T24:00:00.000Z',
  '2026-08-05T12:00:00.0000Z',
  ' 2026-08-05T12:00:00.000Z',
  '1754395200000',
  't1',
  '',
];

describe('isCanonicalIsoClock', () => {
  it('accepts exactly what toISOString produces', () => {
    assert.equal(isCanonicalIsoClock(OK), true);
    assert.equal(isCanonicalIsoClock(new Date(0).toISOString()), true);
    assert.equal(isCanonicalIsoClock('2000-01-01T00:00:00.000Z'), true, 'the client floor clock');
  });
  it('refuses every other shape and non-strings', () => {
    for (const v of [...BAD, null, undefined, 1754395200000, {}]) {
      assert.equal(isCanonicalIsoClock(v), false, JSON.stringify(v));
    }
  });
});

describe('applyOps refuses non-ISO clocks per op', () => {
  it('each bad updatedAt is rejected as invalid_clock and changes nothing; good ops in the batch still apply', () => {
    for (const bad of BAD) {
      const good = { path: 'entries/p1/note', value: { text: 'ok' }, updatedAt: OK, actorId: 'a' };
      const wrong = { path: 'entries/p2/note', value: { text: 'x' }, updatedAt: bad, actorId: 'a' };
      const out = applyOps(emptyState(), [wrong, good]);
      assert.deepEqual(out.applied, [good], bad);
      assert.deepEqual(out.rejected.map((r) => [r.op.path, r.reason]), [['entries/p2/note', 'invalid_clock']], bad);
      assert.deepEqual(out.state.entries.map((e) => e.id), ['p1'], bad);
      assert.equal(out.state.entityVersions['entries/p2/note'], undefined, bad);
    }
  });

  it('a batch of only bad clocks is rejected without touching the state', () => {
    const s = emptyState();
    const out = applyOps(s, [{ path: 'entries/p1/note', value: {}, updatedAt: '2026-08-05T12:00:00Z', actorId: 'a' }]);
    assert.equal(out.state, s);
    assert.deepEqual(out.rejected.map((r) => r.reason), ['invalid_clock']);
  });

  it('a tombstone with a non-ISO deletedAt is refused, so it cannot set a wrong re-admit boundary', () => {
    let s = applyOps(emptyState(), [{ path: 'entries/p1/fields', value: { nombre: 'A' }, updatedAt: OK, actorId: 'a' }]).state;
    const out = applyOps(s, [{ path: 'tombstones/p1', value: { deletedAt: '2026-08-05T13:00:00Z' }, updatedAt: '2026-08-05T13:00:00.000Z', actorId: 'a' }]);
    assert.deepEqual(out.rejected.map((r) => r.reason), ['invalid_clock']);
    assert.deepEqual(out.state.entries.map((e) => e.id), ['p1'], 'patient not deleted');
    s = applyOps(s, [{ path: 'tombstones/p1', value: {}, updatedAt: '2026-08-05T13:00:00.000Z', actorId: 'a' }]).state;
    assert.equal(s.tombstones.p1.deletedAt, '2026-08-05T13:00:00.000Z', 'missing deletedAt still falls back to updatedAt');
  });

  it('a stale clock is still reported as stale, not invalid', () => {
    const s = applyOps(emptyState(), [{ path: 'entries/p1/note', value: {}, updatedAt: OK, actorId: 'a' }]).state;
    const out = applyOps(s, [{ path: 'entries/p1/note', value: {}, updatedAt: '2026-08-05T11:00:00.000Z', actorId: 'a' }]);
    assert.deepEqual(out.rejected.map((r) => r.reason), ['stale']);
  });
});
