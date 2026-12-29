import test from 'node:test';
import assert from 'node:assert/strict';

const { removeDoc } = await import('./store.mjs');
const { archivePatients, buildResumen, medsText, previosDe, reconcileArchivo, archiveDone, loadArchivo, archivo, WRONG } = await import('./archivo.mjs');
const { askArchiveThenDelete } = await import('./archivo-salida.mjs');

// In-memory ward_docs (set after the imports: the app modules act differently when `window` exists), as electronAPI gives it. `failPut` makes a write fail.
const db = new Map();
let failPut = () => false;
globalThis.window = {
  electronAPI: {
    dbWardDocsList: async (kind) => ({ ok: true, rows: [...db.entries()].filter(([k]) => k.startsWith(kind + '|')).map(([k, v]) => ({ id: k.split('|')[1], updatedAt: 1, body: v })) }),
    dbWardDocsGet: async ({ kind, id }) => ({ ok: true, body: db.get(kind + '|' + id) || null }),
    dbWardDocsPut: async ({ kind, id, body }) => { if (failPut(kind, id)) return { ok: false, error: 'disco lleno' }; db.set(kind + '|' + id, JSON.parse(JSON.stringify(body))); return { ok: true }; },
    dbWardDocsRemove: async ({ kind, id }) => { db.delete(kind + '|' + id); return { ok: true }; },
  },
};


const facts = {
  KEYS: [['K', 'Potasio'], ['Cr', 'Creatinina']],
  latest: (id, k) => (k === 'K' ? { value: 4.1, day: '2026-12-27' } : null),
  today: () => '2026-12-28',
  stay: () => ({ from: '2026-12-20', days: 9, exact: true }),
  diagnoses: () => ['NEUMONIA'],
  cultures: () => [{ type: 'Urocultivo', day: '2026-12-22', state: 'final', organism: 'E. coli', resistance: 'BLEE', extra: 'x' }],
  antibiotics: () => [{ name: 'Ertapenem', label: 'Ertapenem 1 g', day: 5, from: '2026-12-24' }],
};
const PATIENTS = { a: { id: 'a', nombre: 'DEMO UNO', registro: ' 123-4 ', sexo: 'F', edad: '54 años', sala: 'Sala 1' }, b: { id: 'b', nombre: 'DEMO DOS', registro: '999', sala: 'Sala 2' }, 'demo-1': { id: 'demo-1', nombre: 'DEMO TRES' } };
const deps = {
  facts,
  getPatient: (id) => PATIENTS[id] || null,
  receta: () => ({ items: [{ nombreRaw: 'Ertapenem', dosisRaw: '1 g', viaRaw: 'IV', frecuenciaRaw: 'c/24h' }, { nombreRaw: 'Stop', suspendido: true }] }),
  care: () => ({ area: 'Sala 1', team: 'Equipo A', by: 'R2 Dra. Demo' }),
  state: (id) => ({ notes: { [id]: { estado: 'texto' } }, labHistory: { [id]: [{ fecha: '27/12/2026', sourceText: 'K 4.1' }] }, todos: [{ text: 'pendiente' }], procedures: [] }),
};
// The store keeps a memory copy: empty it through the store too.
const reset = async () => { await loadArchivo(); for (const r of archivo()) await removeDoc('archivo', r.id); db.clear(); failPut = () => false; };

test('summary has the fields and no extra culture data', () => {
  const r = buildResumen(PATIENTS.a, { facts, receta: deps.receta(), salida: 'Alta', at: 1000, care: deps.care() });
  assert.equal(r.id, 'a:1000');
  assert.equal(r.registro, '123-4');
  assert.equal(r.edad, 54);
  assert.deepEqual(r.lastLabs, { K: { value: 4.1, day: '2026-12-27' } });
  assert.equal(r.meds, 'Ertapenem 1 g IV c/24h');
  assert.equal(r.cultures[0].extra, undefined);
  assert.equal(r.stay.exact, true);
  assert.equal(medsText(null), '');
});

test('saves summary and chart, never loads the chart into memory', async () => {
  await reset();
  const ids = await archivePatients(['a'], 'Alta', deps);
  assert.equal(ids.length, 1);
  assert.equal(db.size, 2);
  const [k] = [...db.keys()].filter((x) => x.startsWith('expediente|'));
  assert.deepEqual(db.get(k).notes, { estado: 'texto' });
  await loadArchivo();
  assert.equal(archivo().length, 1);
  assert.equal(archivo()[0].expediente, undefined);
  archiveDone(['a']);
});

test('wrong record saves nothing; demo patients are never archived', async () => {
  await reset();
  assert.deepEqual(await archivePatients(['a'], WRONG, deps), []);
  assert.deepEqual(await archivePatients(['demo-1'], 'Alta', deps), []);
  assert.equal(db.size, 0);
});

test('save fails: it throws and nothing stays', async () => {
  await reset();
  failPut = (kind) => kind === 'archivo';
  await assert.rejects(archivePatients(['a'], 'Alta', deps), /disco lleno/);
  assert.equal(db.size, 0);
  await reset();
  failPut = (kind) => kind === 'expediente';
  await assert.rejects(archivePatients(['a'], 'Alta', deps));
  assert.equal(db.size, 0, 'summary removed when the chart failed');
});

test('bulk: second patient fails, the first one is removed again', async () => {
  await reset();
  failPut = (kind, id) => id.startsWith('b:');
  await assert.rejects(archivePatients(['a', 'b'], 'Traslado', deps));
  assert.equal(db.size, 0);
});

test('save fails: the patient is NOT deleted', async () => {
  await reset();
  failPut = () => true;
  const toasts = [];
  let deleted = false;
  const res = await askArchiveThenDelete({ ids: ['a'], title: 't', many: false, ask: async () => 'Alta', deps: { ...deps, toast: (m, t) => toasts.push(t) }, commit: async () => { deleted = true; return { ok: 1 }; } });
  assert.equal(res, null);
  assert.deepEqual(toasts, ['error']);
  assert.equal(deleted, false);
});

test('saved: delete runs after the record is in; cancel and wrong record behave', async () => {
  await reset();
  let sawRecord = false;
  const res = await askArchiveThenDelete({ ids: ['a'], title: 't', many: false, ask: async () => 'Alta', deps, commit: async () => { sawRecord = db.size === 2; return { ok: 1 }; } });
  assert.deepEqual(res, { ok: 1 });
  assert.equal(sawRecord, true, 'record saved before the delete');
  await reset();
  let n = 0;
  await askArchiveThenDelete({ ids: ['a'], title: 't', many: false, ask: async () => null, deps, commit: async () => { n++; } });
  assert.equal(n, 0, 'cancel deletes nothing');
  const wrong = await askArchiveThenDelete({ ids: ['a'], title: 't', many: false, ask: async () => WRONG, deps, commit: async () => { n++; return { ok: 1 }; } });
  assert.deepEqual(wrong, { ok: 1 });
  assert.equal(db.size, 0, 'wrong record keeps nothing');
});

test('undo: a patient that came back loses its record, but not while it is being deleted', async () => {
  await reset();
  await archivePatients(['a'], 'Alta', deps);
  assert.equal(await reconcileArchivo(['a']), 0, 'in flight: untouched');
  archiveDone(['a']);
  assert.equal(await reconcileArchivo(['b']), 0, 'other patient: untouched');
  assert.equal(await reconcileArchivo(['a']), 1);
  assert.equal(db.size, 0, 'summary and chart gone');
});

test('previous stay: trims, ignores case, empty never matches, not the same patient', () => {
  const rows = [{ id: '1', patientId: 'x', registro: 'AB-1', at: 1 }, { id: '2', patientId: 'y', registro: ' ab-1 ', at: 2 }, { id: '3', patientId: 'z', registro: '', at: 3 }];
  assert.deepEqual(previosDe(rows, ' Ab-1', 'n').map((r) => r.id), ['2', '1']);
  assert.deepEqual(previosDe(rows, '', 'n'), []);
  assert.deepEqual(previosDe(rows, '   ', 'n'), []);
  assert.deepEqual(previosDe(rows, 'AB-1', 'x').map((r) => r.id), ['2']);
});
