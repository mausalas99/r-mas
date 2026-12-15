// An animation asked to turn round halfway starts from where it is, and the last request wins.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from './ui-motion.mjs';

const { glideFrom, toggleHeight, MOTION_MS } = M;
const scrollBehavior = () => M.scrollBehavior();

function withMotion(reduced, fn) {
  const prev = { mm: globalThis.matchMedia, cs: globalThis.getComputedStyle };
  globalThis.matchMedia = () => ({ matches: reduced });
  globalThis.getComputedStyle = (el) => ({ opacity: String(el.drawnOpacity ?? 1), marginBottom: '0px' });
  return Promise.resolve(fn()).finally(() => { globalThis.matchMedia = prev.mm; globalThis.getComputedStyle = prev.cs; });
}

/** An element whose drawn height and top follow the animation that runs on it. */
function liveEl() {
  const el = {
    hidden: false, isConnected: true, natural: 100, drawn: null, top: 0, shift: 0, calls: [],
    get offsetHeight() { return this.hidden ? 0 : this.drawn ?? this.natural; },
    getBoundingClientRect() { return { top: this.top + this.shift }; },
    animate(frames) {
      let ok; let fail;
      const a = { finished: new Promise((a1, b1) => { ok = a1; fail = b1; }) };
      a.cancel = () => { el.drawn = null; el.drawnOpacity = 1; el.shift = 0; fail(new Error('AbortError')); };
      a.finish = () => ok();
      a.finished.catch(() => {});
      el.calls.push({ frames, a });
      return a;
    },
  };
  return el;
}
const tick = () => new Promise((f) => setTimeout(f, 0));

test('toggleHeight: close then open halfway stays open and grows from the drawn height to the natural one', () => withMotion(false, async () => {
  const el = liveEl();
  toggleHeight(el, false);
  el.drawn = 40; el.drawnOpacity = 0.4;
  toggleHeight(el, true);
  const up = el.calls.at(-1).frames;
  assert.equal(up[0].height, '40px');
  assert.equal(Number(up[0].opacity), 0.4);
  assert.equal(up[1].height, '100px');
  await tick();
  assert.equal(el.hidden, false, 'the cancelled close must not hide the panel');
}));

test('toggleHeight: open then close halfway shrinks from the drawn height', () => withMotion(false, async () => {
  const el = liveEl(); el.hidden = true;
  toggleHeight(el, true);
  el.drawn = 30; el.drawnOpacity = 0.3;
  toggleHeight(el, false);
  const { frames, a } = el.calls.at(-1);
  assert.equal(frames[0].height, '30px');
  assert.equal(Number(frames[0].opacity), 0.3);
  a.finish(); await tick();
  assert.equal(el.hidden, true);
}));

test('toggleHeight without a direction turns round a panel that is still closing', () => withMotion(false, async () => {
  const el = liveEl();
  toggleHeight(el);
  assert.equal(el.calls.at(-1).frames[1].height, '0px');
  el.drawn = 50;
  toggleHeight(el);
  assert.equal(el.calls.at(-1).frames[1].height, '100px');
  await tick();
  assert.equal(el.hidden, false);
}));

test('glideFrom: a second glide starts where the first one was drawn', () => withMotion(false, () => {
  const el = liveEl();
  el.top = 100;
  glideFrom(new Map([[el, 200]]), MOTION_MS.normal);
  el.shift = 60; // drawn at 160, halfway
  const drawn = el.getBoundingClientRect().top;
  el.top = 50;
  glideFrom(new Map([[el, drawn]]), MOTION_MS.normal);
  assert.equal(el.calls.at(-1).frames[0].transform, 'translateY(110px)');
}));

test('scrollBehavior: no glide with reduced motion', async () => {
  await withMotion(true, () => assert.equal(scrollBehavior(), 'auto'));
  await withMotion(false, () => assert.equal(scrollBehavior(), 'smooth'));
});
