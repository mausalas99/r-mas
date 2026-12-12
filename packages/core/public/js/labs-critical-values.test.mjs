import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasCriticalLabValue, isCriticalLabValue } from './labs-critical-values.mjs';

describe('labs-critical-values', () => {
  it('sin sets: false', () => {
    assert.equal(hasCriticalLabValue([]), false);
  });

  it('K normal: false', () => {
    var sets = [{ fecha: '01/01/2026', parsedBySection: { ESC: { K: 4.0 } } }];
    assert.equal(hasCriticalLabValue(sets), false);
  });

  it('K crítico bajo: true', () => {
    var sets = [{ fecha: '01/01/2026', parsedBySection: { ESC: { K: 2.1 } } }];
    assert.equal(hasCriticalLabValue(sets), true);
  });

  it('usa solo el set más reciente', () => {
    var sets = [
      { fecha: '01/01/2026', parsedBySection: { ESC: { K: 2.1 } } },
      { fecha: '02/01/2026', parsedBySection: { ESC: { K: 4.0 } } },
    ];
    assert.equal(hasCriticalLabValue(sets), false);
  });

  it('HCO3 crítico alto: true', () => {
    var sets = [{ fecha: '01/01/2026', parsedBySection: { GASES: { Bica: 42 } } }];
    assert.equal(hasCriticalLabValue(sets), true);
  });
  it('blastos / promielocitos > 0 are critical, 0 is not', () => {
    assert.equal(isCriticalLabValue('Blast', '3%*'), true);
    assert.equal(isCriticalLabValue('Prom', '1'), true);
    assert.equal(isCriticalLabValue('Blast', '0%'), false);
  });

  it('isCriticalLabValue: label + shown value, Plt in miles or units', () => {
    assert.equal(isCriticalLabValue('K', '6.8'), true);
    assert.equal(isCriticalLabValue('K', '5.5'), false);
    assert.equal(isCriticalLabValue('Plt', '15'), true);
    assert.equal(isCriticalLabValue('Plt', '248000'), false);
    assert.equal(isCriticalLabValue('Hto', '20'), false);
  });

  /*
   * Panic thresholds, hand-copied from the hospital table — NOT read from the module, so a
   * changed constant fails here. Each row: the limit itself (not critical), one step past it
   * (critical). Change a row only together with the clinical source.
   */
  var THRESHOLDS = [
    // [section, field, label as printed, limit, just past, direction]
    ['ESC', 'K', 'K', '2.5', '2.4', 'low'],
    ['ESC', 'K', 'K', '6.5', '6.6', 'high'],
    ['ESC', 'Na', 'Na', '120', '119', 'low'],
    ['ESC', 'Na', 'Na', '160', '161', 'high'],
    ['QS', 'Glu', 'Glu', '40', '39', 'low'],
    ['QS', 'Glu', 'Glu', '500', '501', 'high'],
    ['BH', 'Hb', 'Hb', '7', '6.9', 'low'],
    ['BH', 'Plt', 'Plt', '20000', '19999', 'low'],
    ['BH', 'Plt', 'Plt', '20', '19', 'low'], // printed in miles
    ['BH', 'Blastos', 'Blast', '0', '1', 'high'],
    ['BH', 'Promielo', 'Prom', '0', '1', 'high'],
    ['QS', 'Cr', 'Cr', '4', '4.1', 'high'],
    ['GASES', 'pH', 'pH', '7.2', '7.19', 'low'],
    ['GASES', 'pH', 'pH', '7.6', '7.61', 'high'],
    ['GASES', 'Bica', 'Bica', '10', '9.9', 'low'],
    ['GASES', 'Bica', 'Bica', '40', '40.1', 'high'],
  ];

  function setWith(section, field, value) {
    var pb = {};
    pb[section] = {};
    pb[section][field] = value;
    return [{ fecha: '01/01/2026', parsedBySection: pb }];
  }

  THRESHOLDS.forEach(function (t) {
    var section = t[0], field = t[1], label = t[2], limit = t[3], past = t[4], dir = t[5];
    it('umbral ' + label + ' ' + dir + ' ' + limit + ': el límite no es crítico, ' + past + ' sí', () => {
      assert.equal(isCriticalLabValue(label, limit), false, label + ' ' + limit + ' (shown value)');
      assert.equal(isCriticalLabValue(label, past), true, label + ' ' + past + ' (shown value)');
      assert.equal(hasCriticalLabValue(setWith(section, field, Number(limit))), false, field + ' ' + limit + ' (lab set)');
      assert.equal(hasCriticalLabValue(setWith(section, field, Number(past))), true, field + ' ' + past + ' (lab set)');
    });
  });

  it('valores normales de cada analito no son críticos', () => {
    var normal = { K: '4.1', Na: '139', Glu: '96', Hb: '13.5', Plt: '248', Blast: '0%', Prom: '0', Cr: '0.9', pH: '7.40', Bica: '24' };
    Object.keys(normal).forEach(function (label) {
      assert.equal(isCriticalLabValue(label, normal[label]), false, label + ' ' + normal[label]);
    });
  });

  it('lab set: Plt en miles normal (248) no es crítico; 15 sí', () => {
    // Parsed sets store Plt as printed (K/µL). Comparing 248 against 20000 used to mark
    // every patient with a blood count as «Lab crítico» in the sala view.
    assert.equal(hasCriticalLabValue(setWith('BH', 'Plt', 248)), false);
    assert.equal(hasCriticalLabValue(setWith('BH', 'Plt', 248000)), false);
    assert.equal(hasCriticalLabValue(setWith('BH', 'Plt', 15)), true);
  });

  it('valores reportados como fuera del límite de medición (< / >)', () => {
    assert.equal(isCriticalLabValue('K', '>9.0*'), true);
    assert.equal(isCriticalLabValue('K', '> 6.5'), true, 'above 6.5 is past the 6.5 limit');
    assert.equal(isCriticalLabValue('K', '<1.5'), true);
    assert.equal(isCriticalLabValue('K', '<2.5'), true, 'below 2.5 is past the 2.5 limit');
    assert.equal(isCriticalLabValue('Glu', '<20'), true);
    assert.equal(isCriticalLabValue('Plt', '<5'), true, 'miles');
    assert.equal(isCriticalLabValue('Blast', '>0'), true);
    // Not certainly past a limit: «<3.0» may be 2.9; «>6.0» may be 6.1; a «<» never makes a high.
    assert.equal(isCriticalLabValue('K', '<3.0'), false);
    assert.equal(isCriticalLabValue('K', '>6.0'), false);
    assert.equal(isCriticalLabValue('Cr', '<10'), false);
    assert.equal(isCriticalLabValue('Hb', '>5'), false);
    assert.equal(hasCriticalLabValue(setWith('ESC', 'K', '>9.0*')), true);
    assert.equal(hasCriticalLabValue(setWith('ESC', 'K', { val: '<1.5' })), true);
  });

  it('coma decimal, texto y vacío', () => {
    assert.equal(isCriticalLabValue('K', '2,4'), true);
    assert.equal(isCriticalLabValue('K', '2,5'), false);
    assert.equal(isCriticalLabValue('K', '---'), false);
    assert.equal(isCriticalLabValue('K', ''), false);
    assert.equal(isCriticalLabValue('K', 'HEMOLIZADA'), false);
    assert.equal(isCriticalLabValue('', '1'), false);
    assert.equal(hasCriticalLabValue([{ fecha: '01/01/2026' }]), false);
  });
});
