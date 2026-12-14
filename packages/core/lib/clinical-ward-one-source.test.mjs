/** Layer 2: every ward list in the app follows Ajustes › Servicio (applyClinicalWardConfig). */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { addWard, defaultServiceConfig } from './clinical-ward-config.mjs';
import { salaFromSlug } from '../cloud/sync-worker/src/interno/sala-slug.js';
import { normalizeInternoSala } from './db/clinical-access-interno.mjs';
import { normalizeEquiposRotation } from './equipos/equipos-constants.mjs';
import { CLOUD_SALAS, isCloudSala, normalizeCloudSala, displayCloudSalaLabel } from '../public/js/features/cloud-sync/sala-allowlist.mjs';
import { CLINICAL_TEAM_SERVICES } from '../public/js/features/clinical-teams/shared.mjs';
import { filterInternoSalaRows } from '../public/js/features/cloud-sync/panel-interno-qr.mjs';
import { applyServiceConfigInRenderer } from '../public/js/service-config-runtime.mjs';

function liveConfig() {
  let cfg = addWard(defaultServiceConfig(), { label: 'Terapia intermedia', kind: 'aparte' });
  cfg = addWard(cfg, { label: 'Sala Norte', kind: 'sala' });
  cfg.wards.find((w) => w.id === 'Sala E').label = 'Sala Poniente';
  cfg.wards.find((w) => w.id === 'Eme').retired = true;
  applyServiceConfigInRenderer(cfg);
}

afterEach(() => applyServiceConfigInRenderer(defaultServiceConfig()));

describe('one ward source', () => {
  it('Nube room slugs map back to the new wards', () => {
    liveConfig();
    assert.equal(salaFromSlug('terapia-intermedia'), 'Terapia intermedia');
    assert.equal(salaFromSlug('sala-e'), 'Sala E');
    assert.equal(salaFromSlug('1'), 'Sala 1');
    assert.equal(salaFromSlug('eme'), '', 'retired ward has no room');
  });

  it('interno access follows the wards with R1 lines', () => {
    liveConfig();
    assert.equal(normalizeInternoSala('Sala Norte'), 'Sala Norte');
    assert.equal(normalizeInternoSala('Terapia intermedia'), '');
    assert.deepEqual(filterInternoSalaRows([]).map((r) => r.sala), ['Sala 1', 'Sala 2', 'Sala E', 'Sala Norte']);
  });

  it('equipos and Nube lists follow the live list', () => {
    liveConfig();
    assert.equal(normalizeEquiposRotation('Terapia intermedia'), 'Terapia intermedia');
    assert.ok(CLOUD_SALAS.includes('Terapia intermedia'));
    assert.ok(!CLOUD_SALAS.includes('Eme'));
    assert.equal(isCloudSala('Terapia intermedia'), true);
    assert.equal(normalizeCloudSala('sala poniente'), 'Sala E', 'a shown name finds its ward');
    assert.equal(displayCloudSalaLabel('Sala E'), 'Sala Poniente');
  });

  it('team services follow the live list', () => {
    liveConfig();
    assert.ok(CLINICAL_TEAM_SERVICES.includes('Terapia intermedia'));
    assert.ok(!CLINICAL_TEAM_SERVICES.includes('Eme'));
    assert.equal(CLINICAL_TEAM_SERVICES[0], 'Sala');
  });
});
