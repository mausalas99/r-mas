import test from 'node:test';
import assert from 'node:assert/strict';
import { sqliteD1, seedUser } from '../../../../cloud/sync-worker/src/test-sqlite-d1.mjs';
import { handleApiRoute } from '../../../../cloud/sync-worker/src/routes.js';
import { generateDek } from '../cloud-sync/crypto.mjs';

const { loadDocs, docs, doc, putDoc, removeDoc } = await import('./store.mjs');
const { archivo, archivePatients, archiveDone, onceEach } = await import('./archivo.mjs');
const { syncArchivo, seal, unseal, readExpediente, archivoNube } = await import('./nube-archivo.mjs');
const { backupPage } = await import('./respaldo.mjs');

const db = new Map();
globalThis.window = {
  electronAPI: {
    dbWardDocsList: async (kind) => ({ ok: true, rows: [...db.entries()].filter(([k]) => k.startsWith(kind + '|')).map(([k, v]) => ({ id: k.split('|')[1], updatedAt: 1, body: v })) }),
    dbWardDocsGet: async ({ kind, id }) => ({ ok: true, body: db.get(kind + '|' + id) || null }),
    dbWardDocsPut: async ({ kind, id, body }) => { db.set(kind + '|' + id, JSON.parse(JSON.stringify(body))); return { ok: true }; },
    dbWardDocsRemove: async ({ kind, id }) => { db.delete(kind + '|' + id); return { ok: true }; },
  },
};

/** The next computer: nothing of the one before stays. */
async function newComputer() {
  for (const kind of ['archivo', 'archivo-llave', 'archivo-baja', 'archivo-nube']) {
    await loadDocs(kind);
    for (const { id } of docs(kind)) await removeDoc(kind, id);
  }
  db.clear();
}

/** The real server code over a real database, two wards. */
async function service() {
  const env = { DB: sqliteD1(), WORKER_DATA_KEY: 'a'.repeat(64) };
  await seedUser(env.DB, { env, id: 'ana', token: 'ana', roomId: 'sala1' });
  await seedUser(env.DB, { env, id: 'beto', token: 'beto', roomId: 'sala1' });
  await seedUser(env.DB, { env, id: 'caro', token: 'caro', roomId: 'sala2' });
  const roomKeys = { sala1: await generateDek(), sala2: await generateDek() };
  const calls = [];
  const as = (token, roomId, { rooms = [], live = [] } = {}) => {
    const req = async (method, path, body) => {
      calls.push(method + ' ' + path);
      const res = await handleApiRoute(new Request('https://x.test/api/sync/v1' + path, { method, headers: { Authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) }), env);
      const json = await res.json();
      if (!res.ok) throw Object.assign(new Error(json.message), { status: res.status });
      return json;
    };
    const stay = (id) => '/archive/stay/' + encodeURIComponent(id);
    return {
      signedIn: () => true, roomId: () => roomId, rooms: () => rooms, livePatients: () => live,
      roomKey: (id) => (id === roomId || rooms.includes(id) ? roomKeys[id] : null),
      api: {
        archiveList: (n) => req('GET', '/archive?since=' + n), archiveChart: (id) => req('GET', stay(id)), archivePut: (id, b) => req('PUT', stay(id), b),
        archiveRemove: (id) => req('DELETE', stay(id)), archiveKeys: () => req('GET', '/archive/keys'), archivePutKey: (b) => req('PUT', '/archive/keys', b),
      },
    };
  };
  return { env, as, calls, roomKeys };
}

const facts = { KEYS: [], latest: () => null, today: () => '2026-12-28', stay: () => null, diagnoses: () => ['NEUMONIA'], cultures: () => [], antibiotics: () => [] };
const deps = {
  facts, receta: () => null, care: () => ({ area: 'Sala 1', team: '', by: '' }),
  getPatient: (id) => ({ id, nombre: 'DEMO ' + id.toUpperCase(), registro: '900-' + id }),
  state: (id) => ({ notes: { [id]: { estado: 'NOTA ' + id } }, todos: [], procedures: [] }),
};
async function discharge(id) {
  const [rec] = await archivePatients([id], 'Alta', deps);
  archiveDone([id]);
  return rec;
}
const names = () => archivo().map((r) => r.nombre).sort();

test('a colleague of the same ward sees the stay and opens its chart; the server never can', async () => {
  await newComputer();
  const { env, as } = await service();
  const id = await discharge('uno');
  assert.equal(await syncArchivo(as('ana', 'sala1')), true);
  assert.equal(doc('archivo', id).nube, true);
  const stored = JSON.stringify(env.DB.sqlite.prepare('SELECT * FROM ward_archive').all()) + JSON.stringify(env.DB.sqlite.prepare('SELECT * FROM ward_archive_keys').all());
  assert.ok(stored.length > 200 && !/DEMO|900-|NOTA|NEUMONIA/.test(stored), 'nothing readable on the server');

  await newComputer();
  const beto = as('beto', 'sala1');
  await syncArchivo(beto);
  assert.deepEqual(names(), ['DEMO UNO']);
  assert.equal(db.has('expediente|' + id), false, 'the chart is not downloaded by itself');
  assert.equal((await readExpediente(id, beto)).notes.estado, 'NOTA uno');
});

test('the patient still in the colleague\'s list does not erase the shared stay', async () => {
  await newComputer();
  const { env, as } = await service();
  await discharge('uno');
  await syncArchivo(as('ana', 'sala1'));
  await newComputer();
  const beto = as('beto', 'sala1', { live: ['uno'] });
  await syncArchivo(beto);
  await syncArchivo(beto);
  assert.deepEqual(names(), ['DEMO UNO']);
  assert.equal(env.DB.sqlite.prepare('SELECT deleted FROM ward_archive').get().deleted, 0);
});

test('an undone delete leaves every computer', async () => {
  await newComputer();
  const { as } = await service();
  await discharge('uno');
  await syncArchivo(as('ana', 'sala1'));
  const anaPc = new Map(db);
  await newComputer();
  await syncArchivo(as('beto', 'sala1'));
  const betoPc = new Map(db);

  const boot = async (disk) => { await newComputer(); for (const [k, v] of disk) { const [kind, id] = k.split('|'); await putDoc(kind, id, v); } };
  await boot(anaPc);
  await syncArchivo(as('ana', 'sala1', { live: ['uno'] }));
  assert.deepEqual(names(), []);
  assert.equal(docs('archivo-baja').length, 0);
  await boot(betoPc);
  await syncArchivo(as('beto', 'sala1'));
  assert.deepEqual(names(), []);
});

test('another ward sees its own stays and says some are waiting', async () => {
  await newComputer();
  const { as } = await service();
  await discharge('uno');
  await syncArchivo(as('ana', 'sala1'));
  const anaPc = new Map(db);

  await newComputer();
  const caro = as('caro', 'sala2');
  await discharge('dos');
  await syncArchivo(caro);
  assert.deepEqual(names(), ['DEMO DOS']);
  assert.equal(archivoNube().locked, true);
});

test('both wards read everything once someone of ward 1 opens ward 2', async () => {
  await newComputer();
  const { env, as } = await service();
  env.DB.sqlite.exec("INSERT INTO room_members SELECT 'sala2', 'ana', role, joined_at FROM room_members WHERE user_id = 'caro'");
  await discharge('uno');
  await syncArchivo(as('ana', 'sala1'));
  const anaPc = new Map(db);
  await newComputer();
  await discharge('dos');
  await syncArchivo(as('caro', 'sala2'));
  const caroPc = new Map(db);

  const boot = async (disk) => { await newComputer(); for (const [k, v] of disk) { const [kind, id] = k.split('|'); await putDoc(kind, id, v); } };
  await boot(anaPc);
  await syncArchivo(as('ana', 'sala2', { rooms: ['sala1'] }));
  assert.deepEqual(names(), ['DEMO DOS', 'DEMO UNO'], 'Ana holds both keys');
  await boot(caroPc);
  await syncArchivo(as('caro', 'sala2'));
  await syncArchivo(as('caro', 'sala2'));
  assert.deepEqual(names(), ['DEMO DOS', 'DEMO UNO']);
  assert.equal(archivoNube().locked, false);
});

test('without the ward key nothing leaves this computer', async () => {
  await newComputer();
  const { as, calls } = await service();
  await discharge('uno');
  assert.equal(await syncArchivo({ ...as('ana', 'sala1'), roomKey: () => null }), false);
  assert.deepEqual(calls, []);
  assert.deepEqual(names(), ['DEMO UNO']);
});

test('sealed text opens only with its key and its own label', async () => {
  const key = await generateDek();
  const sealed = await seal(key, { a: 'ñ' }, 'x|resumen');
  assert.deepEqual(await unseal(key, sealed, 'x|resumen'), { a: 'ñ' });
  await assert.rejects(unseal(key, sealed, 'y|resumen'));
  await assert.rejects(unseal(await generateDek(), sealed, 'x|resumen'));
});

test('two people deleted the same patient: one stay counts; a later stay counts too', () => {
  const day = 864e5;
  const rows = [{ id: '2', patientId: 'p', at: 1.5 * day }, { id: '1', patientId: 'p', at: day }, { id: '3', patientId: 'p', at: 40 * day }, { id: '4', patientId: 'q', at: day }];
  assert.deepEqual(onceEach(rows).map((r) => r.id).sort(), ['1', '3', '4']);
});

test('the backup page shows no patient data without the password', async () => {
  const page = await backupPage([{ resumen: { nombre: 'DEMO UNO', registro: '900-1', area: 'Sala 1', salida: 'Alta', at: 1 }, expediente: { notes: 'NOTA' } }], 'clave-de-prueba', {});
  assert.ok(/^<!doctype html>/.test(page) && !/DEMO UNO|900-1|NOTA/.test(page));
});
