import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChecks, newestCopyAt, summarize, summaryText, signFor } from './checks.mjs';

const NOW = Date.parse('2026-12-07T09:30:00Z');
const DAY = 24 * 3600000;
const doc = (generator, extra = {}) => ({ generator, problems: [], error: null, ...extra });
const healthy = () => ({
  now: NOW,
  patientCount: 4,
  lastBackupAt: NOW - DAY,
  auto: { frequency: 'daily', retention: 7 },
  dbMode: true,
  nube: { active: true, hasToken: true, status: 'idle', pending: 0, lastPushAt: new Date(NOW - 60000).toISOString() },
  system: {
    documents: [doc('nota'), doc('indicaciones'), doc('listado')],
    db: { state: 'unlocked', damaged: false },
    version: '8.6.2', signature: 'ok', updateError: null, updateReady: null,
  },
});
const run = (patch) => {
  const input = healthy();
  patch?.(input);
  return buildChecks(input);
};
const byId = (rows, id) => rows.find((r) => r.id === id);

test('all green', () => {
  const rows = run();
  assert.deepEqual(rows.map((r) => r.id), ['backup', 'auto', 'documents', 'templates', 'sync', 'database', 'version']);
  assert.deepEqual(summarize(rows), { level: 'ok', bad: 0, warn: 0 });
});

test('backup age: warn after 7 days, bad after 14, never with patients is bad', () => {
  assert.equal(byId(run((i) => { i.lastBackupAt = NOW - 9 * DAY; }), 'backup').state, 'warn');
  assert.equal(byId(run((i) => { i.lastBackupAt = NOW - 23 * DAY; }), 'backup').state, 'bad');
  assert.equal(byId(run((i) => { i.lastBackupAt = 0; }), 'backup').state, 'bad');
  assert.equal(byId(run((i) => { i.lastBackupAt = 0; i.patientCount = 0; }), 'backup').state, 'warn');
});

test('auto-backup off is a warning with a button that turns it on', () => {
  const r = byId(run((i) => { i.auto.frequency = 'off'; }), 'auto');
  assert.equal(r.state, 'warn');
  assert.equal(r.action.id, 'enable-auto');
});

test('templates and documents show the Spanish reason', () => {
  const rows = run((i) => {
    i.system.documents[0] = doc('nota', { problems: ['Falta la etiqueta {{fecha}}.'], error: 'x' });
  });
  assert.equal(byId(rows, 'templates').state, 'bad');
  assert.match(byId(rows, 'templates').line, /Falta la etiqueta/);
  assert.match(byId(rows, 'documents').line, /nota/);
});

test('sync: off is fine, closed session and a stuck queue are bad', () => {
  assert.equal(byId(run((i) => { i.nube = { active: false }; }), 'sync').state, 'ok');
  assert.equal(byId(run((i) => { i.nube.hasToken = false; }), 'sync').state, 'bad');
  const stuck = byId(run((i) => {
    Object.assign(i.nube, { pending: 31, status: 'pending', lastPushAt: new Date(NOW - 3 * DAY).toISOString() });
  }), 'sync');
  assert.equal(stuck.state, 'bad');
  assert.match(stuck.line, /31 cambios/);
  assert.equal(byId(run((i) => { Object.assign(i.nube, { pending: 2, status: 'pending' }); }), 'sync').state, 'warn');
});

test('database damage and update error', () => {
  assert.equal(byId(run((i) => { i.system.db.damaged = true; }), 'database').state, 'bad');
  assert.equal(byId(run((i) => { i.system.updateError = 'net'; }), 'version').state, 'warn');
  assert.match(byId(run((i) => { i.system.signature = 'rejected'; }), 'version').line, /firma/);
});

test('without desktop self-check, no row claims a result it does not have', () => {
  const rows = run((i) => { i.system = null; i.dbMode = false; });
  assert.deepEqual(rows.map((r) => r.id), ['backup', 'auto', 'sync', 'self']);
  assert.equal(byId(rows, 'self').state, 'warn');
});

test('summary and copy text', () => {
  const rows = run((i) => { i.auto.frequency = 'off'; i.system.db.damaged = true; });
  assert.deepEqual(summarize(rows), { level: 'bad', bad: 1, warn: 1 });
  assert.match(summaryText(rows, '8.6.2'), /R\+ 8\.6\.2[\s\S]*Base de datos/);
});

test('a warning shows a dot on the gear, a failure shows the pill', () => {
  assert.deepEqual(signFor({ bad: 0, warn: 0 }), { dot: false, pill: '' });
  assert.deepEqual(signFor({ bad: 0, warn: 2 }), { dot: true, pill: '' });
  assert.deepEqual(signFor({ bad: 1, warn: 2 }), { dot: false, pill: 'R+: 1 cosa que arreglar' });
  assert.equal(signFor({ bad: 3, warn: 0 }).pill, 'R+: 3 cosas que arreglar');
});

test('a full manual backup («Todo») leaves a date', async () => {
  const store = new Map();
  const classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  const saved = [];
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  globalThis.window ||= globalThis;
  globalThis.document = {
    documentElement: { classList, dataset: {} },
    body: { classList, dataset: {}, appendChild() {}, removeChild() {} },
    createElement: () => ({ click() { saved.push(this.download); } }),
    getElementById: () => null,
    querySelector: () => null,
    addEventListener() {},
  };
  const { createObjectURL, revokeObjectURL } = URL;
  URL.createObjectURL = () => 'blob:test';
  URL.revokeObjectURL = () => {};
  try {
    const { exportDataBackup } = await import('../platform/import-backup/export-backup.mjs');
    const before = Date.now();
    await exportDataBackup();
    assert.equal(saved.length, 1, 'one backup file is saved');
    assert.ok(Number(store.get('rpc-last-backup-at')) >= before, 'the backup date is written');
  } finally {
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    delete globalThis.localStorage;
    delete globalThis.document;
  }
});

test('the last send time survives a restart', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => void store.set(k, String(v)),
    removeItem: (k) => void store.delete(k),
  };
  const first = await import('../cloud-sync/cloud-sync-diagnostics.mjs?a');
  first.noteCloudSyncPush();
  const sent = first.getLastCloudPushAt();
  const second = await import('../cloud-sync/cloud-sync-diagnostics.mjs?b');
  assert.equal(second.getLastCloudPushAt(), sent);
  delete globalThis.localStorage;
});

test('last backup comes from the newest copy file that is not empty', () => {
  const copy = (createdAt, size) => ({ name: createdAt, createdAt, schemaVersion: 31, size });
  assert.equal(newestCopyAt([]), 0);
  assert.equal(newestCopyAt([copy('2026-12-06T08:00:00.000Z', 0)]), 0);
  assert.equal(
    newestCopyAt([copy('2026-12-06T08:00:00.000Z', 0), copy('2026-12-05T08:00:00.000Z', 4096)]),
    Date.parse('2026-12-05T08:00:00.000Z')
  );
});
