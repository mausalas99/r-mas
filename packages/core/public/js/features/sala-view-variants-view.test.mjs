import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';
import { rt } from './patients-runtime-state.mjs';
import { homeModel } from './sala-view-variants.mjs';
import { SALA_SCENARIOS, SALA_ACTIVE_ID } from './sala-view-variants-scenarios.mjs';

const view = await loadJsx(import.meta.url, `import { SalaHome, SalaRail } from './sala-view-variants-view.jsx';
  export const home = (m) => renderToString(<SalaHome model={m} />);
  export const rail = (items) => renderToString(<SalaRail items={items} />);`);

rt.getActiveId = () => SALA_ACTIVE_ID;

// Old markup quoted data-onclick-args with ' and used an inline onclick; the port uses the data-onclick hook.

test('names and diagnoses are escaped, never parsed as markup', () => {
  const s = SALA_SCENARIOS.mixed;
  const html = view.home(homeModel(s.list, s.archived, s.list, false));
  assert.doesNotMatch(html, /<GRAVE>/);
  assert.match(html, /NEUMONIA &lt;GRAVE>/);
});
