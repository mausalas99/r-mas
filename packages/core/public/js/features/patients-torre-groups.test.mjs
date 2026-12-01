import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTorreGroups } from './patients-torre-groups.mjs';

// Day 2 of the month: B is on call, A is post (shared ABCD cycle, day-of-month anchor).
const NOW = new Date(2026, 11, 2, 9, 0, 0);
const team = (l) => ({ team_id: 't' + l, name: 'Torre ' + l, service: 'Torre HU', sala: 'Torre HU', sub_area_fraction: l });
const TEAMS = ['D', 'B', 'A', 'C'].map(team);
const row = (pid, tid, at) => ({ patient_id: pid, team_id: tid, effective_at: at || '2026-12-01T08:00:00Z' });
const P = ['1', '2', '3', '4'].map((id) => ({ id }));

const build = (over) => buildTorreGroups({
  userSala: 'Torre HU', patients: P, teams: TEAMS, now: NOW, moved: new Map(),
  assignments: [row('1', 'tC'), row('2', 'tA'), row('3', 'tB')], ...over,
});

test('post team goes first, then letters, then patients with no team', () => {
  const r = build();
  assert.deepEqual(r.groups.map((g) => [g.title, g.ids]), [
    ['Postguardia · Equipo A', ['2']], ['Equipo B', ['3']], ['Equipo C', ['1']], ['Equipo D', []], ['Sin equipo', ['4']],
  ]);
  assert.deepEqual(r.patients.map((p) => p.id), ['2', '3', '1', '4']);
});

test('only post and unassigned patients get one button per other team', () => {
  const r = build();
  assert.deepEqual(r.actions.get('2').to.map((t) => t.letter), ['B', 'C', 'D']);
  assert.deepEqual(r.actions.get('4').to.map((t) => t.letter), ['B', 'C', 'D']);
  assert.equal(r.actions.has('1'), false);
});

test('a moved patient offers undo only while still on the team it was moved to', () => {
  const moved = new Map([['1', { from: 'tA', to: 'tC' }], ['3', { from: 'tA', to: 'tD' }]]);
  const r = build({ moved });
  assert.deepEqual(r.actions.get('1').undo, { teamId: 'tA', label: 'Deshacer · venía de A' });
  assert.equal(r.actions.has('3'), false);
});

test('no grouping outside Torre HU or with no Torre HU teams', () => {
  assert.equal(build({ userSala: 'Sala 1' }), null);
  assert.equal(build({ teams: [{ team_id: 'x', service: 'Sala', sub_area_fraction: 'A' }] }), null);
});
