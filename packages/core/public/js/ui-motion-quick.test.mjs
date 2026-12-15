import test from 'node:test';
import assert from 'node:assert/strict';
import { staggerIn, fadeIn, expandIn, riseIn, glideFrom, snapTops, toggleHeight, fadeOutEl, MOTION_MS } from './ui-motion.mjs';

function fakeEl(extra) {
  const calls = [];
  const el = Object.assign({
    hidden: false, offsetHeight: 40, isConnected: true, calls,
    animate(frames, opts) {
      calls.push({ frames, opts });
      return { finished: Promise.resolve(), cancel() {} };
    },
    getBoundingClientRect() { return { top: 0 }; },
  }, extra);
  return el;
}

function withReduced(on, fn) {
  const prev = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: on });
  return Promise.resolve(fn()).finally(() => { globalThis.matchMedia = prev; });
}

test('staggerIn: 45 ms steps, total under 400 ms, and no row shows before the rows above it', async () => {
  await withReduced(false, () => {
    const rows = Array.from({ length: 12 }, () => fakeEl());
    assert.equal(staggerIn(rows), 12);
    const delays = rows.map((r) => (r.calls[0] ? r.calls[0].opts.delay : -1));
    assert.ok(delays.every((d, i) => !i || d >= delays[i - 1]), 'delays ' + delays);
    const ends = rows.map((r) => r.calls[0].opts.delay + r.calls[0].opts.duration);
    assert.equal(r0(rows).opts.delay, 0);
    assert.equal(rows[1].calls[0].opts.delay, 45);
    assert.ok(Math.max(...ends) <= 400, 'total ' + Math.max(...ends));
  });
});
const r0 = (rows) => rows[0].calls[0];

test('reduced motion: nothing animates, helpers still finish', async () => {
  await withReduced(true, async () => {
    const rows = [fakeEl(), fakeEl()];
    staggerIn(rows);
    fadeIn(rows[0]);
    expandIn(rows[0]);
    assert.equal(rows[0].calls.length + rows[1].calls.length, 0);
    await fadeOutEl(rows[0]);
    const panel = fakeEl({ hidden: true });
    toggleHeight(panel, true);
    assert.equal(panel.hidden, false);
    toggleHeight(panel, false);
    assert.equal(panel.hidden, true);
  });
});

test('glideFrom: slides a moved element from its old place, skips one that stayed', async () => {
  await withReduced(false, () => {
    const a = fakeEl({ getBoundingClientRect: () => ({ top: 100 }) });
    const b = fakeEl({ getBoundingClientRect: () => ({ top: 50 }) });
    const before = new Map([[a, 60], [b, 50]]);
    glideFrom(before, MOTION_MS.normal);
    assert.equal(a.calls[0].frames[0].transform, 'translateY(-40px)');
    assert.equal(a.calls[0].opts.duration, 160);
    assert.equal(b.calls.length, 0);
    assert.equal(snapTops([a]).get(a), 100);
  });
});

test('toggleHeight: opening grows, closing shrinks then hides', async () => {
  await withReduced(false, async () => {
    const el = fakeEl({ hidden: true });
    toggleHeight(el, true);
    assert.equal(el.hidden, false);
    assert.equal(el.calls[0].opts.duration, MOTION_MS.slow);
    toggleHeight(el, false);
    assert.equal(el.hidden, false);
    await Promise.resolve(); await Promise.resolve();
    assert.equal(el.hidden, true);
  });
});

test('riseIn: opacity and transform only, never height', async () => {
  await withReduced(false, async () => {
    const el = fakeEl();
    riseIn(el);
    assert.ok(el.calls[0].frames.every((f) => !('height' in f)));
    assert.equal(el.calls[0].opts.duration, MOTION_MS.normal);
  });
});
