import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultServiceConfig,
  normalizeServiceConfig,
  addWard,
  diffServiceConfig,
  serializeServiceFile,
  parseServiceFile,
  mergeServiceFile,
} from './clinical-ward-config.mjs';
import {
  CLINICAL_SALA_VALUES,
  ROTACION_SALA_SLUGS,
  applyClinicalWardConfig,
  clinicalServiceForSala,
  clinicalSalaRoomSlug,
  clinicalSalaUsesAbcOnlyRotation,
  clinicalServiceName,
} from './clinical-salas.mjs';
import { clinicalWardLabel } from './clinical-scope/shared.mjs';

const SEED_IDS = [...CLINICAL_SALA_VALUES];

function sampleConfig() {
  let cfg = defaultServiceConfig();
  cfg = addWard(cfg, { label: 'Terapia intermedia', kind: 'aparte' });
  cfg.serviceName = 'Medicina Interna';
  cfg.wards.find((w) => w.id === 'Sala E').label = 'Sala Poniente';
  cfg.wards.find((w) => w.id === 'Subespecialidad').label = 'Cardiología';
  cfg.wards.find((w) => w.id === 'Área A/Pensionistas').retired = true;
  return cfg;
}

afterEach(() => applyClinicalWardConfig(defaultServiceConfig()));

describe('service config', () => {
  it('default config is the code seed: same ids, labels, rooms', () => {
    const cfg = defaultServiceConfig();
    assert.deepEqual(cfg.wards.map((w) => w.id), SEED_IDS);
    assert.ok(cfg.wards.every((w) => w.label === w.id && !w.retired));
    assert.equal(cfg.wards.find((w) => w.id === 'Sala E').slug, 'sala-e');
    assert.equal(cfg.wards.find((w) => w.id === 'UCI').kind, 'rotacion');
    assert.equal(cfg.wards.find((w) => w.id === 'Sala 1').kind, 'sala');
    assert.equal(cfg.wards.find((w) => w.id === 'Torre HU').kind, 'aparte');
    assert.equal(normalizeServiceConfig(cfg, cfg).ok, true);
  });

  it('new ward gets a stable id and a free room slug', () => {
    let cfg = addWard(defaultServiceConfig(), { label: '  Sala E ', kind: 'sala' });
    const added = cfg.wards.at(-1);
    assert.equal(added.label, 'Sala E');
    assert.notEqual(added.id, 'Sala E');
    assert.notEqual(added.slug, 'sala-e');
    cfg = addWard(cfg, { label: 'Área B/Ñ', kind: 'aparte' });
    assert.match(cfg.wards.at(-1).slug, /^[a-z0-9][a-z0-9-]*$/);
  });

  it('rejects bad input at the save boundary', () => {
    const base = defaultServiceConfig();
    const dropped = { ...base, wards: base.wards.filter((w) => w.id !== 'UX') };
    assert.equal(normalizeServiceConfig(dropped, base).ok, false, 'a ward is retired, never deleted');
    const dupLabel = structuredClone(base);
    dupLabel.wards[1].label = 'sala 1';
    assert.equal(normalizeServiceConfig(dupLabel, base).ok, false, 'two active wards with one name');
    const badSlug = structuredClone(base);
    badSlug.wards[0].slug = 'Sala 1!';
    assert.equal(normalizeServiceConfig(badSlug, base).ok, false);
    const movedRoom = structuredClone(base);
    movedRoom.wards[0].slug = 'otra';
    assert.equal(normalizeServiceConfig(movedRoom, base).ok, false, 'room slug of a saved ward never changes');
    const allRetired = structuredClone(base);
    for (const w of allRetired.wards) w.retired = true;
    assert.equal(normalizeServiceConfig(allRetired, base).ok, false);
    assert.equal(normalizeServiceConfig({ wards: 'x' }, base).ok, false);
  });

  it('diff names each change in plain terms', () => {
    const changes = diffServiceConfig(defaultServiceConfig(), sampleConfig());
    const byType = Object.fromEntries(changes.map((c) => [`${c.type}:${c.id}`, c]));
    assert.equal(byType['add:Terapia intermedia'].to, 'Terapia intermedia');
    assert.deepEqual([byType['rename:Sala E'].from, byType['rename:Sala E'].to], ['Sala E', 'Sala Poniente']);
    assert.ok(byType['retire:Área A/Pensionistas']);
    assert.ok(byType['service:']);
  });

  it('file round trip keeps everything and carries no patient data', () => {
    const cfg = sampleConfig();
    const text = serializeServiceFile(cfg, '2026-12-07T12:00:00.000Z');
    const parsed = parseServiceFile(text);
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.file.wards, cfg.wards);
    assert.equal(parsed.file.serviceName, 'Medicina Interna');
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['exportedAt', 'format', 'serviceName', 'v', 'wards']);
    assert.equal(parseServiceFile('{"format":"otro"}').ok, false);
    assert.equal(parseServiceFile('no es json').ok, false);
  });

  it('import merge: file wins by id, local-only wards are kept unless dropped', () => {
    const local = addWard(defaultServiceConfig(), { label: 'Aislados', kind: 'aparte' });
    const file = parseServiceFile(serializeServiceFile(sampleConfig(), 'x')).file;
    const kept = mergeServiceFile(local, file);
    assert.deepEqual(kept.localOnly, ['Aislados']);
    assert.equal(kept.config.wards.find((w) => w.id === 'Aislados').retired, false);
    assert.equal(kept.config.wards.find((w) => w.id === 'Sala E').label, 'Sala Poniente');
    assert.equal(normalizeServiceConfig(kept.config, local).ok, true);
    const dropped = mergeServiceFile(local, file, { retireLocalOnly: true });
    assert.equal(dropped.config.wards.find((w) => w.id === 'Aislados').retired, true);
  });
});

describe('live ward registry', () => {
  it('apply changes the list, labels, rooms and team service everywhere', () => {
    const cfg = sampleConfig();
    cfg.wards.find((w) => w.id === 'UCI').retired = true;
    applyClinicalWardConfig(cfg);
    assert.ok(CLINICAL_SALA_VALUES.includes('Terapia intermedia'));
    assert.ok(!CLINICAL_SALA_VALUES.includes('Área A/Pensionistas'));
    assert.equal(clinicalWardLabel('Sala E'), 'Sala Poniente');
    assert.equal(clinicalWardLabel('Sin config'), 'Sin config');
    assert.equal(clinicalServiceForSala('Terapia intermedia'), 'Terapia intermedia');
    assert.equal(clinicalServiceForSala('Sala E'), 'Sala');
    assert.equal(clinicalSalaUsesAbcOnlyRotation('Terapia intermedia'), true);
    assert.equal(clinicalSalaRoomSlug('Terapia intermedia'), 'terapia-intermedia');
    assert.equal(clinicalSalaRoomSlug('Sala E'), 'sala-e');
    assert.equal(ROTACION_SALA_SLUGS.UCI, undefined);
    assert.equal(ROTACION_SALA_SLUGS.Subespecialidad, 'rotacion-sub');
    assert.equal(clinicalServiceName(), 'Medicina Interna');
  });

  it('a ward set to "sala" guard mode maps to the Sala service', () => {
    const cfg = defaultServiceConfig();
    cfg.wards.find((w) => w.id === 'Torre HU').kind = 'sala';
    applyClinicalWardConfig(cfg);
    assert.equal(clinicalServiceForSala('Torre HU'), 'Sala');
    assert.equal(clinicalSalaUsesAbcOnlyRotation('Torre HU'), false);
  });
});
