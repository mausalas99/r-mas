/**
 * A computer with no room key must not erase a patient's chart number or diagnoses in Nube,
 * and a computer that holds them puts them back. Real push, pull, seal and Worker merge code.
 * Synthetic data only.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../../../cloud/sync-worker/src/lww.js';
import { getPatients } from '../../app-state.mjs';
import { configurePatientEntries } from '../sync-apply/patient-entries.mjs';
import { generateDek } from './crypto.mjs';
import { decryptRoomStateFromPull, encryptOpsForPush } from './cloud-sync-crypto-wire.mjs';
import { mapPatientEntryToCloudBundleOps } from './mutate-bridge-ops.mjs';
import { applyCloudOps, applyCloudState, reconcileLockedFieldsFromPull } from './pull-apply.mjs';
import { buildPatientAdmitOpsForCloud, buildRestoredPatientOps } from './cloud-census-sala-push.mjs';
import { configureCloudMutateBridge } from './mutate-bridge.mjs';
import { drainClinicalSyncProjector } from '../../clinical-repo-sync-drain.mjs';
import { setCloudSyncRoomId } from './settings.mjs';
import { reconcileLockedFields, resolveSealedOp, sealedFieldsFloored } from './sealed-fields.mjs';
import { encodeClinicalChangeOps } from '../../../../lib/clinical-repo/sync/op-encoder.mjs';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, String(v)), removeItem: (k) => void m.delete(k) };
};
globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();

const T = (m) => `2026-12-16T10:${String(m).padStart(2, '0')}:00.000Z`;
const REG = '7000413-3';
const DX = ['NEUMONIA DEMO'];

let dek;
let room;
/** @type {Record<string, object[]>} */
let devices;

/** Run `fn` as device `name`: its own local patients, same app code. */
async function as(name, fn) {
  const list = getPatients();
  list.length = 0;
  list.push(...(devices[name] || []));
  const out = await fn();
  devices[name] = list.slice();
  return out;
}
const local = (name, id = 'p3') => devices[name].find((p) => p.id === id);
const pull = (name, key) => as(name, async () => applyCloudState(await decryptRoomStateFromPull(key, structuredClone(room))));
async function push(name, key, id = 'p3') {
  const ops = mapPatientEntryToCloudBundleOps({ patient: local(name, id) }, { actorId: name, updatedAt: T(50) });
  room = applyOps(room, await encryptOpsForPush(key, ops)).state;
  return ops.find((o) => /fields$/.test(o.path));
}
const roomFields = async (id = 'p3') =>
  (await decryptRoomStateFromPull(dek, structuredClone(room))).entries.find((e) => e.id === id).fields;
const emptyRoom = () => ({ revision: 0, entries: [], entityVersions: {}, todos: {}, agenda: [], clinicalOps: null, labSidecars: {}, tombstones: {} });

describe('sealed census fields', () => {
  let before;
  beforeEach(async () => {
    before = getPatients().slice();
    configurePatientEntries({ runtime: { findPatientByRegistro: () => null, ensureUniquePatientName: (n) => n, applyImportEntry: () => null } });
    setCloudSyncRoomId('room-a');
    dek = await generateDek();
    room = emptyRoom();
    devices = {
      'm-owner': [{
        id: 'p3', nombre: 'DEMO TRES', cama: '1', registro: REG, diagnosticosList: DX.slice(), diagnosticosText: '1. NEUMONIA DEMO',
        fieldClocks: { diagnosticosList: T(0) }, lanUpdatedAt: T(0),
      }],
    };
    await push('m-owner', dek);
  });
  afterEach(() => {
    getPatients().length = 0;
    getPatients().push(...before);
    configurePatientEntries({ runtime: undefined });
    setCloudSyncRoomId('');
  });

  /** The room after an 8.6.4 computer with no key sent its blank copy back (same clock, wins the tie). */
  async function damageRoom(id = 'p3') {
    const value = { ...(await roomFields(id)), registro: '', diagnosticosList: [''], diagnosticosText: '' };
    delete value.registroFp;
    room = applyOps(room, await encryptOpsForPush(dek, [{ path: `entries/${id}/fields`, value, updatedAt: value.lanUpdatedAt, actorId: 'z-old' }])).state;
    assert.equal((await roomFields(id)).registro, '');
  }

  for (const g of ['0-keyless', 'z-keyless']) {
    it(`keyless ${g} sends the patient back: number, diagnoses and fingerprint stay`, async () => {
      const fp = room.entries[0].fields.registroFp;
      await pull(g, null);
      assert.equal(local(g).registro, '');
      const op = await push(g, null);
      assert.equal('sealedFields' in op.value, false);
      const f = await roomFields();
      assert.equal(f.registro, REG);
      assert.deepEqual(f.diagnosticosList, DX);
      assert.equal(f.registroFp, fp);
    });
  }

  it('keyless edit of the bed lands and keeps the sealed values', async () => {
    await pull('z-keyless', null);
    Object.assign(local('z-keyless'), { cama: '9', lanUpdatedAt: T(5) });
    await push('z-keyless', null);
    const f = await roomFields();
    assert.equal(f.cama, '9');
    assert.equal(f.registro, REG);
    assert.deepEqual(f.diagnosticosList, DX);
  });

  it('keyless computer that gets the key: values appear, the set-aside copy goes', async () => {
    await pull('z-keyless', null);
    assert.ok(local('z-keyless').sealedFields);
    await pull('z-keyless', dek);
    assert.equal(local('z-keyless').registro, REG);
    assert.deepEqual(local('z-keyless').diagnosticosList.filter(Boolean), DX);
    assert.equal(local('z-keyless').sealedFields, undefined);
    await push('z-keyless', dek);
    assert.deepEqual((await roomFields()).diagnosticosList.filter(Boolean), DX);
  });

  it('the second sending path (local change log) keeps the sealed values too', async () => {
    await pull('z-keyless', null);
    const ops = encodeClinicalChangeOps({
      commandType: 'patient.upsert', patientId: 'p3', patients: [local('z-keyless')], actorId: 'z-keyless', fallbackUpdatedAt: T(50),
    }).map(resolveSealedOp);
    assert.equal('sealedFields' in ops[0].value, false);
    room = applyOps(room, await encryptOpsForPush(null, ops)).state;
    assert.equal((await roomFields()).registro, REG);
    assert.deepEqual((await roomFields()).diagnosticosList, DX);
  });

  it('two keyless computers: no loss', async () => {
    await pull('y-keyless', null);
    await pull('z-keyless', null);
    await push('y-keyless', null);
    await push('z-keyless', null);
    await pull('y-keyless', null);
    await push('y-keyless', null);
    assert.equal((await roomFields()).registro, REG);
  });

  it('a patient made on the keyless computer goes out as before', async () => {
    devices['z-keyless'] = [{ id: 'p9', nombre: 'DEMO NUEVE', registro: '7000419-0', lanUpdatedAt: T(1) }];
    const op = await push('z-keyless', null, 'p9');
    assert.equal(op.value.registro, '7000419-0');
  });

  it('a late older room copy does not replace the newer set-aside copy', async () => {
    const old = structuredClone(room);
    Object.assign(local('m-owner'), { registro: '7000413-4', lanUpdatedAt: T(8) });
    await push('m-owner', dek);
    await pull('z-keyless', null);
    const fresh = room;
    room = old;
    await pull('z-keyless', null);
    room = fresh;
    await push('z-keyless', null);
    assert.equal((await roomFields()).registro, '7000413-4');
  });

  it('a sealed value never goes to a room with another key, and never beats that room', async () => {
    await pull('z-keyless', null);
    setCloudSyncRoomId('room-b');
    const op = await push('z-keyless', null);
    for (const k of ['registro', 'registroFp', 'diagnosticosList', 'diagnosticosText']) assert.equal(k in op.value, false, k);
    assert.equal(op.updatedAt, '2000-01-01T00:00:00.000Z');
    assert.equal(op.value.lanUpdatedAt, '2000-01-01T00:00:00.000Z');
    assert.equal((await roomFields()).registro, REG);
    const other = { path: 'entries/p9/fields', value: { cama: '1', registro: '7' }, updatedAt: T(1), actorId: 'a' };
    assert.equal(sealedFieldsFloored(other), other);
    // A computer with the key: its ops are still open here (api.push seals them), so a move between wards is untouched.
    for (const o of mapPatientEntryToCloudBundleOps({ patient: local('m-owner') }, { actorId: 'm-owner', updatedAt: T(50) })) assert.equal(sealedFieldsFloored(o), o);
  });

  it('a computer that holds the values sends them again when the room copy is empty', async () => {
    await damageRoom();
    await pull('m-owner', dek);
    assert.ok(local('m-owner').lanUpdatedAt > T(0));
    await push('m-owner', dek);
    const f = await roomFields();
    assert.equal(f.registro, REG);
    assert.deepEqual(f.diagnosticosList.filter(Boolean), DX);
  });

  it('repairs are limited: an old keyless computer in the room makes no push loop', async () => {
    devices['m-owner'][0].id = 'p4';
    room = emptyRoom();
    await push('m-owner', dek, 'p4');
    await damageRoom('p4');
    await pull('m-owner', dek);
    await push('m-owner', dek, 'p4');
    await damageRoom('p4');
    const at = local('m-owner', 'p4').lanUpdatedAt;
    await pull('m-owner', dek);
    assert.equal(local('m-owner', 'p4').lanUpdatedAt, at);
    assert.equal(local('m-owner', 'p4').registro, REG);
  });

  it('damage from before the update: the full read of the session repairs it, a deleted patient stays out', async () => {
    devices['m-owner'].push({ ...local('m-owner'), id: 'p5' }, { ...local('m-owner'), id: 'p6' });
    await push('m-owner', dek, 'p5');
    await push('m-owner', dek, 'p6');
    await damageRoom('p5');
    await damageRoom('p6');
    const state = { ...(await decryptRoomStateFromPull(dek, structuredClone(room))) };
    state.tombstones = { p6: { deletedAt: T(40) } };
    await as('m-owner', () => reconcileLockedFieldsFromPull({ needSnapshot: true, state }));
    assert.ok(local('m-owner', 'p5').lanUpdatedAt > T(0));
    assert.equal(local('m-owner', 'p6').lanUpdatedAt, T(0));
  });

  it('a blank copy saved by 8.6.4 on a keyless computer gets its sealed copy from the full read', async () => {
    devices['z-keyless'] = [{ id: 'p3', nombre: 'DEMO TRES', cama: '1', registro: '', lanUpdatedAt: T(0) }];
    const state = await decryptRoomStateFromPull(null, structuredClone(room));
    await as('z-keyless', () => reconcileLockedFieldsFromPull({ needSnapshot: true, state }));
    await push('z-keyless', null);
    assert.equal((await roomFields()).registro, REG);
  });

  it('a wanted clear by a user with the key stays cleared', async () => {
    await pull('n-other', dek);
    assert.deepEqual(local('n-other').diagnosticosList.filter(Boolean), DX);
    Object.assign(local('m-owner'), {
      registro: '', diagnosticosList: [''], diagnosticosText: '',
      fieldClocks: { diagnosticosList: T(7), registro: T(7) }, lanUpdatedAt: T(7),
    });
    await push('m-owner', dek);
    await pull('z-keyless', null);
    await push('z-keyless', null);
    for (const d of ['n-other', 'm-owner']) {
      await pull(d, dek);
      assert.equal(local(d).lanUpdatedAt, T(7), d);
      assert.deepEqual(local(d).diagnosticosList.filter(Boolean), [], d);
    }
    const f = await roomFields();
    assert.equal(f.registro, '');
    assert.deepEqual(f.diagnosticosList.filter(Boolean), []);
  });

  it('a wanted clear not sent yet is not undone by the room copy', async () => {
    Object.assign(local('m-owner'), {
      diagnosticosList: [''], diagnosticosText: '', fieldClocks: { diagnosticosList: T(7) }, lanUpdatedAt: T(7),
    });
    await pull('m-owner', dek);
    assert.deepEqual(local('m-owner').diagnosticosList.filter(Boolean), []);
  });

  it('truly empty in the room and on every computer: no repair', async () => {
    devices['m-owner'] = [{ id: 'p7', nombre: 'DEMO SIETE', registro: '', lanUpdatedAt: T(0) }];
    await push('m-owner', dek, 'p7');
    await pull('m-owner', dek);
    assert.equal(local('m-owner', 'p7').lanUpdatedAt, T(0));
  });

  it('repair from the full read keeps a newer bed that this computer had not applied yet', async () => {
    const value = { ...(await roomFields()), cama: '9', lanUpdatedAt: T(9), registro: '', diagnosticosList: [''], diagnosticosText: '' };
    delete value.registroFp;
    room = applyOps(room, await encryptOpsForPush(dek, [{ path: 'entries/p3/fields', value, updatedAt: T(9), actorId: 'z-old' }])).state;
    devices['m-owner'][0].id = 'p8'; // own id: one repair per patient per window
    room.entries[0].id = 'p8';
    room.entityVersions = { 'entries/p8/fields': room.entityVersions['entries/p3/fields'] };
    const state = await decryptRoomStateFromPull(dek, structuredClone(room));
    await as('m-owner', () => reconcileLockedFieldsFromPull({ needSnapshot: true, state }));
    await push('m-owner', dek, 'p8');
    const f = await roomFields('p8');
    assert.equal(f.registro, REG);
    assert.equal(f.cama, '9');
  });

  it('no census op on any sending path holds the key sealedFields', async () => {
    await pull('z-keyless', null);
    const p = local('z-keyless');
    assert.ok(p.sealedFields);
    const queued = [];
    globalThis.window = { electronAPI: {
      dbClinicalProjectUnsynced: async () => ({ ok: true, skipIds: [], mutations: [
        { clientMutationId: 'a', ops: encodeClinicalChangeOps({ commandType: 'patient.upsert', patientId: 'p3', patients: [p], actorId: 'z', fallbackUpdatedAt: T(50) }) },
        { clientMutationId: 'b', ops: encodeClinicalChangeOps({ commandType: 'clinical.persistSnapshot', blobKeys: ['patients'], blobs: { patients: [p] }, actorId: 'z', fallbackUpdatedAt: T(50) }) },
      ] }),
      dbClinicalMarkSynced: async ({ changeIds }) => ({ ok: true, marked: changeIds.length }),
    } };
    configureCloudMutateBridge({ outbox: { enqueue: (row) => queued.push(row.ops) }, getRevision: () => 1, flush: async () => {} });
    await drainClinicalSyncProjector();
    configureCloudMutateBridge(null);
    delete globalThis.window;
    const paths = {
      'change log, patient': queued[0],
      'change log, snapshot': queued[1],
      bundle: mapPatientEntryToCloudBundleOps({ patient: p }, { actorId: 'z', updatedAt: T(50) }),
      admit: buildPatientAdmitOpsForCloud(p, 'z'),
      restore: await buildRestoredPatientOps(p, [], 'z', T(50)),
    };
    for (const [name, ops] of Object.entries(paths)) {
      const census = (ops || []).filter((o) => /^entries\/[^/]+(\/fields)?$/.test(o.path));
      assert.ok(census.length, name);
      assert.equal(JSON.stringify(census).includes('sealedFields'), false, name);
      assert.equal(census[0].value.registro.enc, 1, name);
    }
  });

  it('a pull that started in another room is tagged with that room', async () => {
    const state = await decryptRoomStateFromPull(null, structuredClone(room));
    setCloudSyncRoomId('room-b'); // the room changed while the pull of room-a was on its way
    await as('z-keyless', () => applyCloudState(state, { roomId: 'room-a' }));
    assert.equal(local('z-keyless').sealedFields.roomId, 'room-a');
    assert.equal('registro' in (await push('z-keyless', null)).value, false);
    await as('z-keyless', () => applyCloudOps([{ path: 'entries/p3/fields', value: state.entries[0].fields, updatedAt: T(0) }], { roomId: 'room-a' }));
    assert.equal(local('z-keyless').sealedFields.roomId, 'room-a');
  });

  it('month change: a bed edit before the first copy of the new room still lands after it', async () => {
    await pull('z-keyless', null);
    setCloudSyncRoomId('room-b'); // same content, sealed again in the new room
    Object.assign(local('z-keyless'), { cama: '9', lanUpdatedAt: T(5) });
    const { resend } = reconcileLockedFields({ ...local('z-keyless') }, room.entries[0].fields);
    assert.equal((await push('z-keyless', null)).updatedAt, '2000-01-01T00:00:00.000Z');
    assert.equal((await roomFields()).cama, '1');
    await pull('z-keyless', null);
    assert.equal(local('z-keyless').cama, '9');
    assert.equal(resend, true); // the app sends it again by itself
    assert.equal((await push('z-keyless', null)).updatedAt, T(5));
    const f = await roomFields();
    assert.equal(f.cama, '9');
    assert.equal(f.registro, REG);
  });

  it('old backup on a computer with no key: the first pull replaces its set-aside number', async () => {
    await pull('z-keyless', null);
    const backup = structuredClone(local('z-keyless'));
    Object.assign(local('m-owner'), { registro: '7000999-1', lanUpdatedAt: T(5) });
    await push('m-owner', dek);
    devices['z-restored'] = [backup];
    // Sent before that pull and with no edit: its old clock loses.
    await push('z-restored', null);
    assert.equal((await roomFields()).registro, '7000999-1');
    await pull('z-restored', null);
    Object.assign(local('z-restored'), { cama: '9', lanUpdatedAt: T(9) });
    await push('z-restored', null);
    const f = await roomFields();
    assert.equal(f.registro, '7000999-1');
    assert.equal(f.cama, '9');
  });
});
