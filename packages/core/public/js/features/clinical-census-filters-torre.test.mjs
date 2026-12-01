import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCensusTeamFilterId } from './clinical-census-filters-ui.mjs';

const teams = [{ team_id: 'tA', sala: 'Torre HU', members: [{ user_id: 'u1' }] }];
const user = (sala) => ({ user_id: 'u1', rank: 'R1', sala });
const storage = (saved) => ({ getItem: () => saved, setItem: () => {} });

test('Torre HU starts on all teams, so the handout shows every team', () => {
  assert.equal(resolveCensusTeamFilterId(user('Torre HU'), teams, '', storage(null)), '');
});

test('other salas still start on the joined team', () => {
  assert.equal(resolveCensusTeamFilterId(user('Sala 1'), teams, '', storage(null)), 'tA');
});

test('a team picked in Filtros stays picked in Torre HU', () => {
  assert.equal(resolveCensusTeamFilterId(user('Torre HU'), teams, '', storage('tA')), 'tA');
});
