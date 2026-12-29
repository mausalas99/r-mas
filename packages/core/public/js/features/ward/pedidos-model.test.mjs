import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, orderId, splitId, toggleLab, addOtro, removeOtro, mergeOrders, arrived, copyText, oldIds, wardPatients, studiesText,
} from './pedidos-model.mjs';

test('addDays crosses month and year', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('order id splits back, even when the patient id has a colon', () => {
  assert.deepEqual(splitId(orderId('2026-12-29', 'a:b')), { day: '2026-12-29', patientId: 'a:b' });
});

test('toggle keeps study order and returns null when empty', () => {
  let b = toggleLab(null, 'QS', 1);
  b = toggleLab(b, 'BH', 2);
  assert.deepEqual(b.labs, ['BH', 'QS']);
  b = toggleLab(b, 'BH', 3);
  assert.deepEqual(b.labs, ['QS']);
  assert.equal(toggleLab(b, 'QS'), null);
});

test('free text: trims, no duplicates, no blank', () => {
  let b = addOtro(null, '  USG renal ');
  assert.deepEqual(b.otros, ['USG renal']);
  assert.deepEqual(addOtro(b, 'USG renal').otros, ['USG renal']);
  assert.equal(addOtro(null, '   '), null);
  assert.equal(removeOtro(b, 0), null);
});

test('repeat adds to tomorrow and keeps marks already made', () => {
  const today = { labs: ['BH', 'QS'], otros: ['Eco'] };
  const tomorrow = { labs: ['TP'], otros: ['USG'] };
  const m = mergeOrders(today, tomorrow);
  assert.deepEqual(m.labs, ['BH', 'QS', 'TP']);
  assert.deepEqual(m.otros, ['USG', 'Eco']);
  assert.equal(mergeOrders(m, m), null);
  assert.equal(mergeOrders(null, tomorrow), null);
  assert.deepEqual(mergeOrders(today, null).labs, ['BH', 'QS']);
});

test('arrived matches the section tag at the start of a row', () => {
  const sets = [['BH\tHb 9', 'GASES\tpH 7.3'], ['PFHs\tAlb 3', 'ESC\tNa 140'], ['COAG\tTP 12']];
  for (const s of ['BH', 'PFH', 'ES', 'TP', 'Gaso']) assert.equal(arrived(sets, s), true, s);
  assert.equal(arrived(sets, 'QS'), false);
  assert.equal(arrived([['QS\tBH 1 Glu 90']], 'BH'), false);
  assert.equal(arrived([], 'BH'), false);
});

test('copy text is tab separated and skips patients without orders', () => {
  const t = copyText([
    { cuarto: '312', nombre: 'DEMO UNO', body: { labs: ['QS', 'BH'], otros: ['USG renal'] } },
    { cuarto: '313', nombre: 'DEMO DOS', body: null },
  ]);
  assert.equal(t, '312\tDEMO UNO\tBH, QS, USG renal');
  assert.equal(studiesText(null), '');
});

test('old records: only those more than 14 days back', () => {
  const list = [{ id: '2026-12-13:a' }, { id: '2026-12-14:b' }, { id: '2026-12-29:c' }];
  assert.deepEqual(oldIds(list, '2026-12-28'), ['2026-12-13:a']);
});

test('patients: archived left out, bed order', () => {
  const r = wardPatients([{ id: 'b', cuarto: '320', cama: '1', nombre: 'B' }, { id: 'x', archived: true }, { id: 'a', cuarto: '312', cama: '1', nombre: 'A' }]);
  assert.deepEqual(r.map((p) => p.id), ['a', 'b']);
});
