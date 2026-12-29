import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { buildEgreso, egresoText, labTable, events, missingMessage } from './egreso-model.mjs';
import { egresoDocx } from './egreso-docx.mjs';
import { readDocx } from './docx-formato.mjs';

var base = {
  patient: { nombre: 'DEMO UNO <A>', edad: 61, registro: '123' }, today: '2026-12-28', ingreso: '2026-12-20', days: 9,
  dx: ['Neumonía', 'DM2'], abx: [{ name: 'Ceftriaxona', label: 'Ceftriaxona 1 g', day: 3, from: '2026-12-26' }],
  cx: [{ type: 'Hemocultivo', day: '2026-12-21', state: 'final', organism: 'E. coli', resistance: 'BLEE' }],
  labRows: labTable([{ v: 1.1 }, { v: 2.4 }, { v: 1.3 }], [['Cr', 'Creatinina'], ['K', 'Potasio']], (s, k) => (k === 'Cr' ? s.v : null)),
  rx: 'Paracetamol 500 mg, vía oral, cada 8 horas', cita: '2027-01-05', cut: {},
};

test('lab table: first, highest, last; keys with no values are left out', () => {
  assert.deepEqual(base.labRows, [['Creatinina', '1.1', '2.4', '1.3']]);
});

test('busy patient: all sections, nothing missing, text and Word agree', async () => {
  var e = buildEgreso(base);
  assert.deepEqual(e.missing, []);
  assert.deepEqual(e.sections.map((s) => s.key), ['dx', 'evo', 'abx', 'cx', 'lab', 'rx']);
  assert.match(e.head[1], /Ingreso: 20\/12\/2026\. Egreso: 28\/12\/2026\. 9 días/);
  var text = egresoText(e);
  assert.match(text, /Creatinina: 1\.1 \/ 2\.4 \/ 1\.3/);
  assert.match(text, /Cita de control: 05\/01\/2027/);
  var docx = await egresoDocx(e);
  var zip = await JSZip.loadAsync(docx);
  var xml = await zip.files['word/document.xml'].async('string');
  assert.ok(xml.includes('DEMO UNO &lt;A&gt;'));
  var back = await readDocx(docx);
  assert.match(back.text, /Neumonía/);
  assert.match(back.text, /E\. coli/);
});

test('empty patient: honest empty lines and a list of what is missing', () => {
  var e = buildEgreso({ ...base, patient: null, ingreso: '', days: null, dx: [], abx: [], cx: [], labRows: [], rx: '', cita: '' });
  assert.equal(e.missing.length, 3);
  assert.match(missingMessage(e.missing), /^Faltan la fecha de ingreso, la cita de control, la receta de egreso\.$/);
  assert.match(e.head[1], /Ingreso: falta/);
  var lines = e.sections.flatMap((s) => s.lines);
  assert.ok(lines.includes('Sin antibióticos activos en R+.') && lines.includes('Sin laboratorios en R+.') && lines.includes('Sin eventos en R+.'));
});

test('a section that is switched off is gone, and its data is not asked for', () => {
  var e = buildEgreso({ ...base, rx: '', cut: { rx: true, lab: true } });
  assert.ok(!e.sections.some((s) => s.key === 'rx' || s.key === 'lab'));
  assert.deepEqual(e.missing, []);
});

test('events: newest first', () => {
  var ev = events({ ingreso: '2026-12-20', dx: ['Neumonía'], abx: base.abx, cx: base.cx });
  assert.deepEqual(ev, ['26/12/2026. Inicia Ceftriaxona.', '21/12/2026. Resultado de hemocultivo: E. coli.', '20/12/2026. Ingresa por neumonía.']);
});
