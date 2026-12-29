import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHistoria, tableText, addDays, short, sentence, WINDOW_DAYS } from './historia-model.mjs';

const set = (fecha, hora, pb) => ({ id: fecha + hora, fecha, hora, parsedBySection: pb });
const base = {
  today: '2026-05-10',
  stay: { from: '2026-05-06', days: 5, exact: true },
  abx: [{ name: 'Meropenem', day: 3, from: '2026-05-08' }, { name: 'Vancomicina', day: null, from: null }],
  cultures: [{ day: '2026-05-07', organism: 'Escherichia coli', type: 'Urocultivo', state: 'final' }, { day: '2026-05-09', organism: '', type: 'Hemocultivo', state: 'pendiente' }],
  temps: new Map([['2026-05-09', 38.6], ['2026-05-10', 36.8]]),
  sets: [
    set('07/05/2026', '06:00', { QS: { Cr: 1.0 } }),
    set('07/05/2026', '18:00', { QS: { Cr: 2.4 } }),
    set('10/05/2026', '06:00', { ESC: { K: 3.1 } }),
  ],
  keys: ['Cr', 'K'],
  names: { Cr: 'Creatinina', K: 'Potasio' },
};

test('days, events, cultures, antibiotics', () => {
  const m = buildHistoria(base);
  assert.deepEqual(m.days, ['2026-05-06', '2026-05-07', '2026-05-08', '2026-05-09', '2026-05-10']);
  assert.equal(m.truncated, false);
  const by = Object.fromEntries(m.rows.map((r) => [r.label || 'x' + m.rows.indexOf(r), r]));
  assert.equal(by.Ingreso.cells[0].items[0].text, 'Ingreso');
  assert.deepEqual(by.Urocultivo.cells.find((c) => c.items).items[0], { text: 'E. coli', title: 'Urocultivo 07/05: Escherichia coli', tone: 'bad' });
  assert.equal(by.Hemocultivo.cells.find((c) => c.items).items[0].text, 'Pend.');
  assert.deepEqual(by.Antibióticos.cells.map((c) => [c.kind, c.span, c.pre]), [['empty', 1, undefined], ['abx', 4, 1]]);
  assert.equal(by.Antibióticos.cells[1].text, 'Meropenem, día 3');
  const second = m.rows.find((r) => r.cells.some((c) => c.text === 'Vancomicina'));
  assert.equal(second.label, '');
  assert.equal(second.cells[1].pre, 3);
  assert.equal(by.Temperatura.cells.find((c) => c.text === '38.6').out, true);
  assert.equal(by.Temperatura.cells.find((c) => c.text === '36.8').out, false);
});

test('labs: the later set of a day wins, red when out, K only on its day', () => {
  const m = buildHistoria(base);
  const cr = m.rows.find((r) => r.key === 'Cr').cells.find((c) => c.kind === 'val');
  assert.deepEqual([cr.text, cr.out], ['2.4', true]);
  const k = m.rows.find((r) => r.key === 'K').cells.find((c) => c.kind === 'val');
  assert.deepEqual([k.text, k.out], ['3.1', true]);
});

test('long stay shows only the last 14 days; no stay is empty', () => {
  const m = buildHistoria({ ...base, stay: { from: '2026-04-01', days: 40, exact: false } });
  assert.equal(m.days.length, WINDOW_DAYS);
  assert.equal(m.truncated, true);
  assert.equal(buildHistoria({ ...base, stay: null }).empty, true);
  assert.equal(addDays('2026-02-28', 1), '2026-03-01');
  assert.equal(short('2026-05-09'), '09/05');
});

test('nothing recorded: «Ninguno» rows and no temperature row', () => {
  const m = buildHistoria({ ...base, abx: [], cultures: [], temps: new Map(), sets: [] });
  assert.equal(m.rows.filter((r) => r.cells[0].kind === 'none').length, 2);
  assert.ok(!m.rows.some((r) => r.label === 'Temperatura'));
});

test('copy as tab-separated text', () => {
  const lines = tableText(buildHistoria(base)).split('\n');
  assert.equal(lines[0], '\t06/05\t07/05\t08/05\t09/05\t10/05');
  assert.ok(lines.every((l) => l.split('\t').length === 6));
  assert.match(lines[1], /^Ingreso\tIngreso\t/);
});

test('a short bar has room before it, so its name fits; a germ uses the empty days after it', () => {
  const m = buildHistoria({
    today: '2026-12-28', stay: { from: '2026-12-01', days: 28, exact: true }, sets: [], keys: [], names: {}, temps: new Map(),
    abx: [{ name: 'Fluconazol', day: 2, from: '2026-12-27' }],
    cultures: [{ day: '2026-12-16', type: 'Urocultivo', organism: 'Klebsiella pneumoniae', state: 'final' }],
  });
  const row = (l) => m.rows.find((r) => r.label === l).cells;
  assert.deepEqual(row('Antibióticos').map((c) => [c.kind, c.span, c.text]), [['empty', 10, undefined], ['abx', 4, 'Fluconazol, día 2']]);
  assert.equal(row('Antibióticos')[1].pre, 2);
  assert.deepEqual(row('Urocultivo').map((c) => [c.kind, c.span]), [['empty', 1], ['cx', 3], ['empty', 10]]);
  m.rows.forEach((r) => assert.equal(r.cells.reduce((n, c) => n + c.span, 0), 14));
});

test('cultures: one row per kind, repeated results once, a germ hides «Neg.»', () => {
  const cx = (day, type, organism, state = 'final') => ({ day, type, organism, state });
  const m = buildHistoria({ ...base, cultures: [
    cx('2026-05-08', 'Micobacterias', ''), cx('2026-05-08', 'Micobacterias', ''), cx('2026-05-08', 'Líquido estéril', ''),
    cx('2026-05-08', 'Líquido estéril', 'Candida albicans'), cx('2026-05-09', 'Líquido estéril', '', 'pendiente'), cx('2026-04-01', 'Urocultivo', ''),
  ] });
  const results = (label) => m.rows.find((r) => r.label === label).cells.filter((c) => c.items).map((c) => c.items.map((i) => i.text));
  assert.deepEqual(results('Cx micobacterias'), [['Neg.']]);
  assert.deepEqual(results('Cx líquido estéril'), [['C. albicans'], ['Pend.']]);
  assert.ok(!m.rows.some((r) => r.label === 'Urocultivo'));
});

test('procedures: a row under their day, «Ninguno» when empty, no row when off', () => {
  const row = (procs) => buildHistoria({ ...base, procs }).rows.find((r) => r.label === 'Procedimientos');
  const cells = row([{ id: 'p1', name: 'Paracentesis', day: '2026-05-07', time: '10:30' }]).cells;
  assert.deepEqual(cells.map((c) => c.span), [1, 3, 1]);
  assert.deepEqual(cells[1].items, [{ id: 'p1', text: 'Paracentesis', title: 'Paracentesis, 07/05 10:30' }]);
  const last = row([{ id: 'p2', name: 'BIOPSIA', day: '2026-05-10', time: '09:00' }]).cells;
  assert.deepEqual(last.map((c) => [c.span, !!c.back]), [[2, false], [3, true]]);
  assert.equal(last[1].items[0].text, 'Biopsia');
  assert.equal(row([]).cells[0].kind, 'none');
  assert.equal(row(null), undefined);
});

test('names in capitals become calm text, initials stay', () => {
  assert.equal(sentence('ANFOTERICINA B LIPOSOMAL'), 'Anfotericina B liposomal');
  assert.equal(sentence('TAC DE ABDOMEN'), 'TAC de abdomen');
  assert.equal(sentence('Paracentesis, 4 L'), 'Paracentesis, 4 L');
});
