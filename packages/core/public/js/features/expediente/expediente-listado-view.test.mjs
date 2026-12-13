import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';
import { SCENARIOS } from './expediente-listado-view-scenarios.mjs';

const view = await loadJsx(import.meta.url, `import { ListadoForm } from './expediente-listado-view.jsx';
  export const form = (props) => renderToString(<ListadoForm {...props} />);`);

// Mirrors getMedicosForListado: a non-blank override wins over the profile template.

// The signature block is the one-line summary of W-12 now; its own test is below.

test('the AI prompt button follows the profile preference', () => {
  const s = SCENARIOS.full;
  const props = { patient: s.patient, lst: s.lst, medicos: {} };
  assert.match(view.form({ ...props, hideAiPrompt: false }), /copyListadoProblemasAiPrompt/);
  assert.doesNotMatch(view.form({ ...props, hideAiPrompt: true }), /copyListadoProblemasAiPrompt/);
});

test('W-12: listado shows the printed signers on one line', () => {
  const s = SCENARIOS.full;
  const tpl = { profesor: 'Dra. Demo Profesora', r4: '', r2: 'Dr. Demo R2' };
  const html = view.form({ patient: s.patient, lst: s.lst, medicos: tpl, profile: tpl });
  assert.match(html, /Firma · desde Mi perfil<\/h4><span class="fit-sign-names">Dra. Demo Profesora · Dr. Demo R2</);
});

test('listado says the date is optional and names the next-problem key', () => {
  const s = SCENARIOS.full;
  const html = view.form({ patient: s.patient, lst: s.lst, medicos: {} });
  assert.match(html, /Fecha del problema \(opcional\) · ⇧↩ siguiente problema/);
});

test('2A/8A: letter pills on active problems; today labs list or an empty state', () => {
  const s = SCENARIOS.full;
  const props = { patient: s.patient, lst: s.lst, medicos: {} };
  const empty = view.form(props);
  assert.equal(empty.match(/>\+ C\)</g).length, s.lst.activos.length);
  assert.match(empty, /disabled[^>]*>Traer labs de hoy</);
  const full = view.form({ ...props, labs: [{ key: 'QS.Cr', name: 'Creatinina', vs: '12/12', phrase: 'CREATININA DE 1.4 A 0.9 MG/DL' }] });
  assert.match(full, /CREATININA DE 1\.4 A 0\.9 MG\/DL[\s\S]*aria-label="Insertar Creatinina"/);
});
