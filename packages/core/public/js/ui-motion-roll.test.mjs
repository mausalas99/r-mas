import test from 'node:test';
import assert from 'node:assert/strict';
import { rollText, rollPlan, MOTION_MS } from './ui-motion.mjs';

// Minimal DOM: a node holds either plain text or child nodes; textContent joins them like the browser does.
function node() {
  const n = {
    calls: [], children: [], _text: '', dataset: {}, className: '', style: { props: {}, setProperty(k, v) { this.props[k] = v; } },
    get textContent() { return n._text != null ? n._text : n.children.map((c) => c.textContent).join(''); },
    set textContent(v) { n._text = String(v); n.children = []; },
    replaceChildren(...kids) { n.children = kids; n._text = null; },
    animate(frames, opts) {
      let done;
      const finished = new Promise((r) => { done = r; });
      n.calls.push({ frames, opts, done });
      return { finished, cancel() {} };
    },
  };
  return n;
}
function withDoc(fn) {
  const prev = globalThis.document;
  globalThis.document = { createElement: node, documentElement: { classList: { contains: () => false } } };
  return Promise.resolve(fn()).finally(() => { globalThis.document = prev; });
}
function withReduced(on, fn) {
  const prev = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: on });
  return withDoc(fn).finally(() => { globalThis.matchMedia = prev; });
}

const slots = (el) => el.children.filter((c) => c.dataset.old !== undefined || c.children.length);

test('rollText: true text at once, only the changed digit rolls, old and new a line apart', async () => {
  await withReduced(false, () => {
    const el = node();
    el.textContent = '12.8';
    rollText(el, '12.4', '12.8');
    assert.equal(el.textContent, '12.8');
    const s = slots(el);
    assert.equal(s.length, 1);
    assert.equal(s[0].textContent, '8');
    assert.equal(s[0].dataset.old, '4');
    const ghost = s[0].calls[0];
    const fresh = s[0].children[0].calls[0];
    assert.equal(ghost.frames[1]['--roll-y'], '-100%');
    assert.equal(ghost.frames[0]['--roll-y'], '0%');
    assert.equal(fresh.frames[0].transform, 'translateY(100%)');
    assert.ok([ghost, fresh].every((c) => c.opts.duration === MOTION_MS.roll));
    assert.ok(MOTION_MS.roll >= 260 && MOTION_MS.roll <= 440);
  });
});

test('rollText: digits align from the right when the length changes', async () => {
  await withReduced(false, () => {
    const el = node();
    el.textContent = '10.1';
    rollText(el, '9.9', '10.1');
    assert.equal(el.textContent, '10.1');
    assert.equal(slots(el).length, 3, 'the dot stays plain');
    assert.equal(slots(el)[0].dataset.old, undefined, 'new leading digit has no old one');
  });
});

test('rollText: reduced motion changes the text and animates nothing', async () => {
  await withReduced(true, () => {
    const el = node();
    el.textContent = '12.8';
    rollText(el, '12.4', '12.8');
    assert.equal(el.textContent, '12.8');
    assert.equal(el.children.length, 0);
    assert.equal(el.calls.length, 0);
  });
});

test('rollText: same text or no old text does nothing', async () => {
  await withReduced(false, () => {
    const a = node();
    a.textContent = '5.1';
    rollText(a, '5.1', '5.1');
    rollText(a, '', '5.1');
    assert.equal(a.children.length, 0);
  });
});

const flush = () => new Promise((r) => setImmediate(r));
const finishAll = (el) => el.children.forEach((c) => { c.calls.forEach((k) => k.done()); c.children.forEach((g) => g.calls.forEach((k) => k.done())); });

test('rollText: a sweep of rolls without waiting leaves no old digit once they finish', async () => {
  await withReduced(false, async () => {
    const el = node();
    el.textContent = '1.0';
    let prev = '1.0';
    for (const v of ['1.1', '1.7', '2.3', '9.9', '10.2', '4.4', '1.0']) {
      rollText(el, prev, v);
      prev = v;
    }
    assert.equal(el.textContent, '1.0');
    assert.ok(el.children.every((c) => c.dataset.old === undefined || c.textContent === '1.0'[el.children.indexOf(c)]));
    finishAll(el);
    await flush();
    assert.equal(el.children.length, 0);
    assert.equal(el.textContent, '1.0');
  });
});

test('rollText: an old finish never undoes a newer roll', async () => {
  await withReduced(false, async () => {
    const el = node();
    el.textContent = '1.2';
    rollText(el, '1.1', '1.2');
    const first = slots(el)[0];
    el.textContent = '1.3';
    rollText(el, '1.2', '1.3');
    first.calls.concat(first.children[0].calls).forEach((k) => k.done());
    await flush();
    assert.ok(el.children.length > 0, 'newer roll still on screen');
    assert.equal(el.textContent, '1.3');
  });
});

test('rollText: a timer puts plain text back if no animation reports done', async () => {
  await withReduced(false, async () => {
    const el = node();
    el.textContent = '3.5';
    rollText(el, '3.4', '3.5', 10);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(el.children.length, 0);
    assert.equal(el.textContent, '3.5');
  });
});

const pair = (p, n) => p.map((e) => (e.o ?? '·') + '>' + (e.n ?? '·')).join(' ');

test('rollPlan: 36.8 to 34 pairs by place value, the dot and .8 only leave', () => {
  assert.equal(pair(rollPlan('36.8', '34')), '3>3 6>4 .>· 8>·');
  assert.equal(pair(rollPlan('34', '36.8')), '3>3 4>6 ·>. ·>8');
});

test('rollPlan: the dot never pairs with a digit, tens never with units', () => {
  assert.equal(pair(rollPlan('9.9', '10.1')), '·>1 9>0 .>. 9>1');
  assert.equal(pair(rollPlan('99', '100')), '·>1 9>0 9>0');
  assert.equal(pair(rollPlan('100', '99')), '1>· 0>9 0>9');
  assert.equal(pair(rollPlan('7', '12.5')), '·>1 7>2 ·>. ·>5');
  assert.equal(pair(rollPlan('0.85', '1.2')), '0>1 .>. 8>2 5>·');
});

test('rollPlan: signs pair as their own place, text that is not a number does not pair', () => {
  assert.equal(pair(rollPlan('-1.2', '3.4')), '->· 1>3 .>. 2>4');
  assert.equal(pair(rollPlan('<0.5', '0.6')), '<>· 0>0 .>. 5>6');
  assert.equal(pair(rollPlan('—', '34')), '—>· ·>3 ·>4');
  assert.equal(pair(rollPlan('34', '—')), '3>· 4>· ·>—');
});

test('rollText: an old-only place adds nothing to the text and no animation sets a layout property', async () => {
  await withReduced(false, () => {
    const el = node();
    el.textContent = '34';
    rollText(el, '36.8', '34');
    assert.equal(el.textContent, '34');
    const gone = el.children.filter((c) => c.dataset.old !== undefined && c.children.length === 0);
    assert.equal(gone.length, 2, 'the dot and the 8');
    const frames = el.children.flatMap((c) => [...c.calls, ...c.children.flatMap((g) => g.calls)]).flatMap((k) => k.frames);
    assert.ok(frames.every((f) => !('width' in f) && !('height' in f) && !('margin' in f)));
  });
});

test('rollText: the unit and chip next to the number glide back with a transform', async () => {
  await withReduced(false, () => {
    const mk = (left) => Object.assign(node(), { getBoundingClientRect() { return { left: this._left, top: 0 }; }, _left: left });
    const unit = mk(100);
    const el = node();
    el.parentNode = { children: [el, unit] };
    el.textContent = '12.4';
    const big = Object.assign(el, { getBoundingClientRect: () => ({ left: 0, top: 0 }) });
    // the layout change: the number gets wider by 30 px, so the unit is measured 30 px further right afterwards
    const orig = el.replaceChildren;
    el.replaceChildren = (...k) => { orig.apply(el, k); unit._left = 130; };
    rollText(big, '12.4', '112.8');
    assert.equal(unit.calls.length, 1);
    assert.equal(unit.calls[0].frames[0].transform, 'translate(-30px, 0px)');
    assert.equal(unit.calls[0].frames[1].transform, 'none');
  });
});

// Width change: the unit and the chip glide with the digits (start at 0, end by the roll's end), no second glide.
function withUnit(left) {
  const el = node();
  const unit = node();
  unit.getBoundingClientRect = () => ({ left: left(el), top: 0 });
  el.parentNode = { children: [el, unit] };
  el.getBoundingClientRect = () => ({ left: 0, top: 0 });
  return { el, unit };
}

test('rollText: 4 to 2 characters, the unit starts moving at 0 and arrives by the end of the roll, once', async () => {
  await withReduced(false, async () => {
    const { el, unit } = withUnit((e) => (e.textContent.length > 3 ? 100 : 60));
    el.textContent = '12.8';
    rollText(el, '12.8', '95');
    assert.equal(unit.calls.length, 1, 'the unit glides at the start');
    assert.ok(!unit.calls[0].opts.delay, 'no delay');
    assert.ok(unit.calls[0].opts.duration <= MOTION_MS.roll);
    assert.ok(el.children.filter((c) => /roll-ch--gone/.test(c.className)).length >= 2, 'lost places are slots');
    finishAll(el);
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(unit.calls.length, 1, 'no second glide after the roll');
    assert.equal(el.textContent, '95');
  });
});

test('rollText: 2 to 4 characters, the unit moves out from 0 and new digits wait until it has moved', async () => {
  await withReduced(false, async () => {
    const { el, unit } = withUnit((e) => (e.textContent.length > 3 ? 100 : 60));
    el.textContent = '95';
    rollText(el, '95', '12.8');
    assert.equal(unit.calls.length, 1);
    assert.ok(!unit.calls[0].opts.delay);
    assert.ok(unit.calls[0].opts.duration <= MOTION_MS.roll);
    const fresh = el.children.filter((c) => c.children.length && !c.dataset.old).map((c) => c.children[0].calls[0]);
    assert.ok(fresh.length >= 1);
    fresh.forEach((c) => {
      assert.equal(c.frames.length, 3);
      assert.equal(c.frames[1].opacity, 0, 'invisible while the unit still sits there');
    });
    finishAll(el);
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(unit.calls.length, 1);
  });
});

test('rollText: six changes of mixed length, 120 ms apart, end as plain text with the last value', async () => {
  await withReduced(false, async () => {
    const { el } = withUnit((e) => e.textContent.length * 10);
    let prev = '12.8';
    el.textContent = prev;
    for (const v of ['9.1', '100', '7', '45.2', '3.3', '98']) { rollText(el, prev, v); prev = v; }
    assert.equal(el.textContent, '98');
    finishAll(el);
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(el.textContent, '98');
    assert.equal(el.children.length, 0);
  });
});

test('the lost places take no width, so the unit and the chip are not left behind', async () => {
  const fs = await import('node:fs');
  const css = fs.readFileSync(new URL('../styles/motion.css', import.meta.url), 'utf8');
  assert.match(css, /\.roll-ch--gone \{ width: 0; clip-path: inset\(0 -9ch\); \}/);
});

test('rollText: each lost place keeps its own old x, so no two ghosts sit on each other', async () => {
  await withReduced(false, async () => {
    const off = (el) => el.children.filter((c) => /roll-ch--gone/.test(c.className)).map((c) => c.style.props['--roll-x']);
    const a = node();
    a.textContent = '95';
    rollText(a, '12.8', '95');
    assert.deepEqual(off(a), [0, 1], 'the point and the decimal: 0 and 1 place');
    const b = node();
    b.textContent = '12';
    rollText(b, '12.8', '12');
    assert.deepEqual(off(b), [0, 1], 'trailing lost places: 0 and 1 place to the right');
    const c = node();
    c.textContent = '9.8';
    rollText(c, '12.8', '9.8');
    assert.deepEqual(off(c), [0], 'one lost place keeps offset 0');
  });
});
