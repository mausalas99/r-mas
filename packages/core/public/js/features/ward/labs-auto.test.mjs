import { beforeEach, it } from 'node:test';
import assert from 'node:assert/strict';
import { LAST_KEY, deps, tick } from './labs-auto.mjs';

const MIN = 60 * 1000;
let t = Date.UTC(2026, 11, 28, 12);
let pulls = 0;
let open = null;
const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
globalThis.document = { querySelector: () => open };

beforeEach(() => { t += 24 * 60 * MIN; pulls = 0; open = null; mem.clear(); deps.pull = async () => { pulls += 1; return true; }; });

it('pulls at the first look, then once an hour, also after a restart', async () => {
  assert.equal(await tick(t), true);
  assert.equal(await tick(t + 59 * MIN), false);
  assert.equal(mem.get(LAST_KEY), String(t));
  assert.equal(await tick(t + 60 * MIN), true);
  assert.equal(pulls, 2);
});

it('no hospital network: tries again in 15 minutes, not each minute', async () => {
  deps.pull = async () => { pulls += 1; return false; };
  await tick(t);
  await tick(t + 14 * MIN);
  assert.equal(pulls, 1);
  await tick(t + 15 * MIN);
  assert.equal(pulls, 2);
});

it('waits while a window is open, and never runs twice at once', async () => {
  open = {};
  assert.equal(await tick(t), false);
  open = null;
  let end;
  deps.pull = () => { pulls += 1; return new Promise((r) => { end = r; }); };
  const first = tick(t + MIN);
  assert.equal(await tick(t + 120 * MIN), false);
  end(true);
  await first;
  assert.equal(pulls, 1);
});
