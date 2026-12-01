import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SnapshotCoalescer, SNAPSHOT_CACHE_TTL_MS, SNAPSHOT_CACHE_MAX_LAG } from './room-snapshot-cache.js';

function setup(revisions) {
  let t = 0;
  let loads = 0;
  const queue = [...revisions];
  const c = new SnapshotCoalescer({
    now: () => t,
    load: async () => {
      loads += 1;
      await new Promise((r) => setTimeout(r, 5));
      const revision = queue.length > 1 ? queue.shift() : queue[0];
      return { revision, state: { rev: revision } };
    },
  });
  return { c, loads: () => loads, tick: (ms) => (t += ms) };
}

describe('SnapshotCoalescer', () => {
  it('concurrent pulls share one load', async () => {
    const s = setup([200]);
    const out = await Promise.all([1, 2, 3, 4, 5].map(() => s.c.get('r', 200)));
    assert.equal(s.loads(), 1);
    assert.ok(out.every((o) => o.revision === 200));
  });

  it('serves the cached snapshot while young and close, then reloads', async () => {
    const s = setup([200, 260]);
    await s.c.get('r', 200);
    const hit = await s.c.get('r', 200 + SNAPSHOT_CACHE_MAX_LAG);
    assert.equal(hit.hit, true);
    assert.equal(hit.revision, 200, 'reports the revision it was read at');
    assert.equal(s.loads(), 1);
    const far = await s.c.get('r', 200 + SNAPSHOT_CACHE_MAX_LAG + 1);
    assert.equal(far.hit, false);
    assert.equal(s.loads(), 2);
  });

  it('expires after the TTL', async () => {
    const s = setup([200, 201]);
    await s.c.get('r', 200);
    s.tick(SNAPSHOT_CACHE_TTL_MS);
    const res = await s.c.get('r', 200);
    assert.equal(res.hit, false);
    assert.equal(s.loads(), 2);
  });

  it('a failed load is not cached and does not wedge later pulls', async () => {
    let fail = true;
    const c = new SnapshotCoalescer({
      load: async () => {
        if (fail) throw new Error('D1_ERROR: overloaded');
        return { revision: 5, state: {} };
      },
    });
    await assert.rejects(c.get('r', 5));
    fail = false;
    assert.equal((await c.get('r', 5)).revision, 5);
  });
});
