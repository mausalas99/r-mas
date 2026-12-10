// The report states the year («Fecha Registro»). Invented text, no patient fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractLabReportFechaDMY } from './labs-report-refs.mjs';
import { parseCultivo_ } from './labs-cultivo.mjs';
import { completePartialFechaForCultivo } from './cultivo-block-core.mjs';
import { normalizeLabHistoryPatientSets } from './storage/storage-lab.mjs';
import { filterRoomStateLabSidecarsForMobile } from '../../cloud/sync-worker/src/mobile-lab-window.js';

const report = (registro, body = '') => 'Fecha Registro:\t' + registro + '\n' + body;
const jan2 = report('Jan 2 2027 12:09PM');
const dec31 = report('Dec 31 2026 11:50PM');
const set = (fecha, sourceText) => ({ id: 's-' + fecha, fecha, sourceText, resLabs: ['QS\tCr 1.0'] });
const loaded = (s) => normalizeLabHistoryPatientSets([s])[0].fecha;
const culture = (text) => parseCultivo_(text, text.replace(/\s+/g, ' '));

test('the report header gives a full date', () => {
  assert.equal(extractLabReportFechaDMY(jan2), '02/01/2027');
  assert.equal(extractLabReportFechaDMY(dec31), '31/12/2026');
});

test('a stored dd/mm takes its year from the stored report, not the clock', () => {
  assert.equal(loaded(set('30/12', jan2)), '30/12/2026');
  assert.equal(loaded(set('02/01', jan2)), '02/01/2027');
  assert.equal(loaded(set('31/12', dec31)), '31/12/2026');
  // Two reports in one set: the latest one is the limit.
  assert.equal(loaded(set('01/01', dec31 + '\n---\n' + jan2)), '01/01/2027');
});

test('with no Fecha Registro the stored date is left as it was', () => {
  assert.equal(loaded(set('05/01', 'no header here')), '05/01');
  assert.equal(loaded(set('05/01', undefined)), '05/01');
});

test('culture partial date is set against the report date', () => {
  assert.equal(completePartialFechaForCultivo('30/12', set('02/01/2027', jan2)), '30/12/2026');
  // Merged set filed on 31/12 that also holds the 2 January report.
  assert.equal(completePartialFechaForCultivo('01/01', set('31/12/2026', dec31 + jan2)), '01/01/2027');
});

test('culture header keeps the year only when dd/mm alone would be read wrong', () => {
  const body = 'UROCULTIVO\nSIN CRECIMIENTO\n';
  assert.match(culture(report('Jan 2 2027 8:00AM', body + 'Toma 30/12/2026')), / 30\/12: /);
  assert.match(culture(report('Dec 30 2026 8:00AM', body + 'Reporte 03/01/2027')), / 03\/01\/2027: /);
});

test('phone lab window in the Worker reads dd/mm against the report date', () => {
  const state = {
    labSidecars: {
      p1: { old: set('05/01', report('Jan 5 2026 8:00AM')), fresh: set('30/12', jan2) },
    },
  };
  const kept = filterRoomStateLabSidecarsForMobile(state, new Date(2027, 0, 1, 12)).labSidecars.p1;
  assert.deepEqual(Object.keys(kept), ['fresh']);
  assert.deepEqual(filterRoomStateLabSidecarsForMobile(state, new Date(2027, 0, 6, 12)).labSidecars, {});
});
