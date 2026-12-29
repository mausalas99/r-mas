import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';
import { autoValues, fillPlan, leftMessage, unknownTags, tagMessage, pieces, wordName } from './documentos-model.mjs';
import { buildEgreso } from './egreso-model.mjs';

var view = await loadJsx(import.meta.url, `import { DocList, FormView, NewFormView, EgresoView, EgresoSources } from './documentos.jsx';
  import Documentos from './documentos.jsx';
  import { SOURCES } from './egreso-model.mjs';
  export var list = (forms, sel) => renderToString(<DocList forms={forms} sel={sel} onPick={() => {}} />);
  export var form = (p) => renderToString(<FormView {...p} onOwn={() => {}} />);
  export var neu = (p) => renderToString(<NewFormView {...p} />);
  export var egreso = (p) => renderToString(<div><EgresoSources sources={SOURCES} cut={p.draft.cut || {}} onToggle={() => {}} /><EgresoView {...p} onDraft={() => {}} /></div>);
  export var page = () => renderToString(<Documentos patientId="nadie" />);`);

var auto = autoValues({ patient: { nombre: 'DEMO UNO', registro: '9', edad: 61, sexo: 'F', cuarto: '4', cama: '12' }, dx: ['Neumonía', 'DM2'], cr: { value: 1.4, day: '2026-12-27' }, hb: null, plt: null, medico: '', day: '2026-12-28' });
var parsed = { text: 'Paciente: {{nombre}}, {{edad}} años\nCr {{creatinina}} Hb {{hemoglobina}}\nEstudio: {{estudio}}' };
var formBody = { name: 'Solicitud de imagen', tags: ['nombre', 'edad', 'creatinina', 'hemoglobina', 'estudio'] };

test('model: what R+ knows, what is missing', () => {
  assert.equal(auto.sexo, 'femenino');
  assert.equal(auto.fecha, '28/12/2026');
  assert.equal(auto.diagnostico, 'Neumonía; DM2');
  assert.equal(auto.hemoglobina, '');
  var plan = fillPlan(formBody.tags, auto, { estudio: ' TAC ' });
  assert.deepEqual(plan.missing, ['hemoglobina']);
  assert.equal(plan.values.estudio, 'TAC');
  assert.equal(leftMessage(0), 'No falta nada.');
  assert.equal(leftMessage(1), 'Falta 1 dato por escribir.');
  assert.equal(leftMessage(3), 'Faltan 3 datos por escribir.');
  assert.deepEqual(unknownTags(['nombre', 'peso']), ['peso']);
  assert.match(tagMessage(['peso']), /\{\{peso\}\}/);
  assert.deepEqual(pieces('a {{ x }} b'), [{ text: 'a ' }, { tag: 'x' }, { text: ' b' }]);
  assert.equal(wordName('Solicitud de imagen', 'DEMO UNO', '2026-12-28'), 'Solicitud_de_imagen_DEMO_UNO_2026-12-28.docx');
});

test('form view: green for known, input for missing', () => {
  var html = view.form({ form: formBody, parsed, auto, own: {} });
  assert.match(html, /<mark>DEMO UNO<\/mark>/);
  assert.match(html, /<mark>1\.4<\/mark>/);
  assert.match(html, /data-key="hemoglobina"[^>]*placeholder="sin dato en R\+"/);
  assert.match(html, /data-key="estudio"[^>]*placeholder="estudio"/);
});

test('list: no forms, and with forms', () => {
  var none = view.list([], 'egreso');
  assert.match(none, /Resumen de egreso/);
  assert.match(none, /Aún no hay formatos/);
  assert.match(none, /Agregar formato/);
  var some = view.list([{ id: 'a', body: { name: 'Mi formato' } }], 'a');
  assert.match(some, /data-form="a" aria-current="true"|aria-current="true"[^>]*data-form="a"/);
});

test('new form: unknown tag is named and saving is blocked', () => {
  var html = view.neu({ name: 'Mi formato', file: { tags: ['nombre', 'peso'] }, error: '' });
  assert.match(html, /R\+ no conoce: \{\{peso\}\}/);
  assert.match(html, /disabled/);
  assert.match(html, /\{\{creatinina\}\}/);
  var ok = view.neu({ name: 'Mi formato', file: { tags: ['nombre'] }, error: '' });
  assert.doesNotMatch(ok, /disabled/);
  assert.match(view.neu({ name: '', file: null, error: 'Ese Word tiene macros.' }), /macros/);
});

test('egreso view: busy patient and empty patient', () => {
  var busy = buildEgreso({ patient: { nombre: 'DEMO UNO', edad: 61, registro: '9' }, today: '2026-12-28', ingreso: '2026-12-20', days: 9, dx: ['Neumonía'], abx: [], cx: [], labRows: [['Creatinina', '1.1', '2.4', '1.3']], rx: 'Paracetamol', cita: '2027-01-05', cut: {} });
  var html = view.egreso({ egreso: busy, draft: { cita: '2027-01-05' }, rx: 'Paracetamol', exact: true, guess: '' });
  assert.match(html, /<th>Máximo<\/th>/);
  assert.match(html, /No falta nada/);
  assert.doesNotMatch(html, /Confírmala/);
  var empty = buildEgreso({ patient: null, today: '2026-12-28', ingreso: '', days: null, dx: [], abx: [], cx: [], labRows: [], rx: '', cita: '', cut: { evo: true } });
  var h2 = view.egreso({ egreso: empty, draft: { cut: { evo: true } }, rx: '', exact: false, guess: '2026-12-22' });
  assert.match(h2, /Vio datos desde el 22\/12\/2026/);
  assert.match(h2, /type="date"/);
  assert.match(h2, /Faltan la fecha de ingreso/);
  assert.doesNotMatch(h2, /Evolución<\/h4>/);
});

test('page renders for a patient that does not exist', () => {
  var html = view.page();
  assert.match(html, /Resumen clínico de egreso/);
  assert.match(html, /Sin diagnósticos en R\+/);
});
