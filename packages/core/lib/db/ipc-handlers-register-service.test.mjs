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

  // Server PIN mode (docs/core/33-server-admin-pin.md): once the flag is on, Nube checks the PIN,
  // even when the payload claims local mode; the local PIN no longer opens anything.
  it('server PIN mode: Nube checks the PIN, offline is refused', async () => {
    const h = await harness();
    await h.mgr.withTransaction((db) => {
      db.prepare(`INSERT INTO app_meta (key, value) VALUES ('admin_pin_server', '1')`).run();
      setAdminAccessCode(db, { userId: 'u', newCode: 'local-pin-1' });
    });
    const realFetch = globalThis.fetch;
    const seen = [];
    globalThis.fetch = async (url, init) => {
      seen.push(String(url));
      const pin = JSON.parse(init.body).pin;
      return { status: 200, json: async () => ({ ok: pin === 'server-pin-1' }) };
    };
    try {
      const config = addWard(defaultServiceConfig(), { label: 'Aislados B' });
      const nube = { on: false, token: 'tok-demo', url: 'https://evil.example' };
      assert.equal((await h.invoke('db:service-config-save', { config, adminCode: 'local-pin-1', nube })).ok, false);
      assert.ok(!seen.some((u) => u.includes('evil')), 'payload URL ignored');
      assert.equal((await h.invoke('db:service-config-save', { config, adminCode: 'server-pin-1', nube })).ok, true);
      globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
      const off = await h.invoke('db:service-config-save', { config, adminCode: 'server-pin-1', nube });
      assert.equal(off.ok, false);
      assert.match(off.error, /Sin conexión: el PIN se verifica en Nube\./);
    } finally {
      globalThis.fetch = realFetch;
      h.done();
    }
  });
});
