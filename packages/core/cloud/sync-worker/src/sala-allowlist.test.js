/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { applyClinicalWardConfig } from '../../../lib/clinical-salas.mjs';
import { defaultServiceConfig, addWard } from '../../../lib/clinical-ward-config.mjs';
import { handleServiceConfigAdmin, isCloudSala, loadCloudSalas, normalizeCloudSala } from './sala-allowlist.js';
import { salaFromSlug } from './interno/sala-slug.js';

/** One-row D1 stub for the service_config table. */
function fakeD1(initial = null, { fail = false } = {}) {
  const state = { row: initial ? { config: JSON.stringify(initial) } : null, reads: 0 };
  return {
    state,
    prepare(sql) {
      const s = String(sql);
      const stmt = (args = []) => ({
        async first() {
          state.reads += 1;
          if (fail) throw new Error('D1_ERROR: no such table: service_config');
          return s.includes('SELECT') ? state.row : null;
        },
        async run() {
          if (s.includes('INSERT')) state.row = { config: args[0] };
          return { success: true };
        },
      });
      return { ...stmt(), bind: (...args) => stmt(args) };
    },
  };
}

function withNorte() {
  return addWard(defaultServiceConfig(), { label: 'Sala Norte', kind: 'sala' });
}

afterEach(() => applyClinicalWardConfig(defaultServiceConfig()));

describe('sync Worker ward list from D1', () => {
  it('loads the saved list, so a ward added in Ajustes is a Nube sala', async () => {
    assert.equal(isCloudSala('Sala Norte'), false);
    const DB = fakeD1(withNorte());
    await loadCloudSalas({ DB }, 1_000_000);
    assert.equal(isCloudSala('Sala Norte'), true);
    assert.equal(normalizeCloudSala('sala norte'), 'Sala Norte');
    assert.equal(salaFromSlug('sala-norte'), 'Sala Norte');
    await loadCloudSalas({ DB }, 1_000_000 + 5_000);
    assert.equal(DB.state.reads, 1, 'reads D1 at most once a minute per isolate');
  });

  it('keeps the code list when the table is missing (before the D1 upgrade)', async () => {
    await loadCloudSalas({ DB: fakeD1(null, { fail: true }) }, 2_000_000);
    assert.equal(isCloudSala('Sala 1'), true);
    assert.equal(isCloudSala('Sala Norte'), false);
  });

  it('admin PUT validates, stores and applies; GET returns it', async () => {
    const DB = fakeD1();
    const bad = await handleServiceConfigAdmin(
      new Request('https://x/api/v1/admin/service-config', { method: 'PUT', body: JSON.stringify({ config: { wards: [] } }) }),
      { DB }
    );
    assert.equal(bad.status, 400);
    assert.equal(DB.state.row, null);

    const res = await handleServiceConfigAdmin(
      new Request('https://x/api/v1/admin/service-config', { method: 'PUT', body: JSON.stringify({ config: withNorte() }) }),
      { DB }
    );
    assert.equal(res.status, 200);
    assert.ok(JSON.parse(DB.state.row.config).wards.some((w) => w.id === 'Sala Norte'));
    assert.equal(isCloudSala('Sala Norte'), true);

    const got = await (await handleServiceConfigAdmin(new Request('https://x/api/v1/admin/service-config'), { DB })).json();
    assert.ok(got.config.wards.some((w) => w.id === 'Sala Norte'));
  });
});
