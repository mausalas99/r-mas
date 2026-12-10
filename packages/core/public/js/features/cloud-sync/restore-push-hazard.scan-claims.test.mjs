// Restore hazard (p1-data-safety, 2026-12-08; same four kinds as claim 18.1).
// medReceta, VPO, listado de problemas and perfil farmacológico carry no edit clock:
// the bundle push stamps them "now" when they differ from the fingerprint index. That
// index lives in IndexedDB, outside the clinical DB, so a restore leaves it at the
// newer room copy. The restored OLD doc then differs → it is pushed stamped "now" →
// it beats a teammate's newer copy in the room. These tests assert the SAFE behavior.
// Fix (2026-12-08): `editedAt` moves only on a person's edit; a doc with none is pushed at
// the floor clock (never written into the doc); prepareSyncAfterRestore() resets the pull
// cursor (docs/core/27-nube-edit-clock-18-1.md). Synthetic data.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPatients,
  getMedRecetaByPatient,
  getMedPharmProfileByPatient,
  getVpoByPatient,
  getListadoProblemas,
  prepareSyncAfterRestore,
  resetEditClockBaselineForTests,
} from '../../app-state.mjs';
import { applyLanPatientEntries, configurePatientEntries } from '../sync-apply/patient-entries.mjs';
import { opsToLanEntries } from './pull-apply-state.mjs';
import { getCloudSyncRevision, setCloudSyncRevision } from './settings.mjs';
import { mapPatientEntryToCloudBundleOps, CLOCKLESS_FLOOR_CLOCK } from './mutate-bridge-ops.mjs';
import { noteCloudMedRecetaOpsSent, __resetMedRecetaIndexForTests } from './cloud-med-receta-index.mjs';
import { persistFullBackupPayload } from '../platform/import-backup/backup-payload.mjs';
import { applyOps, emptyState } from '../../../../cloud/sync-worker/src/lww.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDbManager } from '../../../../lib/db/db-manager.mjs';
import { getBlob, upsertBlob } from '../../../../lib/db/clinical-blobs.mjs';

const TEAM_AT = '2026-12-07T20:00:00.000Z';
const NOW = '2026-12-08T09:00:00.000Z';

const STORES = {
  medReceta: getMedRecetaByPatient,
  vpo: getVpoByPatient,
  listadoProblemas: getListadoProblemas,
  medPharmProfile: getMedPharmProfileByPatient,
};
/** Backup-file keys (buildBackupDataFromMemory) for the same four stores. */
const BACKUP_KEYS = {
  medReceta: 'medRecetaByPatient',
  vpo: 'vpoByPatient',
  listadoProblemas: 'listadoProblemas',
  medPharmProfile: 'medPharmProfileByPatient',
};

const OLD = (field) => ({ demo: `DEMO ${field} VIEJO`, items: ['DEMO A'] });
const NEWER = (field) => ({ demo: `DEMO ${field} NUEVO`, items: ['DEMO A', 'DEMO B'] });

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}

/** The room holds the teammate's newer copy; this device pulled it before the restore. */
function roomWithTeammateCopy(field, id) {
  const path = `entries/${id}/${field}`;
  noteCloudMedRecetaOpsSent([{ path, value: NEWER(field) }]);
  return applyOps(emptyState(), [{ path, value: NEWER(field), updatedAt: TEAM_AT, actorId: 'colega' }]).state;
}

/** The app reloads after a restore: boot loads the restored data as the edit baseline. */
function bootAfterRestore() {
  resetEditClockBaselineForTests();
}

/** This device's bundle ops for one doc (the debounced push). */
function pushOps(field, id) {
  const entry = { patient: { id }, [field]: STORES[field]()[id] };
  return mapPatientEntryToCloudBundleOps(entry, { actorId: 'yo', updatedAt: NOW }).filter(
    (op) => op.path === `entries/${id}/${field}`
  );
}

/** Next debounced bundle push from this device, applied to the room with the Worker's LWW. */
function pushAndApply(state, field, id) {
  const after = applyOps(state, pushOps(field, id)).state;
  return after.entries.find((e) => e.id === id)?.[field];
}

describe('restore hazard: clockless docs after a restore', () => {
  let patientsBefore;
  beforeEach(() => {
    patientsBefore = getPatients().slice();
    getPatients().length = 0;
    __resetMedRecetaIndexForTests();
    globalThis.localStorage = memoryStorage();
    globalThis.sessionStorage = memoryStorage();
    globalThis.window = globalThis.window || {};
    configurePatientEntries({
      ensureUniquePatientName: (n) => String(n || 'PACIENTE'),
      applyImportEntry: (e) => String(e?.patient?.id || 'x'),
      findPatientByRegistro: () => null,
    });
  });
  afterEach(() => {
    for (const field of Object.keys(STORES)) for (const id of Object.keys(STORES[field]())) delete STORES[field]()[id];
    getPatients().length = 0;
    getPatients().push(...patientsBefore);
    __resetMedRecetaIndexForTests();
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  });

  for (const field of Object.keys(STORES)) {
    it(`${field}: a restored DB copy does not push the old doc over a teammate's newer one`, () => {
      const id = `rst-db-${field}`;
      const room = roomWithTeammateCopy(field, id);
      // DB copy restore: the app boots on the old database, so memory holds the old doc.
      prepareSyncAfterRestore();
      getPatients().push({ id });
      STORES[field]()[id] = OLD(field);
      bootAfterRestore();
      assert.deepEqual(pushAndApply(room, field, id), NEWER(field));
    });
  }

  it('JSON «Restaurar…» (shipped): the restored Manejo does not beat a teammate\'s newer one', async () => {
    const field = 'medReceta';
    const id = 'rst-json-medReceta';
    const room = roomWithTeammateCopy(field, id);
    await persistFullBackupPayload({
      format: 'r-plus-backup',
      version: 1,
      data: { patients: [{ id }], [BACKUP_KEYS[field]]: { [id]: OLD(field) } },
    });
    assert.equal(STORES[field]()[id]?.demo, OLD(field).demo, 'setup: the JSON restore put the old Manejo in memory');
    prepareSyncAfterRestore();
    bootAfterRestore();
    assert.deepEqual(pushAndApply(room, field, id), NEWER(field));
  });

  /** Pull the room copy (op clock carried), as the first sync after the restore does. */
  function pullFromRoom(field, id, value, at) {
    applyLanPatientEntries(opsToLanEntries([{ path: `entries/${id}/${field}`, value, updatedAt: at, actorId: 'colega' }]), {
      skipTeamScopeFilter: true,
    });
    return STORES[field]()[id];
  }

  it('the restore asks for a whole-room pull (cursor 0), also with no room set', () => {
    setCloudSyncRevision(77);
    prepareSyncAfterRestore();
    assert.equal(getCloudSyncRevision(), 0);
  });

  it('pull first: the old restored doc loses to the newer room doc; then nothing old is pushed', () => {
    const id = 'rst-order';
    const room = roomWithTeammateCopy('vpo', id);
    prepareSyncAfterRestore();
    getPatients().push({ id });
    STORES.vpo()[id] = OLD('vpo');
    bootAfterRestore();
    assert.equal(pullFromRoom('vpo', id, NEWER('vpo'), TEAM_AT).demo, NEWER('vpo').demo);
    assert.deepEqual(pushAndApply(room, 'vpo', id), NEWER('vpo'));
  });

  it('a restored doc really newer than the room (edited before the backup, never sent) still wins', () => {
    const id = 'rst-newer';
    const room = roomWithTeammateCopy('medReceta', id);
    prepareSyncAfterRestore();
    getPatients().push({ id });
    const offline = { demo: 'EDITADO SIN CONEXION', items: ['DEMO C'], editedAt: '2026-12-07T22:00:00.000Z' };
    STORES.medReceta()[id] = { ...offline };
    bootAfterRestore();
    assert.equal(pullFromRoom('medReceta', id, NEWER('medReceta'), TEAM_AT).demo, offline.demo);
    assert.equal(pushAndApply(room, 'medReceta', id).demo, offline.demo);
  });

  it('restore while offline, then online: the room still wins over the old doc', () => {
    const id = 'rst-offline';
    prepareSyncAfterRestore();
    getPatients().push({ id });
    STORES.listadoProblemas()[id] = OLD('listadoProblemas');
    bootAfterRestore();
    // Offline: no pull, no push. Later, online: the room got a newer copy meanwhile.
    const room = roomWithTeammateCopy('listadoProblemas', id);
    assert.deepEqual(pushAndApply(room, 'listadoProblemas', id), NEWER('listadoProblemas'));
    assert.equal(pullFromRoom('listadoProblemas', id, NEWER('listadoProblemas'), TEAM_AT).demo, NEWER('listadoProblemas').demo);
  });

  it('restore on a device in no room: nothing breaks, and a doc the room never had is still sent', () => {
    const id = 'rst-noroom';
    prepareSyncAfterRestore();
    getPatients().push({ id });
    STORES.medPharmProfile()[id] = OLD('medPharmProfile');
    assert.doesNotThrow(bootAfterRestore);
    assert.deepEqual(pushAndApply(emptyState(), 'medPharmProfile', id).demo, OLD('medPharmProfile').demo);
  });

  it('restore twice: same result, no new clock on the second boot', () => {
    const id = 'rst-twice';
    const room = roomWithTeammateCopy('vpo', id);
    prepareSyncAfterRestore();
    getPatients().push({ id });
    STORES.vpo()[id] = OLD('vpo');
    bootAfterRestore();
    prepareSyncAfterRestore();
    bootAfterRestore();
    assert.equal(STORES.vpo()[id].editedAt, undefined);
    assert.deepEqual(pushAndApply(room, 'vpo', id), NEWER('vpo'));
  });

  for (const field of Object.keys(STORES)) {
    it(`${field}: a doc with no editedAt is pushed at the floor clock; the push writes no editedAt`, () => {
      const id = `rst-floor-${field}`;
      getPatients().push({ id });
      STORES[field]()[id] = OLD(field);
      bootAfterRestore();
      const ops = pushOps(field, id);
      assert.equal(ops.length, 1);
      assert.equal(ops[0].updatedAt, CLOCKLESS_FLOOR_CLOCK);
      assert.equal(ops[0].value.editedAt, undefined);
      assert.deepEqual(STORES[field]()[id], OLD(field), 'the doc in memory is unchanged');
    });
  }

  it('a restored doc keeps its stored editedAt; an old one still loses to the room', async () => {
    const id = 'rst-keep-clock';
    const room = roomWithTeammateCopy('medReceta', id);
    const stored = { ...OLD('medReceta'), editedAt: '2026-12-07T10:00:00.000Z' };
    await persistFullBackupPayload({ format: 'r-plus-backup', version: 1, data: { patients: [{ id }], medRecetaByPatient: { [id]: stored } } });
    prepareSyncAfterRestore();
    bootAfterRestore();
    assert.equal(STORES.medReceta()[id].editedAt, stored.editedAt);
    assert.equal(pushOps('medReceta', id)[0].updatedAt, stored.editedAt);
    assert.deepEqual(pushAndApply(room, 'medReceta', id), NEWER('medReceta'));
    assert.equal(pullFromRoom('medReceta', id, NEWER('medReceta'), TEAM_AT).demo, NEWER('medReceta').demo);
  });
  it('daily DB copy restore, end to end: an older encrypted copy never beats the newer room Manejo', async () => {
    const id = 'rst-daily-copy';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-hazard-'));
    const safe = { isEncryptionAvailable: () => false, encryptString: (s) => s, decryptString: (s) => s };
    const mgr = createDbManager({ userDataPath: dir, safeStorage: safe, getClientId: () => 'test' });
    const writeManejo = (value) =>
      mgr.withTransaction((db) => {
        upsertBlob(db, 'patients', JSON.stringify([{ id }]));
        upsertBlob(db, 'medRecetaByPatient', JSON.stringify({ [id]: value }));
      });
    const readManejo = () => JSON.parse(getBlob(mgr.getDb(), 'medRecetaByPatient'))[id];
    try {
      await mgr.unlockWithPassphrase('hazard-pass-phrase', { remember: false });
      await writeManejo(OLD('medReceta'));
      const copy = await mgr.createDailyBackup({ keep: 7 });
      const fd = fs.openSync(path.join(dir, 'rplus-clinical-backups', copy.name), 'r');
      const headBuf = Buffer.alloc(15);
      fs.readSync(fd, headBuf, 0, 15, 0);
      fs.closeSync(fd);
      const head = headBuf.toString('latin1');
      assert.notEqual(head, 'SQLite format 3', 'setup: the copy is encrypted');
      // The teammate's newer Manejo reached the room and this device before the restore.
      const room = roomWithTeammateCopy('medReceta', id);
      await writeManejo(NEWER('medReceta'));
      const roomBefore = JSON.stringify(room);

      await mgr.restoreDailyBackup(copy.name);
      prepareSyncAfterRestore();
      // Reload: boot reads the restored DB into memory as the edit baseline.
      const restored = readManejo();
      assert.deepEqual(restored, OLD('medReceta'), 'setup: the restore brought back the older Manejo');
      assert.equal(restored.editedAt, undefined, 'the restore stamps no editedAt');
      getPatients().push({ id });
      STORES.medReceta()[id] = restored;
      bootAfterRestore();
      assert.equal(getCloudSyncRevision(), 0, 'the next sync pulls the whole room');

      // One sync: the whole-room pull, then the debounced push.
      assert.equal(pullFromRoom('medReceta', id, NEWER('medReceta'), TEAM_AT).demo, NEWER('medReceta').demo);
      const roomAfter = applyOps(room, pushOps('medReceta', id)).state;
      assert.equal(JSON.stringify(roomAfter), roomBefore, 'the room is unchanged');
      assert.equal(STORES.medReceta()[id].demo, NEWER('medReceta').demo, 'the device has the newer Manejo');
    } finally {
      mgr.lock();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
