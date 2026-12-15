import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eaGapSelectors, eaGapLabels } from './estado-actual-gap-marks.mjs';
import { buildEstadoActualText } from './estado-actual-text.mjs';

test('cada hueco ___ del texto apunta a su casilla', () => {
  var sel = eaGapSelectors(buildEstadoActualText({}, { vitals: {} }, {}));
  ['four', 'focal', 'orient', 'alerta', 'dieta', 'kcalKg', 'kcal'].forEach((k) => {
    assert.ok(sel.some((s) => s.includes('data-ea-ec="' + k + '"')), k);
  });
  [['resp-lectura', 1], ['resp-lectura', 2], ['hemo', 1], ['hemo', 2], ['inf', 1]].forEach(([card, n]) => {
    assert.ok(sel.includes('.ea-sys-card--' + card + ' .ea-snapshot-row:nth-child(' + n + ')'), card + n);
  });
  assert.ok(sel.includes('.ea-snapshot-io > :nth-child(1)'));
  assert.ok(sel.includes('.ea-snapshot-io > :nth-child(2)'));
});

test('sin huecos no marca nada', () => {
  assert.deepEqual(eaGapSelectors('FOUR 16/16, FR 18 RPM'), []);
});

test('⌘⇧C: nombra lo que falta en corto', () => {
  assert.deepEqual(eaGapLabels('FR **___ RPM**, TA **___/___ MMHG**, FC **80 LPM**'), ['FR', 'TA']);
});
