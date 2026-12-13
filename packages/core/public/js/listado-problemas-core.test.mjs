import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findLetterLineEnd,
  insertLetterLine,
  formatLabPhrase,
  appendLabToC,
} from './listado-problemas-core.mjs';

const FULL = 'TÍTULO DE PRUEBA\nA) TOS.\nB) SAT 94%.\nD) RADIOGRAFÍA.';

test('findLetterLineEnd: end of the line with that letter, or -1', () => {
  assert.equal(findLetterLineEnd('T\nA) TOS.\nB) X', 'A'), 'T\nA) TOS.'.length);
  assert.equal(findLetterLineEnd('T\n  c) x', 'C'), 'T\n  c) x'.length);
  assert.equal(findLetterLineEnd('T (GRUPO C) X', 'C'), -1);
});

test('insertLetterLine: adds the line in letter order with the cursor after it', () => {
  const end = insertLetterLine('TÍTULO', 'A');
  assert.deepEqual(end, { text: 'TÍTULO\nA) ', caret: 'TÍTULO\nA) '.length });
  const mid = insertLetterLine(FULL, 'C');
  assert.equal(mid.text, 'TÍTULO DE PRUEBA\nA) TOS.\nB) SAT 94%.\nC) \nD) RADIOGRAFÍA.');
  assert.equal(mid.text.slice(0, mid.caret), 'TÍTULO DE PRUEBA\nA) TOS.\nB) SAT 94%.\nC) ');
  assert.deepEqual(insertLetterLine('', 'A'), { text: 'A) ', caret: 3 });
  assert.equal(insertLetterLine('T\n', 'A').text, 'T\nA) ');
});

test('insertLetterLine: no second line for a letter, cursor at its end', () => {
  const r = insertLetterLine(FULL, 'B');
  assert.equal(r.text, FULL);
  assert.equal(r.text.slice(0, r.caret), 'TÍTULO DE PRUEBA\nA) TOS.\nB) SAT 94%.');
});

test('formatLabPhrase: upper case, trend only with a previous value, micro stays micro', () => {
  assert.equal(formatLabPhrase({ name: 'Leucocitos', prev: '14.2', now: '9.8', unit: 'K/μL' }), 'LEUCOCITOS DE 14.2 A 9.8 K/µL');
  assert.equal(formatLabPhrase({ name: 'Creatinina', now: '0.9', unit: 'mg/dL' }), 'CREATININA 0.9 MG/DL');
  assert.equal(formatLabPhrase({ name: 'INR', now: '1.1', unit: '' }), 'INR 1.1');
});

test('appendLabToC: makes C) when missing, then joins with a comma', () => {
  const first = appendLabToC(FULL, 'PCR 8 MG/DL');
  assert.equal(first.text, 'TÍTULO DE PRUEBA\nA) TOS.\nB) SAT 94%.\nC) PCR 8 MG/DL\nD) RADIOGRAFÍA.');
  const second = appendLabToC(first.text, 'HB 12 G/DL');
  assert.match(second.text, /\nC\) PCR 8 MG\/DL, HB 12 G\/DL\nD\)/);
  assert.equal(second.text.slice(0, second.caret).split('\n').pop(), 'C) PCR 8 MG/DL, HB 12 G/DL');
});

test('appendLabToC: keeps the period at the end of the C) line', () => {
  assert.equal(appendLabToC('T\nC) HB 12 G/DL.', 'INR 1.1').text, 'T\nC) HB 12 G/DL, INR 1.1.');
});
