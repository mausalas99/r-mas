import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';
import { teamSelectModel } from './clinical-teams/team-select-options.mjs';

const view = await loadJsx(import.meta.url, `import { CensusFiltersBody, TeamSelectOptions } from './patients-scope-filters-bar-view.jsx';
  export const body = (showSala, salas) => renderToString(<CensusFiltersBody showSala={showSala} salas={salas} />);
  export const options = (model, unassignedValue) => renderToString(<TeamSelectOptions model={model} unassignedValue={unassignedValue} />);`);

// Preact writes an empty value as a bare attribute, void tags as <x/> and leaves > bare in text; HTML parses both the same.
const norm = (s) => s.replace(/ ?\/>/g, '>').replace(/&#39;/g, "'").replace(/ value=""/g, ' value').replace(/&gt;/g, '>');

test('Equipo select options leave out «Sin equipo asignado» when not offered', () => {
  assert.equal(norm(view.options(teamSelectModel([], ''), '')), norm('<option value="">Todos los equipos</option>'));
});
