import test from 'node:test';
import assert from 'node:assert/strict';

// «Borrado completo» promises "R+ se reiniciará vacío". Patients, notes and
// labs live in userData/rplus-clinical.db, so clearing rpc-* localStorage keys
// is not enough: the full wipe must hand the typed word to main, which erases
// the DB (db:wipe-local-and-relaunch; the erase itself is tested in
// lib/db/db-path-wipe.test.mjs, end to end in e2e:backup-restore).
// UI review 2026-12-07, A-02: the old «Solo caché y temporales» option deleted
// the pre-import backup and the auto-backup list. It is gone: only the full
// wipe, behind the typed BORRAR, deletes anything.

const classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
const el = (extra = {}) => ({
  hidden: false, style: {}, value: '', textContent: '', classList, dataset: {},
  setAttribute() {}, getAttribute() { return null; }, focus() {}, addEventListener() {},
  ...extra,
});

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
let clickPanel = null;
const nodes = {
  'rpc-wipe-modal': el(),
  'rpc-wipe-full-input': el(),
  'rpc-wipe-full-error': el(),
};
globalThis.document = {
  documentElement: el(),
  body: el({ appendChild() {}, removeChild() {} }),
  getElementById: (id) => nodes[id] ?? null,
  querySelector: (sel) => (sel === '#rpc-wipe-modal .rpc-wipe-panel'
    ? el({ addEventListener: (type, fn) => { if (type === 'click') clickPanel = fn; } })
    : null),
  querySelectorAll: () => [],
  createElement: () => el(),
  addEventListener() {},
};
globalThis.window ||= globalThis;
const erased = [];
window.electronAPI = { wipeLocalDataAndRelaunch: async (typed) => { erased.push(typed); return { ok: true }; } };

const { openWipeDataModal } = await import('./offline.mjs');
openWipeDataModal();
const click = (action) => clickPanel({
  target: { closest: () => ({ getAttribute: () => action }) },
});
const KEYS = ['rpc-preimport-backup', 'rpc-auto-backup-list', 'rpc-theme-x', 'theme'];
const kept = () => KEYS.filter((k) => store.has(k));
const seed = () => {
  store.clear();
  for (const k of KEYS) store.set(k, '1');
  erased.length = 0;
};

test('a wrong word erases nothing and keeps every backup key', () => {
  seed();
  nodes['rpc-wipe-full-input'].value = 'borra';
  click('full-exec');
  assert.deepEqual(erased, []);
  assert.deepEqual(kept(), KEYS);
  assert.equal(nodes['rpc-wipe-full-error'].hidden, false);
});

test('no other dialog action deletes a key or erases the database', () => {
  for (const action of ['choose', 'close', 'cache']) {
    seed();
    nodes['rpc-wipe-full-input'].value = 'BORRAR';
    click(action);
    assert.deepEqual(erased, [], action);
    assert.deepEqual(kept(), KEYS, action);
  }
});

test('BORRAR asks main to erase the clinical database, with the typed word', () => {
  seed();
  nodes['rpc-wipe-full-input'].value = 'borrar ';
  click('full-exec');
  assert.deepEqual(erased, ['BORRAR']);
  assert.deepEqual(kept(), []);
});
