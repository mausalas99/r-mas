import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addWard, defaultServiceConfig } from '../../lib/clinical-ward-config.mjs';
import { equiposWardList, pushServiceConfigToServers } from './service-config-runtime.mjs';

describe('Ajustes › Servicio sends the list to the servers', () => {
  const config = addWard(defaultServiceConfig(), { label: 'Sala Norte', kind: 'sala' });

  it('sends the full list to Nube and active non-rotation wards to equipos', async () => {
    const got = {};
    const res = await pushServiceConfigToServers(config, {
      nube: async (c) => { got.nube = c; return true; },
      equipos: async (list) => { got.equipos = list; return true; },
    });
    assert.deepEqual(res, { sent: ['Nube', 'Lista de espera de equipos'], problems: [] });
    assert.equal(got.nube, config);
    assert.ok(got.equipos.some((w) => w.id === 'Sala Norte'));
    assert.ok(!got.equipos.some((w) => w.id === 'UCI'), 'rotations are not equipos wards');
  });

  it('skips a server with no session or key, and reports a failure without throwing', async () => {
    const res = await pushServiceConfigToServers(config, {
      nube: async () => { throw new Error('Se requiere administrador.'); },
      equipos: async () => false,
    });
    assert.deepEqual(res, { sent: [], problems: ['Nube: Se requiere administrador.'] });
  });

  it('passes the checked PIN to the Nube send only', async () => {
    const got = {};
    await pushServiceConfigToServers(config, {
      nube: async (c, pin) => { got.nube = pin; return true; },
      equipos: async (list, pin) => { got.equipos = pin; return true; },
    }, 'pin-demo-123');
    assert.equal(got.nube, 'pin-demo-123');
    assert.equal(got.equipos, undefined);
  });

  it('equipos list leaves out retired wards', () => {
    const retired = { ...config, wards: config.wards.map((w) => (w.id === 'Eme' ? { ...w, retired: true } : w)) };
    assert.ok(!equiposWardList(retired).some((w) => w.id === 'Eme'));
  });
});
