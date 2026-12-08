// Pain-point scan 2026-12-07, Nube merge claims 18.1–18.5. Each test asserts the SAFE
// behavior, so it fails while the claim is true. Failing ones carry `todo` with the
// catalog id (docs/core/23-pain-point-scan-2026-12-07-catalog.md) until the owner
// decides on a fix. Synthetic data only.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  getPatients,
  getNotes,
  getLabHistory,
  getMedRecetaByPatient,
  getVpoByPatient,
  getListadoProblemas,
} from '../../app-state.mjs';
import { resetLabHistoryCacheForTests } from '../../lab-history-cache.mjs';
import { applyLanPatientEntries, configurePatientEntries } from './patient-entries.mjs';

const RUNTIME = {
  ensureUniquePatientName: (name) => String(name || 'PACIENTE'),
  applyImportEntry: (entry) => String(entry?.patient?.id || 'imported-id'),
  findPatientByRegistro: () => null,
};
const OPTS = { skipTeamScopeFilter: true };
const LOCAL_AT = '2026-12-01T10:00:00.000Z';
const OLDER_AT = '2026-12-01T09:00:00.000Z';

describe('scan 2026-12-07: Nube merge claims', () => {
  let patientsBefore;
  beforeEach(() => {
    patientsBefore = getPatients().slice();
    getPatients().length = 0;
    configurePatientEntries(RUNTIME);
  });
  afterEach(() => {
    getPatients().length = 0;
    getPatients().push(...patientsBefore);
    resetLabHistoryCacheForTests();
  });

  /** One test per artifact store: an older room copy must not replace a newer local one. */
  function olderRoomCopyKeepsLocal(store, key, id) {
    getPatients().push({ id });
    store()[id] = { texto: 'LOCAL NUEVO', updatedAt: LOCAL_AT };
    applyLanPatientEntries([{ patient: { id }, [key]: { texto: 'SALA VIEJA', updatedAt: OLDER_AT } }], OPTS);
    const kept = store()[id]?.texto;
    delete store()[id];
    assert.equal(kept, 'LOCAL NUEVO');
  }

  it('18.1 medReceta: an older room copy does not replace a newer local receta', { todo: '18.1 claim true: medReceta replaced whole, no clock compare' }, () => {
    olderRoomCopyKeepsLocal(getMedRecetaByPatient, 'medReceta', 'sc-rx');
  });

  it('18.1 vpo: an older room copy does not replace a newer local VPO', { todo: '18.1 claim true: vpo replaced whole, no clock compare' }, () => {
    olderRoomCopyKeepsLocal(getVpoByPatient, 'vpo', 'sc-vpo');
  });

  it('18.1 listadoProblemas: an older room copy does not replace a newer local list', { todo: '18.1 claim true: listadoProblemas replaced whole, no clock compare' }, () => {
    olderRoomCopyKeepsLocal(getListadoProblemas, 'listadoProblemas', 'sc-lp');
  });

  it('18.2 a room entry with note: null keeps the local note text', { todo: '18.2 claim true: null note → {} wins LWW and blanks evolucion' }, () => {
    const id = 'sc-null';
    getPatients().push({ id });
    getNotes()[id] = { evolucion: 'NOTA LOCAL', updatedAt: LOCAL_AT };
    applyLanPatientEntries([{ patient: { id }, note: null }], OPTS);
    const kept = getNotes()[id]?.evolucion;
    delete getNotes()[id];
    assert.equal(kept, 'NOTA LOCAL');
  });

  it('18.3 a room note with the same updatedAt does not overwrite the local text', { todo: '18.3 claim true: tie goes to incoming (compareIso(r, l) >= 0)' }, () => {
    const id = 'sc-tie';
    getPatients().push({ id });
    getNotes()[id] = { evolucion: 'TEXTO A', updatedAt: LOCAL_AT };
    applyLanPatientEntries([{ patient: { id }, note: { evolucion: 'TEXTO B', updatedAt: LOCAL_AT } }], OPTS);
    const kept = getNotes()[id]?.evolucion;
    delete getNotes()[id];
    assert.equal(kept, 'TEXTO A');
  });

  it('18.4 estado actual extras the room never absorbs keep asking for a re-push after 3 tries', { todo: '18.4 claim true: MONITOREO_REPUSH_MAX = 3 stops the re-push, no notice' }, () => {
    getPatients().push({
      id: 'sc-mon',
      monitoreo: { estadoClinico: { abx: 'DEMO A' }, manualMeds: { abx: ['DEMO A'] }, estadoClinicoUpdatedAt: LOCAL_AT },
    });
    const room = () => ({ estadoClinico: { analgesia: 'DEMO B' }, manualMeds: { analgesia: ['DEMO B'] }, estadoClinicoUpdatedAt: '2026-12-01T10:00:01.000Z' });
    const stamps = [];
    for (let i = 0; i < 5; i += 1) {
      for (const t0 = Date.now(); Date.now() - t0 < 3; ); // each re-stamp must differ by ms
      applyLanPatientEntries([{ patient: { id: 'sc-mon', monitoreo: room() } }], OPTS);
      stamps.push(getPatients()[0].monitoreo.estadoClinicoUpdatedAt);
    }
    // Safe: the 4th and 5th pulls still move the clock (re-push), so the local rows reach the room.
    assert.notEqual(stamps[3], stamps[2]);
    assert.notEqual(stamps[4], stamps[3]);
  });

  it('18.5 a lab set held for a missing patient survives an app restart', { todo: '18.5 claim true: orphanLabSets is an in-memory Map, lost on restart' }, async () => {
    const before = await import('./patient-entries.mjs?run=before-restart');
    before.configurePatientEntries(RUNTIME);
    before.applyLanLabSetsToExistingPatients({ 'sc-orph': [{ id: 'sc-orph-lab', fecha: '2026-12-01', hora: '08:00', resLabs: ['Na 140'] }] });
    // Restart: a fresh module instance, as on a new app launch.
    const after = await import('./patient-entries.mjs?run=after-restart');
    after.configurePatientEntries(RUNTIME);
    after.applyLanPatientEntries([{ patient: { id: 'sc-orph', nombre: 'DEMO', lanUpdatedAt: LOCAL_AT } }], OPTS);
    const ids = (getLabHistory()['sc-orph'] || []).map((x) => x.id);
    delete getLabHistory()['sc-orph'];
    assert.deepEqual(ids, ['sc-orph-lab']);
  });
});
