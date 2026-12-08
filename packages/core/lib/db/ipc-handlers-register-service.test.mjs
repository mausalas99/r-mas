import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerDbServiceHandlers } from './ipc-handlers-register-service.mjs';
import { createUnlockedDbManager } from './test-open-db.mjs';
import { setAdminAccessCode } from '../admin-access-code.mjs';
import { addWard, defaultServiceConfig } from '../clinical-ward-config.mjs';
import { CLINICAL_SALA_VALUES, applyClinicalWardConfig } from '../clinical-salas.mjs';

async function harness() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-svc-'));
  const mgr = await createUnlockedDbManager(tmpDir);
  const handlers = new Map();
  registerDbServiceHandlers({ ipcMain: { handle: (c, fn) => handlers.set(c, fn) }, dbManager: mgr, getClientId: () => 'svc-test' });
  const invoke = (c, p) => handlers.get(c)({}, p);
  return { mgr, invoke, done: () => { mgr.lock(); fs.rmSync(tmpDir, { recursive: true, force: true }); } };
}

afterEach(() => applyClinicalWardConfig(defaultServiceConfig()));

describe('db:service-config IPC', () => {
  it('saves, makes the list live, and reads it back', async () => {
    const h = await harness();
    const got = await h.invoke('db:service-config-get');
    assert.equal(got.ok, true);
    assert.equal(got.adminCodeSet, false);
    const config = addWard(got.config, { label: 'Terapia intermedia' });
    const saved = await h.invoke('db:service-config-save', { config });
    assert.equal(saved.ok, true);
    assert.ok(CLINICAL_SALA_VALUES.includes('Terapia intermedia'));
    applyClinicalWardConfig(defaultServiceConfig());
    await h.invoke('db:service-config-get');
    assert.ok(CLINICAL_SALA_VALUES.includes('Terapia intermedia'), 'get makes the saved list live');
    h.done();
  });

  it('needs the admin code when one is set', async () => {
    const h = await harness();
    await h.mgr.withTransaction((db) => {
      db.prepare(`INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, is_program_admin)
        VALUES ('adm', 'dr_admin', 'x', 'Admin', 'pk', 'epk', 'Dr. Admin', 1)`).run();
      setAdminAccessCode(db, { userId: 'adm', newCode: '246810' });
    });
    const config = addWard(defaultServiceConfig(), { label: 'Aislados' });
    const refused = await h.invoke('db:service-config-save', { config, adminCode: '000000' });
    assert.equal(refused.ok, false);
    assert.ok(!CLINICAL_SALA_VALUES.includes('Aislados'));
    assert.equal((await h.invoke('db:service-config-save', { config, adminCode: '246810' })).ok, true);
    h.done();
  });
});
