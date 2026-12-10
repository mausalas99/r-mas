// Pain-point scan 2026-12-07, Nube merge claims 18.1–18.5
// (docs/core/23-pain-point-scan-2026-12-07-catalog.md). Each test asserts the safe
// behavior: an older, echoed or partial room copy never blanks or replaces newer local
// data. Synthetic data only.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPatients,
  getNotes,
  getIndicaciones,
  getLabHistory,
  getMedRecetaByPatient,
  getMedPharmProfileByPatient,
  getVpoByPatient,
  getListadoProblemas,
} from '../../app-state.mjs';
import { resetLabHistoryCacheForTests } from '../../lab-history-cache.mjs';
import { applyLanPatientEntries, configurePatientEntries } from './patient-entries.mjs';
import { noteCloudMedRecetaOpsSent, __resetMedRecetaIndexForTests } from '../cloud-sync/cloud-med-receta-index.mjs';
import { applyOps, emptyState } from '../../../../cloud/sync-worker/src/lww.js';
import { stampArtifactEditClocks, noteArtifactBaseline, resetEditClockBaselineForTests, replaceAppStateFromBackupData, keepEditClock } from '../../app-state.mjs';
import { ensureVpoState } from '../../vpo-data.mjs';
import { mapPatientEntryToCloudBundleOps } from '../cloud-sync/mutate-bridge-ops.mjs';
import { opsToLanEntries } from '../cloud-sync/pull-apply-state.mjs';

const RUNTIME = {
  ensureUniquePatientName: (name) => String(name || 'PACIENTE'),
  applyImportEntry: (entry) => String(entry?.patient?.id || 'imported-id'),
  findPatientByRegistro: () => null,
};
const OPTS = { skipTeamScopeFilter: true };
const LOCAL_AT = '2026-12-01T10:00:00.000Z';
const OLDER_AT = '2026-12-01T09:00:00.000Z';

const STORES = {
  medReceta: getMedRecetaByPatient,
  vpo: getVpoByPatient,
  listadoProblemas: getListadoProblemas,
  medPharmProfile: getMedPharmProfileByPatient,
};

/** Map-backed Web Storage, enough for the modules under test. */
function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}

describe('scan 2026-12-07: Nube merge claims', () => {
  let patientsBefore;
  beforeEach(() => {
    patientsBefore = getPatients().slice();
    getPatients().length = 0;
    configurePatientEntries(RUNTIME);
    __resetMedRecetaIndexForTests();
  });
  afterEach(() => {
    getPatients().length = 0;
    getPatients().push(...patientsBefore);
    resetLabHistoryCacheForTests();
    __resetMedRecetaIndexForTests();
  });

  /** This device last sent/pulled `base`, then edited to `local`; the room sends `room`. */
  function applyArtifact(field, id, { base, local, room }) {
    getPatients().push({ id });
    if (base) noteCloudMedRecetaOpsSent([{ path: `entries/${id}/${field}`, value: base }]);
    STORES[field]()[id] = local;
    applyLanPatientEntries([{ patient: { id }, [field]: room }], OPTS);
    const after = STORES[field]()[id];
    delete STORES[field]()[id];
    return after;
  }

  for (const field of Object.keys(STORES)) {
    it(`18.1 ${field}: an unsent local edit survives the room's older (last-synced) copy`, () => {
      const id = `sc-${field}-1`;
      const base = { texto: 'BASE', editedAt: OLDER_AT };
      getPatients().push({ id });
      STORES[field]()[id] = { ...base };
      noteArtifactBaseline(field, id, STORES[field]()[id]);
      // A person edits; the debounced persist has not run yet, so no stamp so far.
      STORES[field]()[id].texto = 'LOCAL NUEVO';
      applyLanPatientEntries(opsToLanEntries([{ path: `entries/${id}/${field}`, value: base, updatedAt: OLDER_AT, actorId: 'yo' }]), OPTS);
      const after = STORES[field]()[id];
      delete STORES[field]()[id];
      assert.equal(after?.texto, 'LOCAL NUEVO');
      assert.ok(after.editedAt > OLDER_AT, 'the edit got its clock before the compare');
    });

    it(`18.1 ${field}: a teammate's new room copy still replaces a local copy with no unsent edit`, () => {
      const base = { texto: 'BASE' };
      const after = applyArtifact(field, `sc-${field}-2`, { base, local: { texto: 'BASE' }, room: { texto: 'COLEGA' } });
      assert.equal(after?.texto, 'COLEGA');
    });

    it(`18.1 ${field}: a partial payload (no ${field} key) leaves the local copy untouched`, () => {
      const id = `sc-${field}-3`;
      getPatients().push({ id, nombre: 'DEMO' });
      STORES[field]()[id] = { texto: 'LOCAL' };
      applyLanPatientEntries([{ patient: { id, nombre: 'DEMO', cama: '4' } }], OPTS);
      const after = STORES[field]()[id];
      delete STORES[field]()[id];
      assert.equal(after?.texto, 'LOCAL');
    });
  }

  it('18.1 a teammate clear (null) still applies when this device has no unsent edit', () => {
    const after = applyArtifact('vpo', 'sc-vpo-clear', { base: { texto: 'BASE' }, local: { texto: 'BASE' }, room: null });
    assert.equal(after, undefined);
  });

  it('18.2 a room entry with note: null keeps the local note text', () => {
    const id = 'sc-null';
    getPatients().push({ id });
    getNotes()[id] = { evolucion: 'NOTA LOCAL', updatedAt: LOCAL_AT };
    getIndicaciones()[id] = { dieta: 'DIETA LOCAL', updatedAt: LOCAL_AT };
    applyLanPatientEntries([{ patient: { id }, note: null, indicaciones: {} }], OPTS);
    const note = getNotes()[id]?.evolucion;
    const ind = getIndicaciones()[id]?.dieta;
    delete getNotes()[id];
    delete getIndicaciones()[id];
    assert.equal(note, 'NOTA LOCAL');
    assert.equal(ind, 'DIETA LOCAL');
  });

  it('18.2 a clockless room note never replaces a clocked local note; an older clocked one neither', () => {
    const id = 'sc-noclock';
    getPatients().push({ id });
    getNotes()[id] = { evolucion: 'NOTA LOCAL', updatedAt: LOCAL_AT };
    applyLanPatientEntries([{ patient: { id }, note: { evolucion: 'SIN RELOJ' } }], OPTS);
    applyLanPatientEntries([{ patient: { id }, note: { evolucion: 'VIEJA', updatedAt: OLDER_AT } }], OPTS);
    const kept = getNotes()[id]?.evolucion;
    delete getNotes()[id];
    assert.equal(kept, 'NOTA LOCAL');
  });

  it('18.3 a room note with the same updatedAt does not overwrite the local text', () => {
    const id = 'sc-tie';
    getPatients().push({ id });
    getNotes()[id] = { evolucion: 'TEXTO A', updatedAt: LOCAL_AT };
    applyLanPatientEntries([{ patient: { id }, note: { evolucion: 'TEXTO B', updatedAt: LOCAL_AT } }], OPTS);
    const kept = getNotes()[id]?.evolucion;
    delete getNotes()[id];
    assert.equal(kept, 'TEXTO A');
  });

  // 18.4 is not a fault: the cap stops re-stamping the clock, not delivery. The first
  // re-push stamps a clock newer than the room's and rides the persistent outbox; the
  // Worker takes a newer monitoreo op (merge when plain, whole replace when encrypted).
  it('18.4 not a fault: the first re-push carries a newer clock and the Worker keeps our rows', () => {
    getPatients().push({
      id: 'sc-mon',
      monitoreo: { estadoClinico: { abx: 'DEMO A' }, manualMeds: { abx: ['DEMO A'] }, estadoClinicoUpdatedAt: LOCAL_AT },
    });
    const roomAt = '2026-12-01T10:00:01.000Z';
    const room = { estadoClinico: { analgesia: 'DEMO B' }, manualMeds: { analgesia: ['DEMO B'] }, estadoClinicoUpdatedAt: roomAt };
    applyLanPatientEntries([{ patient: { id: 'sc-mon', monitoreo: room } }], OPTS);
    const ours = getPatients()[0].monitoreo;
    assert.ok(ours.estadoClinicoUpdatedAt > roomAt);

    const path = 'entries/sc-mon/monitoreo';
    let state = applyOps(emptyState(), [{ path, value: room, updatedAt: roomAt, actorId: 'colega' }]).state;
    const res = applyOps(state, [{ path, value: ours, updatedAt: ours.estadoClinicoUpdatedAt, actorId: 'yo' }]);
    assert.equal(res.applied.length, 1);
    state = res.state;
    const stored = state.entries.find((e) => e.id === 'sc-mon').monitoreo;
    assert.deepEqual(stored.manualMeds.abx, ['DEMO A']);
    assert.deepEqual(stored.manualMeds.analgesia, ['DEMO B']);

    const sealed = applyOps(emptyState(), [{ path, value: { enc: 1, ct: 'SALA' }, updatedAt: roomAt, actorId: 'colega' }]).state;
    const sealedNext = applyOps(sealed, [{ path, value: { enc: 1, ct: 'NUESTRO' }, updatedAt: ours.estadoClinicoUpdatedAt, actorId: 'yo' }]).state;
    assert.equal(sealedNext.entries.find((e) => e.id === 'sc-mon').monitoreo.ct, 'NUESTRO');
  });

  describe('18.5 held lab sets across a restart', () => {
    let saved;
    beforeEach(() => {
      saved = { localStorage: globalThis.localStorage, sessionStorage: globalThis.sessionStorage };
      globalThis.localStorage = memoryStorage();
      globalThis.sessionStorage = memoryStorage();
    });
    afterEach(() => {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete globalThis[k];
        else globalThis[k] = saved[k];
      }
    });

    const SET = { id: 'sc-orph-lab', fecha: '2026-12-01', hora: '08:00', resLabs: ['Na 140'] };
    const settle = () => new Promise((r) => setTimeout(r, 50));

    it('18.5 a row that lands after a restart asks for one whole-room pull (the room resends the held labs)', async () => {
      const { setCloudSyncRevision, getCloudSyncRevision } = await import('../cloud-sync/settings.mjs');
      setCloudSyncRevision(50);
      assert.equal(getCloudSyncRevision(), 50);
      const before = await import('./patient-entries.mjs?run=before-restart');
      before.configurePatientEntries(RUNTIME);
      before.applyLanLabSetsToExistingPatients({ 'sc-orph': [SET] });
      // Restart: a fresh module instance, as on a new app launch (memory hold is gone).
      const after = await import('./patient-entries.mjs?run=after-restart');
      after.configurePatientEntries(RUNTIME);
      after.applyLanPatientEntries([{ patient: { id: 'sc-orph', nombre: 'DEMO', lanUpdatedAt: LOCAL_AT } }], OPTS);
      await settle();
      delete getLabHistory()['sc-orph'];
      assert.equal(getCloudSyncRevision(), 0);
      // Asked once: the id is cleared, so the next row does not pull the whole room again.
      setCloudSyncRevision(60);
      after.applyLanPatientEntries([{ patient: { id: 'sc-orph', nombre: 'DEMO', lanUpdatedAt: LOCAL_AT } }], OPTS);
      await settle();
      assert.equal(getCloudSyncRevision(), 60);
    });

    it('18.5 without a restart the held sets land with the row and no whole-room pull is asked', async () => {
      const { setCloudSyncRevision, getCloudSyncRevision } = await import('../cloud-sync/settings.mjs');
      setCloudSyncRevision(50);
      const mod = await import('./patient-entries.mjs?run=no-restart');
      mod.configurePatientEntries(RUNTIME);
      mod.applyLanLabSetsToExistingPatients({ 'sc-orph2': [{ ...SET, id: 'sc-orph2-lab' }] });
      mod.applyLanPatientEntries([{ patient: { id: 'sc-orph2', nombre: 'DEMO', lanUpdatedAt: LOCAL_AT } }], OPTS);
      await settle();
      const ids = (getLabHistory()['sc-orph2'] || []).map((x) => x.id);
      delete getLabHistory()['sc-orph2'];
      assert.deepEqual(ids, ['sc-orph2-lab']);
      assert.equal(getCloudSyncRevision(), 50);
    });
  });
});

describe('18.1 edit clock (editedAt) for medReceta / VPO / listado / perfil', () => {
  const T = (h, m = 0) => `2026-12-08T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
  let patientsBefore;
  let warns;
  let warnBefore;
  beforeEach(() => {
    patientsBefore = getPatients().slice();
    getPatients().length = 0;
    configurePatientEntries(RUNTIME);
    __resetMedRecetaIndexForTests();
    warns = [];
    warnBefore = console.warn;
    console.warn = (...a) => warns.push(a);
  });
  afterEach(() => {
    console.warn = warnBefore;
    getPatients().length = 0;
    getPatients().push(...patientsBefore);
    for (const f of Object.keys(STORES)) for (const k of Object.keys(STORES[f]())) if (k.startsWith('ec-')) delete STORES[f]()[k];
    resetEditClockBaselineForTests();
    __resetMedRecetaIndexForTests();
  });

  /** A doc as loaded from storage: in memory and in the edit baseline (not a person's edit). */
  function load(field, id, doc) {
    STORES[field]()[id] = { ...doc };
    noteArtifactBaseline(field, id, STORES[field]()[id]);
  }

  /** Apply one room doc for `id` the way a Nube pull does (op fold carries the room clock). */
  function pull(id, field, value, roomAt) {
    applyLanPatientEntries(opsToLanEntries([{ path: `entries/${id}/${field}`, value, updatedAt: roomAt, actorId: 'sala' }]), OPTS);
    return STORES[field]()[id];
  }

  /** The op this device would push for `field`. */
  function pushOp(id, field) {
    const entry = { patient: { id, nombre: 'DEMO' }, [field]: STORES[field]()[id] };
    return mapPatientEntryToCloudBundleOps(entry, { actorId: 'yo', updatedAt: T(23) }).find((o) => o.path === `entries/${id}/${field}`);
  }

  it('stamps editedAt only when the content changed, and never for a doc applied from the room', () => {
    const id = 'ec-stamp';
    getPatients().push({ id });
    getVpoByPatient()[id] = { texto: 'A' };
    noteArtifactBaseline('vpo', id, getVpoByPatient()[id]);
    stampArtifactEditClocks();
    assert.equal(getVpoByPatient()[id].editedAt, undefined);
    getVpoByPatient()[id].texto = 'B';
    stampArtifactEditClocks();
    const first = getVpoByPatient()[id].editedAt;
    assert.ok(first);
    stampArtifactEditClocks();
    assert.equal(getVpoByPatient()[id].editedAt, first);
    getVpoByPatient()[id].texto = 'C';
    stampArtifactEditClocks();
    assert.ok(getVpoByPatient()[id].editedAt > first);
    // A doc from the room keeps the room's clock: no local stamp. The room clock is
    // later than the local stamp (real time), so the room copy wins on any day.
    const roomAt = new Date(Date.parse(getVpoByPatient()[id].editedAt) + 3600e3).toISOString();
    const roomDoc = pull(id, 'vpo', { texto: 'SALA', editedAt: roomAt }, roomAt);
    assert.equal(roomDoc.texto, 'SALA');
    stampArtifactEditClocks();
    assert.equal(roomDoc.editedAt, roomAt);
  });

  it('undo is a new local edit (stamped); a backup restore is not', () => {
    const before = getPatients().slice();
    const data = { patients: [{ id: 'ec-undo' }], vpoByPatient: { 'ec-undo': { texto: 'ANTES', editedAt: T(8) } } };
    getVpoByPatient()['ec-undo'] = { texto: 'DESPUES', editedAt: T(9) };
    noteArtifactBaseline('vpo', 'ec-undo', getVpoByPatient()['ec-undo']);
    replaceAppStateFromBackupData(data);
    stampArtifactEditClocks();
    assert.ok(getVpoByPatient()['ec-undo'].editedAt > T(9));
    replaceAppStateFromBackupData(data, { fromBackup: true });
    stampArtifactEditClocks();
    assert.equal(getVpoByPatient()['ec-undo'].editedAt, T(8));
    replaceAppStateFromBackupData({ patients: before });
  });

  it('a load from storage and a save with equal content keep editedAt', () => {
    const id = 'ec-load';
    getPatients().push({ id });
    getMedRecetaByPatient()[id] = { items: ['DEMO'], editedAt: T(8) };
    resetEditClockBaselineForTests(); // boot: initAppState loads the stores
    stampArtifactEditClocks();
    assert.equal(getMedRecetaByPatient()[id].editedAt, T(8));
    getMedRecetaByPatient()[id] = { editedAt: T(8), items: ['DEMO'] }; // same content, new object
    stampArtifactEditClocks();
    assert.equal(getMedRecetaByPatient()[id].editedAt, T(8));
  });

  it('opening the listado or the VPO (default doc, date refresh, normalizing) keeps editedAt', () => {
    const id = 'ec-open';
    getPatients().push({ id });
    load('listadoProblemas', id, { fecha: '01/12/2026', hora: '08:00', activos: [], inactivos: [], editedAt: T(8) });
    // As ensureListadoForActive does on open: refresh the date to today.
    keepEditClock('listadoProblemas', id, () => {
      Object.assign(getListadoProblemas()[id], { fecha: '08/12/2026', hora: '09:00' });
    });
    stampArtifactEditClocks();
    assert.equal(getListadoProblemas()[id].editedAt, T(8));
    // A default doc made on open carries no clock, so its push loses to any room copy.
    keepEditClock('vpo', id, () => ensureVpoState(getVpoByPatient(), id));
    stampArtifactEditClocks();
    assert.ok(getVpoByPatient()[id]);
    assert.equal(getVpoByPatient()[id].editedAt, undefined);
    // The real VPO open normalizes an older doc (no diagnosticosList): no stamp either.
    load('vpo', id, { diagnosticosText: 'DEMO DX', editedAt: T(7) });
    keepEditClock('vpo', id, () => ensureVpoState(getVpoByPatient(), id));
    assert.ok(Array.isArray(getVpoByPatient()[id].diagnosticosList));
    stampArtifactEditClocks();
    assert.equal(getVpoByPatient()[id].editedAt, T(7));
  });

  it('a person edit made before the open is still stamped', () => {
    const id = 'ec-open-edit';
    getPatients().push({ id });
    load('listadoProblemas', id, { fecha: '08/12/2026', activos: [], inactivos: [], editedAt: T(8) });
    getListadoProblemas()[id].activos.push({ descripcion: 'DEMO NUEVO' });
    keepEditClock('listadoProblemas', id, () => {
      getListadoProblemas()[id].hora = '09:00';
    });
    stampArtifactEditClocks();
    assert.ok(getListadoProblemas()[id].editedAt > T(8));
  });

  it('a patient import keeps the editedAt the docs came with', async () => {
    const { applyImportEntry } = await import('../platform/import-backup/import-core.mjs');
    const id = 'ec-import';
    getPatients().push({ id, nombre: 'DEMO', registro: 'R-1' });
    load('medReceta', id, { items: ['LOCAL'], editedAt: T(10) });
    const entry = {
      patient: { id, nombre: 'DEMO', registro: 'R-1' },
      medReceta: { items: ['IMPORTADO'], editedAt: T(7) },
      medPharmProfile: { months: {}, editedAt: T(6) },
    };
    applyImportEntry(entry, 'overwrite', getPatients().find((p) => p.id === id));
    stampArtifactEditClocks();
    assert.deepEqual(getMedRecetaByPatient()[id], entry.medReceta);
    assert.equal(getMedPharmProfileByPatient()[id].editedAt, T(6));
    delete getNotes()[id];
    delete getIndicaciones()[id];
    delete getLabHistory()[id];
  });

  it('the push sends the edit time, not the push time, and never touches updatedAt', () => {
    const id = 'ec-push';
    getPatients().push({ id });
    getMedRecetaByPatient()[id] = { items: ['DEMO 1'] };
    getMedRecetaByPatient()[id].items = ['DEMO 2'];
    stampArtifactEditClocks();
    const at = getMedRecetaByPatient()[id].editedAt;
    const op = pushOp(id, 'medReceta');
    assert.equal(op.updatedAt, at);
    assert.equal(op.value.editedAt, at);
    assert.equal(op.value.updatedAt, undefined);
  });

  for (const order of ['older first', 'newer first']) {
    it(`(a) two fixed clients, ${order}: the older edit never beats the newer one`, () => {
      const older = { path: 'entries/ec-a/vpo', value: { texto: 'VIEJO', editedAt: T(9) }, updatedAt: T(9), actorId: 'x' };
      const newer = { path: 'entries/ec-a/vpo', value: { texto: 'NUEVO', editedAt: T(10) }, updatedAt: T(10), actorId: 'y' };
      const seq = order === 'older first' ? [older, newer] : [newer, older];
      let state = emptyState();
      for (const op of seq) state = applyOps(state, [op]).state;
      assert.equal(state.entries.find((e) => e.id === 'ec-a').vpo.texto, 'NUEVO');
      // Client side: the device holding the newer edit keeps it; the other takes it.
      getPatients().push({ id: 'ec-a' });
      load('vpo', 'ec-a', seq[0].value);
      pull('ec-a', 'vpo', seq[1].value, seq[1].updatedAt);
      assert.equal(getVpoByPatient()['ec-a'].texto, 'NUEVO');
    });
  }

  it('(b) fixed client next to an 8.6.2 client: an edit from each side survives', () => {
    const id = 'ec-b';
    getPatients().push({ id });
    // Fixed client edited at 09:00; the room holds it.
    load('vpo', id, { texto: 'FIJO', editedAt: T(9) });
    let state = applyOps(emptyState(), [{ path: `entries/${id}/vpo`, value: { texto: 'FIJO', editedAt: T(9) }, updatedAt: T(9), actorId: 'fijo' }]).state;
    // 8.6.2 client edits the doc (keeps the copied editedAt) and pushes with the push time.
    const old = { path: `entries/${id}/vpo`, value: { texto: 'VIEJA VERSION APP', editedAt: T(9) }, updatedAt: T(9, 5), actorId: 'app862' };
    const r1 = applyOps(state, [old]);
    assert.equal(r1.applied.length, 1);
    state = r1.state;
    // Fixed client applies it (room clock 09:05 > 09:00): not dropped.
    pull(id, 'vpo', old.value, old.updatedAt);
    assert.equal(getVpoByPatient()[id].texto, 'VIEJA VERSION APP');
    // Same doc with no room clock (not a Nube pull): same stamp, other content = 8.6.2 edit.
    load('vpo', id, { texto: 'FIJO', editedAt: T(9) });
    applyLanPatientEntries([{ patient: { id }, vpo: { texto: 'VIEJA VERSION APP', editedAt: T(9) } }], OPTS);
    assert.equal(getVpoByPatient()[id].texto, 'VIEJA VERSION APP');
    // Fixed client edits after that: its op wins at the Worker; the 8.6.2 apply replaces on any difference.
    const r2 = applyOps(state, [{ path: `entries/${id}/vpo`, value: { texto: 'FIJO 2', editedAt: T(9, 10) }, updatedAt: T(9, 10), actorId: 'fijo' }]);
    assert.equal(r2.applied.length, 1);
  });

  it('(c) a doc without editedAt (old data) meets one that has it', () => {
    const id = 'ec-c';
    getPatients().push({ id });
    load('listadoProblemas', id, { texto: 'SIN RELOJ' });
    pull(id, 'listadoProblemas', { texto: 'CON RELOJ', editedAt: T(9) }, T(9));
    assert.equal(getListadoProblemas()[id].texto, 'CON RELOJ');
    // Stamped local vs an 8.6.2 doc with no editedAt: the room op clock decides.
    load('listadoProblemas', id, { texto: 'LOCAL', editedAt: T(10) });
    pull(id, 'listadoProblemas', { texto: 'APP 862 ANTES' }, T(9, 30));
    assert.equal(getListadoProblemas()[id].texto, 'LOCAL');
    pull(id, 'listadoProblemas', { texto: 'APP 862 DESPUES' }, T(10, 30));
    assert.equal(getListadoProblemas()[id].texto, 'APP 862 DESPUES');
  });

  it('(d) a device clock wrong by hours: the wrong side wins or loses by its clock, and a replaced local edit leaves a trace', () => {
    const id = 'ec-d';
    getPatients().push({ id });
    // This device edited at real 10:00; a teammate's clock runs 3 h ahead (stamp 13:00).
    noteCloudMedRecetaOpsSent([{ path: `entries/${id}/medPharmProfile`, value: { texto: 'BASE', editedAt: T(8) } }]);
    load('medPharmProfile', id, { texto: 'MIO 10:00', editedAt: T(10) });
    pull(id, 'medPharmProfile', { texto: 'COLEGA ADELANTADO', editedAt: T(13) }, T(13));
    assert.equal(getMedPharmProfileByPatient()[id].texto, 'COLEGA ADELANTADO');
    assert.equal(warns.length, 1);
    // A teammate 3 h behind (stamp 07:00) loses to our 10:00 edit: ours stays, no trace needed.
    load('medPharmProfile', id, { texto: 'MIO 10:00', editedAt: T(10) });
    pull(id, 'medPharmProfile', { texto: 'COLEGA ATRASADO', editedAt: T(7) }, T(7));
    assert.equal(getMedPharmProfileByPatient()[id].texto, 'MIO 10:00');
  });

  it('(e) an older room copy, an older clear (null) and a partial payload never blank newer local text', () => {
    const id = 'ec-e';
    getPatients().push({ id, nombre: 'DEMO' });
    load('medReceta', id, { items: ['LOCAL NUEVO'], editedAt: T(10) });
    pull(id, 'medReceta', { items: ['SALA VIEJA'], editedAt: T(9) }, T(9));
    assert.deepEqual(getMedRecetaByPatient()[id].items, ['LOCAL NUEVO']);
    pull(id, 'medReceta', null, T(9, 30));
    assert.deepEqual(getMedRecetaByPatient()[id]?.items, ['LOCAL NUEVO']);
    applyLanPatientEntries([{ patient: { id, nombre: 'DEMO', cama: '3' } }], OPTS);
    assert.deepEqual(getMedRecetaByPatient()[id]?.items, ['LOCAL NUEVO']);
    // A newer clear from the room is a teammate's real delete: it applies.
    pull(id, 'medReceta', null, T(11));
    assert.equal(getMedRecetaByPatient()[id], undefined);
  });
});
