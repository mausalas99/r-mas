import test from 'node:test';
import assert from 'node:assert/strict';
import { setPatients, setLabHistory } from '../../app-state.mjs';
import { startAvisame, check, paint, deps, resetWatch } from './avisame-watch.mjs';
import { putDoc } from './store.mjs';
import { makeRule } from './avisame-model.mjs';
import './facts.mjs'; // loaded before the fake window exists

// ---- a tiny fake page ----
const classes = () => { const s = new Set(); return { contains: (c) => s.has(c), toggle: (c, on) => { if (on) s.add(c); else s.delete(c); }, has: (c) => s.has(c) }; };
const card = (id) => ({ dataset: { patientId: id }, classList: classes() });
let cards, btn, observed;
const page = () => {
  cards = [card('p1'), card('p2')];
  btn = { dataset: {}, textContent: 'Avísame si…' };
  observed = [];
};
page();
globalThis.document = {
  querySelector: (s) => (s.includes('avisame') ? btn : s === '#patient-list' || s === '#patient-dashboard-mount' ? { sel: s } : null),
  querySelectorAll: () => cards,
  addEventListener() {}, removeEventListener() {},
};
globalThis.MutationObserver = class { constructor() {} observe(el, o) { observed.push(el.sel + ':' + Object.keys(o).join(',')); } disconnect() {} };
globalThis.requestAnimationFrame = (fn) => { fn(); return 1; };

// ---- fake database ----
const db = new Map();
let failPut = false;
globalThis.window = { electronAPI: {
  dbWardDocsList: async () => ({ ok: true, rows: [...db].map(([id, body]) => ({ id, updatedAt: 1, body })) }),
  dbWardDocsPut: async (r) => { if (failPut) return { ok: false, error: 'disk' }; db.set(r.id, r.body); return { ok: true }; },
  dbWardDocsRemove: async (r) => { db.delete(r.id); return { ok: true }; },
} };

deps.activeId = () => 'p1';
const toasts = [];
deps.toast = async (rule, fired) => { toasts.push([rule.k, fired.value]); };

const lab = (id, K) => ({ id, fecha: '28/12/2026', hora: id === 's1' ? '07:00' : '12:00', parsedBySection: { ESC: { K } }, resLabs: ['ESC\tK ' + K] });

test('fires once for a result that came after the rule; marks door and card; survives a redraw', async () => {
  setPatients([{ id: 'p1', nombre: 'DEMO UNO', cuarto: '312' }, { id: 'p2', nombre: 'DEMO DOS', cuarto: '313' }]);
  setLabHistory({ p1: [lab('s1', 6.2)] }); // already past the limit when the rule is made
  await putDoc('aviso', 'r1', makeRule({ patientId: 'p1', k: 'K', op: 'sube', v: 5.5 }, [lab('s1', 6.2)], [], 1));
  await check();
  assert.equal(toasts.length, 0, 'old result does not fire');
  assert.equal(btn.textContent, 'Avisos 1');
  assert.equal(btn.dataset.aviso, 'on');

  setLabHistory({ p1: [lab('s1', 6.2), lab('s2', 5.9)] });
  await check();
  await check();
  assert.deepEqual(toasts, [['K', 5.9]]);
  assert.deepEqual(db.get('r1').fired.value, 5.9);
  assert.equal(btn.textContent, 'Aviso cumplido');
  assert.equal(btn.dataset.aviso, 'fired');
  assert.equal(cards[0].classList.has('wp-alerted'), true);
  assert.equal(cards[1].classList.has('wp-alerted'), false);

  // the app redraws the header and the card
  btn = { dataset: {}, textContent: 'Avísame si…' };
  cards = [card('p1'), card('p2')];
  paint();
  assert.equal(btn.textContent, 'Aviso cumplido');
  assert.equal(cards[0].classList.has('wp-alerted'), true);
});

test('a failed save does not lose the alert; it is saved on the next check', async () => {
  resetWatch(); toasts.length = 0;
  setLabHistory({ p1: [lab('s1', 1)] });
  await putDoc('aviso', 'r2', makeRule({ patientId: 'p1', ev: 'Labs nuevos' }, [lab('s1', 1)], [], 1));
  setLabHistory({ p1: [lab('s1', 1), lab('s3', 1)] });
  failPut = true;
  await check();
  assert.equal(toasts.length, 1, 'the alert is shown');
  assert.equal(db.get('r2').fired, null, 'not saved yet');
  assert.equal(btn.textContent, 'Aviso cumplido', 'and marked');
  await check();
  assert.equal(toasts.length, 1, 'no second toast');
  failPut = false;
  await check();
  assert.equal(db.get('r2').fired.value, null);
  assert.ok(db.get('r2').fired.at > 0);
  assert.equal(toasts.length, 1);
});

test('a rule of a patient who is gone is deleted', async () => {
  await putDoc('aviso', 'r3', makeRule({ patientId: 'gone', ev: 'Labs nuevos' }, [], [], 1));
  await check();
  assert.equal(db.has('r3'), false);
  assert.equal(db.has('r2'), true);
});

test('startAvisame watches only the list and the header, and returns a stop function', () => {
  page();
  const stop = startAvisame(() => 'p1');
  assert.equal(startAvisame(() => 'p1'), stop);
  assert.deepEqual(observed.sort(), ['#patient-dashboard-mount:childList,subtree,characterData', '#patient-list:childList,subtree,attributes,attributeFilter']);
  stop();
});
