/**
 * A number in free text (a comment, an order, a note) is not a lab result.
 * Before the fix «repetir potasio en 6 horas» gave «K 6*»: the reader took the
 * first number after the word POTASIO anywhere in the paste. Synthetic text only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { procesarLabs } from './labs.js';

const H =
  'Expediente:\t9000095-7\tSolicitud:\t2605110244\n' +
  'Nombre:\tDEMO PROPIEDAD\tFecha Registro:\tApr 11 2026 9:42AM\n' +
  'Sexo:\tMASCULINO\tUbicación:\tSERVICIO DEMO\n' +
  'Edad:\t67\tMedico:\tSERVICIO DEMO\n\n';
const T = 'Estudio\t\tResultado\tUnidades\tValor de Referencia\n';
const BH = 'HEMATOLOGIA\nBIOMETRIA HEMATICA\n' + T + 'LEUCOCITOS\t*\t7.5\t10^3/uL\t4.5 - 11.0\n';
const NA = 'QUIMICA CLINICA\nSODIO\n' + T + 'SODIO\t*\t138\tmmol/L\t135 - 145\n';
const K4 = 'POTASIO\n' + T + 'POTASIO\t*\t4.0\tmmol/L\t3.6 - 5.0\n';

/** Value of `label` in the parsed output («K 6*» → '6*'), or null. */
function valueOf(texto, label) {
  const joined = procesarLabs(texto).resLabs.join('\n');
  const m = joined.match(new RegExp('(?:^|[\\s\\t])' + label + ' (\\S+)'));
  return m ? m[1] : null;
}

const NOT_A_RESULT = [
  ['potasio en 6 horas (comment line)', BH + 'Comentario: repetir potasio en 6 horas\n', 'K'],
  ['potasio en 6 horas (OBSERVACIONES row, uppercase)', NA + 'OBSERVACIONES\t*\tREPETIR POTASIO EN 6 HORAS\t&\n', 'K'],
  ['glucosa en 8 horas', NA + 'Comentario: control de glucosa en 8 horas\n', 'Glu'],
  ['ayuno de 12 horas', NA + 'Nota: glucosa tomada con ayuno de 12 horas\n', 'Glu'],
  ['creatinina en 2 días', NA + 'Comentario: repetir creatinina en 2 días\n', 'Cr'],
  ['a date', BH + 'Nota: sodio repetido el 12/12/2026\n', 'Na'],
  ['a dose in mEq', BH + 'Indicación: reponer potasio 40 mEq IV\n', 'K'],
  ['a dose in g', BH + 'Indicación: magnesio 2 g IV cada 8 horas\n', 'Mg'],
  ['a bed number', BH + 'Potasio crítico reportado a cama 12\n', 'K'],
  ['a phone extension', NA + 'Hemoglobina baja, avisar a ext 4521\n', 'Hb'],
];

for (const [name, body, label] of NOT_A_RESULT) {
  test(`a number in free text is not a result: ${name}`, () => {
    assert.equal(valueOf(H + body, label), null);
  });
}

test('a comment on the same line as a true result keeps the result', () => {
  const body = NA + K4.replace('3.6 - 5.0\n', '3.6 - 5.0\tRepetir en 6 horas\n');
  assert.equal(valueOf(H + body, 'K'), '4');
});

test('a comment before the true result does not hide or replace it', () => {
  assert.equal(valueOf(H + 'Comentario: repetir potasio en 6 horas\n' + NA + K4, 'K'), '4');
});

test('true results still parse', () => {
  assert.equal(valueOf(H + NA + K4, 'K'), '4');
  assert.equal(valueOf(H + NA + K4, 'Na'), '138');
});

// A high/low flag letter after the value (other lab layouts) is not «horas».
const FLAG_AFTER = [
  ['POTASIO', 'K', '5.8', 'H', 'mmol/L', '3.5 - 5.1'],
  ['SODIO', 'Na', '128', 'L', 'mmol/L', '135 - 145'],
  ['GLUCOSA EN SANGRE', 'Glu', '210', 'H', 'mg/dL', '70 - 100'],
];
for (const [row, label, value, flag, unit, ref] of FLAG_AFTER) {
  test(`a true result followed by flag ${flag} still parses: ${row}`, () => {
    const body = 'QUIMICA CLINICA\n' + row + '\n' + T;
    assert.match(valueOf(H + body + `${row}\t${value} ${flag}\t${unit}\t${ref}\n`, label) || '', new RegExp('^' + value));
    assert.match(valueOf(H + body + `${row} ${value} ${flag} ${ref}\n`, label) || '', new RegExp('^' + value));
  });
}

test('a true result right after the «GLUCOSA EN» label still parses', () => {
  const body = 'QUIMICA CLINICA\nGLUCOSA EN SUERO\n' + T + 'GLUCOSA EN SUERO\t*\t95\tmg/dL\t70 - 100\n';
  assert.equal(valueOf(H + body, 'Glu'), '95');
});
