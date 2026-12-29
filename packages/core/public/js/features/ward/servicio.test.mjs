import test from 'node:test';
import assert from 'node:assert/strict';
import { searchArchive, optionsOf, exportTsv, oldRecords, canExport, resumenTexto, expedienteTexto } from './memoria-model.mjs';
import { buildInforme, cambios, informeTsv, monthsOf, prevKey } from './informe-model.mjs';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const at = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
const rec = (o) => ({ id: o.id, patientId: o.id, nombre: 'DEMO ' + o.id, registro: 'R' + o.id, sexo: 'F', edad: 50, area: 'Sala 1', team: 'A', by: 'R2', salida: 'Alta', stay: { from: '2026-11-01', days: 8, exact: true }, dx: ['NEUMONÍA'], cultures: [], antibiotics: [], meds: '', lastLabs: {}, ...o });
const R = [
  rec({ id: '1', at: at(2026, 12, 3), dx: ['Neumonía'], cultures: [{ organism: 'E. coli' }], antibiotics: [{ name: 'Ertapenem', day: 5 }] }),
  rec({ id: '2', at: at(2026, 12, 9), salida: 'Defunción', area: 'Sala 2', stay: { from: '2026-12-01', days: 10, exact: false }, dx: ['neumonía', 'Sepsis'] }),
  rec({ id: '3', at: at(2026, 11, 20), salida: 'Traslado', stay: null, cultures: [{ organism: 'E. coli' }, { organism: 'E. coli' }, { organism: '' }] }),
  rec({ id: '4', at: at(2024, 6, 1) }),
];
const NOW = at(2026, 12, 28);

test('search: accents ignored, all words must match, filters', () => {
  assert.deepEqual(searchArchive(R, { q: 'neumonia ertapenem', months: 0 }).map((r) => r.id), ['1']);
  assert.deepEqual(searchArchive(R, { q: 'NEUMONIA', months: 0 }).map((r) => r.id), ['2', '1', '3', '4']);
  assert.deepEqual(searchArchive(R, { q: 'neumonia zzz', months: 0 }), []);
  assert.deepEqual(searchArchive(R, { germ: 'E. coli', months: 0 }).map((r) => r.id), ['1', '3']);
  assert.deepEqual(searchArchive(R, { med: 'Ertapenem', area: 'Sala 1', months: 0 }).map((r) => r.id), ['1']);
  assert.deepEqual(searchArchive(R, { months: 1, now: NOW }).map((r) => r.id), ['2', '1'], 'this month');
  assert.deepEqual(searchArchive(R, { months: 6, now: NOW }).map((r) => r.id), ['2', '1', '3']);
  assert.deepEqual(optionsOf(R), { areas: ['Sala 1', 'Sala 2'], germs: ['E. coli'], meds: ['Ertapenem'] });
});

test('export has no name, no registro and no exact date', () => {
  const out = exportTsv(R.slice(0, 2));
  R.slice(0, 2).forEach((r) => { assert.ok(!out.includes(r.nombre)); assert.ok(!out.includes(r.registro)); });
  assert.ok(out.includes('2026-12') && !/2026-12-0|\d{1,2} dic/.test(out), 'month only');
  assert.equal(out.split('\n')[0].split('\t').length, out.split('\n')[1].split('\t').length);
  assert.ok(!out.split('\n')[0].includes('Paciente') && !out.split('\n')[0].includes('Registro'));
});

test('who may export; old records', () => {
  const rules = { effectiveClinicalRank: (u) => (u && u.rank) || 'R1', hasProgramAdminPrivileges: (u) => !!u && u.rank === 'Admin' };
  assert.equal(canExport({ rank: 'R2' }, rules), false);
  assert.equal(canExport(null, rules), false);
  assert.equal(canExport({ rank: 'R4' }, rules), true);
  assert.equal(canExport({ rank: 'Admin' }, rules), true);
  assert.deepEqual(oldRecords(R, NOW), [], 'due only from 1 March on');
  assert.deepEqual(oldRecords(R, new Date(2027, 2, 1).getTime()).map((r) => r.id), ['4']);
  assert.deepEqual(oldRecords(R, new Date(2027, 1, 28).getTime()), []);
});

test('informe: counts, mean stay, top lists, change only with a previous month', () => {
  const dec = buildInforme(R, '2026-12');
  assert.equal(dec.altas, 1); assert.equal(dec.defunciones, 1); assert.equal(dec.traslados, 0);
  assert.equal(dec.estancia, 9);
  assert.deepEqual(dec.dx[0], ['NEUMONÍA', 2]);
  assert.deepEqual(dec.germs, [['E. coli', 1]]);
  assert.equal(dec.ingresos, null, 'no real admission date in December');
  assert.equal(buildInforme(R, '2026-11').ingresos, 2, 'counted by admission month');
  assert.equal(buildInforme([rec({ id: '9', at: at(2026, 12, 1), stay: { from: '2026-12-01', days: 3, exact: true } })], '2026-12').ingresos, 1);
  assert.deepEqual(dec.areas, [['Sala 1', 1, 0, 0], ['Sala 2', 0, 0, 1]]);
  assert.equal(cambios(R, '2026-11'), null, 'October has no data');
  assert.equal(cambios(R, '2026-12').traslados, -1);
  assert.deepEqual(monthsOf(R), ['2026-12', '2026-11', '2024-06']);
  assert.equal(prevKey('2026-01'), '2025-12');
  assert.ok(informeTsv(dec).startsWith('Mes\tdiciembre 2026\nAltas\t1'));
});

test('summary text and saved chart text', () => {
  const r = rec({ id: '5', at: NOW, lastLabs: { K: { value: 4.1, day: 'x' } } });
  const t = resumenTexto(r, (k) => (k === 'K' ? 3.9 : null), { K: 'Potasio' });
  assert.match(t, /Potasio 4\.1 \(ahora 3\.9\)/);
  assert.match(expedienteTexto({ notes: { estado: 'FIEBRE' }, labHistory: [{ fecha: '1/1/2026', hora: '10:00', sourceText: 'K 4' }], todos: [{ text: 'cultivo' }] }), /FIEBRE[^]*K 4[^]*cultivo/);
});

const api = {
  dbWardDocsList: async () => ({ ok: true, rows: [] }),
  dbWardDocsPut: async () => ({ ok: true }),
};
const view = await loadJsx(import.meta.url, `import Page from './servicio.jsx';
  import { RecordView } from './archivo-view.jsx';
  import { SalidaDialog } from './salida-dialog.jsx';
  import { putDoc } from './store.mjs';
  export const html = () => renderToString(<Page />);
  export const rec = (r) => renderToString(<RecordView r={r} keys={[['K', 'Potasio']]} nowOf={() => 3.9} />);
  export const salida = () => renderToString(<SalidaDialog title="¿Eliminar a X?" many={false} onDone={() => {}} />);
  export const fill = (r) => putDoc('archivo', r.id, r);`);

test('servicio renders empty with the honest sentence', () => {
  const html = view.html();
  assert.match(html, /Memoria/); assert.match(html, /Informe/);
  assert.match(html, /Todavía no hay nadie\. Solo pacientes que salieron de esta computadora/);
});

test('servicio renders full: table, no export button for a non-R4', async () => {
  globalThis.window = { electronAPI: api };
  await view.fill(R[0]); await view.fill(R[1]);
  delete globalThis.window;
  const html = view.html();
  assert.match(html, /DEMO 1/); assert.match(html, /2 pacientes coinciden/);
  assert.ok(!html.includes('Exportar sin nombres'), 'no user: no export');
  assert.ok(!html.includes('Descargar respaldo'));
});

test('record view and exit dialog render', () => {
  const html = view.rec(R[0]);
  assert.match(html, /Ertapenem/); assert.match(html, /Neumonía/);
  const d = view.salida();
  ['Alta', 'Traslado', 'Defunción', 'Registro equivocado', '¿Por qué sale?'].forEach((w) => assert.ok(d.includes(w), w));
  assert.match(d, /<button[^>]*disabled[^>]*data-salida-ok|data-salida-ok[^>]*disabled/, 'Eliminar starts disabled');
});
