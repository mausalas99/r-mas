import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addWard, defaultServiceConfig } from '../../../lib/clinical-ward-config.mjs';
import { patientCountsByWard, wardRows, changeLines, movePatients, wardInUse } from './settings-service-model.mjs';

const patients = [
  { id: 'p1', sala: 'Sala E' },
  { id: 'p2', sala: 'Sala E' },
  { id: 'p3', servicio: 'Torre HU' },
  { id: 'p4', sala: 'Área A/Pensionistas' },
  { id: 'demo', sala: 'Sala E', isDemo: true },
];

describe('Servicio screen model', () => {
  it('counts patients per ward, demo patients left out', () => {
    assert.deepEqual(patientCountsByWard(patients), { 'Sala E': 2, 'Torre HU': 1, 'Área A/Pensionistas': 1 });
  });

  it('rows carry counts and a plain status', () => {
    const saved = defaultServiceConfig();
    const draft = addWard(structuredClone(saved), { label: 'Terapia intermedia' });
    draft.wards.find((w) => w.id === 'Sala E').label = 'Sala Poniente';
    draft.wards.find((w) => w.id === 'UX').retired = true;
    const rows = wardRows(draft, saved, { 'Sala E': { users: 3, teams: 1 } }, patientCountsByWard(patients));
    const sala = rows.wards.find((r) => r.id === 'Sala E');
    assert.deepEqual([sala.label, sala.status, sala.patients, sala.users, sala.teams], ['Sala Poniente', 'Renombrada', 2, 3, 1]);
    assert.equal(rows.wards.find((r) => r.id === 'Terapia intermedia').status, 'Nueva');
    assert.ok(rows.rotations.every((r) => r.kind === 'rotacion'));
    assert.deepEqual(rows.retired.map((r) => r.id), ['UX']);
    assert.equal(rows.wards.some((r) => r.id === 'UX'), false);
  });

  it('change lines say what each save does', () => {
    const saved = defaultServiceConfig();
    const draft = addWard(structuredClone(saved), { label: 'Terapia intermedia' });
    draft.wards.find((w) => w.id === 'Sala E').label = 'Sala Poniente';
    draft.wards.find((w) => w.id === 'Área A/Pensionistas').retired = true;
    const lines = changeLines(saved, draft, { 'Área A/Pensionistas': 'Sala 1' });
    assert.deepEqual(lines, [
      '«Sala E» pasa a llamarse «Sala Poniente».',
      'Se retira «Área A/Pensionistas». Su gente pasa a «Sala 1».',
      'Nueva: Terapia intermedia.',
    ]);
  });

  it('a ward is in use with patients, doctors or teams', () => {
    assert.equal(wardInUse('Sala E', {}, { 'Sala E': 1 }), true);
    assert.equal(wardInUse('UX', { UX: { users: 0, teams: 1 } }, {}), true);
    assert.equal(wardInUse('Eme', {}, {}), false);
  });

  it('moves patients of a retired ward, not demo ones', () => {
    const list = structuredClone(patients);
    assert.equal(movePatients(list, { 'Sala E': 'Sala 1', 'Torre HU': 'Sala 2' }), 3);
    assert.deepEqual(list.map((p) => p.sala), ['Sala 1', 'Sala 1', 'Sala 2', 'Área A/Pensionistas', 'Sala E']);
  });
});
