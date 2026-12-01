import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePatientCensusTeamId } from './patients-clinical-filter.mjs';

// Synthetic teams/patients. Torre census 2026-12-01: unassigned «incompleto» patients
// showed the first team of their service, a team nobody chose.
const teamA = { team_id: 't-a', name: 'Equipo Uno', service: 'Torre HU', sub_area_fraction: '' };
const teamB = { team_id: 't-b', name: 'Equipo Dos', service: 'Torre HU', sub_area_fraction: '' };
const now = '2026-12-01T12:00:00.000Z';

test('no structural team when several teams of the service fit', () => {
  const p = { id: 'p1', servicio: 'Torre HU' };
  assert.equal(resolvePatientCensusTeamId(p, [teamA, teamB], [], now), '');
});

test('structural team kept when exactly one team fits', () => {
  const p = { id: 'p1', servicio: 'Torre HU' };
  assert.equal(resolvePatientCensusTeamId(p, [teamA], [], now), 't-a');
});

test('a real assignment always wins', () => {
  const p = { id: 'p1', servicio: 'Torre HU' };
  const rows = [{ patient_id: 'p1', team_id: 't-b', effective_at: '2026-11-30T00:00:00.000Z' }];
  assert.equal(resolvePatientCensusTeamId(p, [teamA, teamB], rows, now), 't-b');
});
