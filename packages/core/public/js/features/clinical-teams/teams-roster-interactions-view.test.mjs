import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { PerfilEquipo } from './teams-roster-interactions-view.jsx';
  export const equipo = (p) => renderToString(<PerfilEquipo {...p} />);`);

const SALAS = ['Sala 1', 'Sala <2> & "x"'];
const ALL = '__all__';
const options = (filter) => [{ value: ALL, label: 'Todas las salas' }, ...SALAS.map((s) => ({ value: s, label: s }))]
  .map((o) => ({ ...o, selected: o.value === filter }));
// Pills as the .mjs maps them: name fallback, disabled/title only for teams you cannot join.
const pill = (id, name, pressed, disabled = false, title = '') => ({ id, name, pressed, disabled, title });
const t1 = pill('t1', 'Medicina <1>', true);
const t2 = pill('t2', "O'Brien & Co", false, true, 'Equipo "lleno" <ya>');
const t3 = pill('t3', 'Equipo', false);

test('pressed, disabled and the join reason show on the right pills', () => {
  const html = view.equipo({ current: 'x', options: options(ALL), teams: [t1, t2, t3] });
  assert.match(html, /data-perfil-equipo-team="t1" aria-pressed="true"/);
  assert.match(html, /data-perfil-equipo-team="t2" aria-pressed="false" disabled/);
  assert.equal((html.match(/ disabled/g) || []).length, 1);
  assert.equal((html.match(/ title=/g) || []).length, 1);
  assert.equal((html.match(/ selected/g) || []).length, 1);
});

test('next month’s team shows on its own line', () => {
  const html = view.equipo({ current: 'Medicina <1>', next: 'Enero <A>', options: options(ALL), teams: [t1] });
  assert.match(html, /<p class="settings-acc-hint settings-acc-hint--tight settings-perfil-equipo-next">Tu equipo del próximo mes: <strong>Enero &lt;A><\/strong><\/p>/);
  assert.doesNotMatch(view.equipo({ current: 'x', options: options(ALL), teams: [t1] }), /próximo mes/);
});
