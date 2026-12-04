/**
 * Invariants of SOME header extraction (fast-check, synthetic headers).
 *  - fecha/hora written in the header come back exactly (12h AM/PM -> 24h)
 *  - CRLF and surrounding noise do not change the result
 *  - total on arbitrary text; looksLikeSomeLabReport needs Expediente + Nombre
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { extractLabReportFechaDMY, extractLabReportHora, looksLikeSomeLabReport } from './labs-report-refs.mjs';

const cfg = { seed: 20261203, numRuns: Number(process.env.FC_RUNS || 1500) };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n) => String(n).padStart(2, '0');
const when = fc.record({ d: fc.integer({ min: 1, max: 28 }), m: fc.integer({ min: 0, max: 11 }), y: fc.integer({ min: 2000, max: 2099 }), h: fc.integer({ min: 0, max: 23 }), mi: fc.integer({ min: 0, max: 59 }), ap: fc.boolean() });
const header = (w, nl = '\n') => {
  const h12 = w.h % 12 || 12;
  const time = w.ap ? `${h12}:${pad(w.mi)}${w.h < 12 ? 'AM' : 'PM'}` : `${pad(w.h)}:${pad(w.mi)}`;
  return `Expediente:\t9000095-7\tSolicitud:\t1${nl}Nombre:\tDEMO\tFecha Registro:\t${MON[w.m]} ${w.d} ${w.y} ${time}${nl}Sexo:\tM${nl}`;
};

test('INV fecha written in header comes back as dd/mm/yyyy', () => {
  fc.assert(fc.property(when, (w) => assert.equal(extractLabReportFechaDMY(header(w)), `${pad(w.d)}/${pad(w.m + 1)}/${w.y}`)), cfg);
});

test('INV hora written in header comes back as 24h HH:MM (AM/PM converted)', () => {
  fc.assert(fc.property(when, (w) => assert.equal(extractLabReportHora(header(w)), `${pad(w.h)}:${pad(w.mi)}`)), cfg);
});

test('INV CRLF and trailing noise do not change fecha/hora', () => {
  fc.assert(fc.property(when, fc.string({ maxLength: 40 }), (w, noise) => {
    const a = header(w) + noise, b = header(w, '\r\n') + noise;
    assert.equal(extractLabReportFechaDMY(b), extractLabReportFechaDMY(a));
    assert.equal(extractLabReportHora(b), extractLabReportHora(a));
  }), cfg);
});

test('INV a generated SOME header looks like a SOME report; removing Expediente or Nombre breaks it', () => {
  fc.assert(fc.property(when, (w) => {
    const t = header(w);
    assert.equal(looksLikeSomeLabReport(t), true);
    assert.equal(looksLikeSomeLabReport(t.replace('Expediente', 'Exp')), false);
    assert.equal(looksLikeSomeLabReport(t.replace('Nombre', 'Nom')), false);
  }), cfg);
});

test('INV total on arbitrary input; hora is "" or in range; fecha is "" or dd/mm/yyyy-shaped', () => {
  fc.assert(fc.property(fc.oneof(fc.string(), fc.constant(null), fc.integer()), (x) => {
    assert.match(extractLabReportHora(x), /^(([01]\d|2[0-3]):[0-5]\d)?$/);
    assert.match(extractLabReportFechaDMY(x), /^(\d{2}\/\d{2}\/\d{2,4})?$/);
    assert.equal(typeof looksLikeSomeLabReport(x), 'boolean');
  }), cfg);
});
