import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setVpoByPatient, replaceAppStateFromBackupData, getVpoByPatient } from '../../../app-state.mjs';
import { buildBackupDataFromMemory, persistFullBackupPayload } from './backup-payload.mjs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

test('full backup keeps VPO through export and restore', () => {
  setVpoByPatient({ p1: { asa: 'II' }, 'demo-x': { asa: 'I' } });
  const data = JSON.parse(JSON.stringify(buildBackupDataFromMemory()));
  setVpoByPatient({});
  replaceAppStateFromBackupData(data);
  assert.deepEqual(getVpoByPatient(), { p1: { asa: 'II' } });
});

const person = (name) => ({
  clientId: `pc-${name}`,
  clinicalUserId: `id-${name}`,
  clinicalUsername: name,
  clinicalDisplayName: `Dr. ${name}`,
  clinicalRank: 'R1',
  clinicalSala: 'Sala 1',
  clinicalRegistered: true,
});
const readSettings = () => JSON.parse(store.get('rpc-settings'));
/** Saving patients needs a database, which this test has not: the settings are written before that step. */
const restoreSettings = (settings) =>
  persistFullBackupPayload({ format: 'r-plus-backup', version: 1, data: { patients: [], settings } }).catch(() => {});

test("a colleague's backup never makes this computer run as that colleague", async () => {
  store.set('rpc-settings', JSON.stringify({ ...person('bea'), theme2: 'mine' }));
  await restoreSettings({ ...person('ana'), clinicalProgramAdmin: true, hospital: 'H' });
  assert.deepEqual(readSettings(), { ...person('bea'), hospital: 'H' });
});

test('a backup restored on a new computer leaves it with no user, so it asks who you are', async () => {
  store.delete('rpc-settings');
  await restoreSettings({ ...person('ana'), hospital: 'H' });
  assert.deepEqual(readSettings(), { hospital: 'H' });
});

test('an exported backup does not carry the user of this computer', () => {
  store.set('rpc-settings', JSON.stringify({ ...person('ana'), hospital: 'H' }));
  assert.deepEqual(buildBackupDataFromMemory().settings, { hospital: 'H' });
});
