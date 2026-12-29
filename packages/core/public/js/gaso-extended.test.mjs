import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateGasoExtended } from './gaso-extended.mjs';
import { computeAnionGapValue_ } from './labs.js';

test('Winter: HCO3 12 → PaCO2 esperada ≈ 26', () => {
  const r = evaluateGasoExtended({ hco3: 12 });
  assert.equal(r.steps.compensation.expectedPCO2, 26);
});

test('Trastorno mixto: PaCO2 por encima del rango Winter con acidosis metabólica', () => {
  const r = evaluateGasoExtended({
    pH: 7.08,
    hco3: 17,
    pCO2: 55,
    na: 140,
    cl: 103,
    pO2: 75,
    fio2: 0.21
  });
  assert.equal(r.steps.primary.disorder, 'mixed');
  assert.match(r.steps.compensation.note, /discrepa|Winter/i);
  assert.match(r.steps.primary.rationale, /Winter/i);
  assert.match(r.steps.primary.rationale, /por encima/i);
});

test('Trastorno mixto alcalino: HCO3 bajo y PaCO2 bajo frente a Winter', () => {
  const r = evaluateGasoExtended({
    pH: 7.48,
    hco3: 17.9,
    pCO2: 24,
    na: 140,
    cl: 100,
  });
  assert.equal(r.steps.primary.disorder, 'mixed');
  assert.equal(r.steps.primary.type, 'alkalosis');
  assert.match(r.steps.primary.rationale, /alcalemia/i);
  assert.match(r.steps.primary.rationale, /Winter/i);
  assert.match(r.steps.primary.rationale, /por debajo/i);
});

test('Anión gap reutiliza computeAnionGapValue_ de labs.js', () => {
  const agFromLabs = computeAnionGapValue_('140', '103', '17');
  const r = evaluateGasoExtended({ na: 140, cl: 103, hco3: 17 });
  assert.equal(r.steps.anionGap.value, Math.round((agFromLabs + Number.EPSILON) * 10) / 10);
});

test('cAG y UAG en evaluateGasoExtended', () => {
  const r = evaluateGasoExtended({
    na: 134.5,
    cl: 102.3,
    hco3: 17.1,
    alb: 2.1,
    naU: 40,
    kU: 22,
    clU: 34,
  });
  assert.equal(r.steps.anionGap.value, 15.1);
  assert.equal(r.steps.anionGap.corrected, 19.8);
  assert.equal(r.steps.urinaryAnionGap.value, 28);
  assert.match(r.steps.urinaryAnionGap.interpretation, /positivo|ATR/i);
  assert.match(r.steps.anionGap.interpretation, /cAG|albúmina/i);
});

test('UAG negativo interpreta excreción de NH₄⁺', () => {
  const r = evaluateGasoExtended({ uag: -15 });
  assert.equal(r.steps.urinaryAnionGap.value, -15);
  assert.match(r.steps.urinaryAnionGap.interpretation, /negativo|NH/i);
});

test('HCO3 esperada aguda: 0.2 por mmHg en alcalosis respiratoria, 0.1 en acidosis respiratoria', () => {
  const alk = evaluateGasoExtended({ pH: 7.62, pCO2: 20, hco3: 20 }).steps.compensation;
  assert.equal(alk.expectedHCO3Acute, 20);
  assert.equal(alk.expectedHCO3Chronic, 16);
  assert.match(alk.note, /24 \+ 0\.2×Δ/);
  assert.match(alk.note, /patrón agudo \(~0\.2\/ΔPaCO₂\)/);
  const acid = evaluateGasoExtended({ pH: 7.24, pCO2: 60, hco3: 26 }).steps.compensation;
  assert.equal(acid.expectedHCO3Acute, 26);
  assert.equal(acid.expectedHCO3Chronic, 32);
  assert.match(acid.note, /24 \+ 0\.1×Δ/);
  assert.match(acid.note, /patrón agudo \(~0\.1\/ΔPaCO₂\)/);
});
