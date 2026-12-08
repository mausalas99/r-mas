import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setVpoByPatient, replaceAppStateFromBackupData, getVpoByPatient } from '../../../app-state.mjs';
import { buildBackupDataFromMemory } from './backup-payload.mjs';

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
