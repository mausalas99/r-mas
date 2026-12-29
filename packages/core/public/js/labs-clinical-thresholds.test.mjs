/**
 * Clinical cutoffs of derived lab values and fluid interpretation, checked at the cutoff
 * itself and one step past it. Expected values are hand-copied from the clinical sources
 * (CKD-EPI 2021, Runyon, BTS 2023) — never computed with the code under test — so a
 * changed constant or formula fails here. Change a row only together with its source.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { marcarSegunRango } from './labs-extract.mjs';
import { computeAnionGap_, computeAlbuminCorrectedAnionGap_, computeAnionGapValue_ } from './labs-anion-gap.mjs';
import { computeCorrectedCalcium_, computeCorrectedCalciumValue_ } from './labs-calcium-corrected.mjs';
import { computeEgfrCkdEpi2021Creatinine } from './labs-egfr.mjs';
import { evaluarPbeAscitis_, evaluarPleuralInfeccion_, evaluarLcrEtiologia_, evaluarLcrPhSanity_ } from './labs-citoquimico-interpret-rules.mjs';
import { gramIsPositive_ } from './labs-fluid-interpret-values.mjs';

describe('marcarSegunRango: reference limits are inclusive', () => {
  it('a value on either limit is normal; one step outside is flagged', () => {
    assert.equal(marcarSegunRango('3.6', 3.6, 5.0), '3.6');
    assert.equal(marcarSegunRango('5.0', 3.6, 5.0), '5.0');
    assert.equal(marcarSegunRango('3.5', 3.6, 5.0), '3.5*');
    assert.equal(marcarSegunRango('5.1', 3.6, 5.0), '5.1*');
    assert.equal(marcarSegunRango('135', 135, 145), '135');
    assert.equal(marcarSegunRango('134', 135, 145), '134*');
  });

  it('comma decimals compare as numbers', () => {
    assert.equal(marcarSegunRango('3,5', 3.6, 5.0), '3,5*');
    assert.equal(marcarSegunRango('3,6', 3.6, 5.0), '3,6');
  });

  it('values beyond the measuring limit («<» / «>»)', () => {
    assert.equal(marcarSegunRango('<0.5', 0.5, 1.2), '<0.5*', 'below 0.5 is below a 0.5 minimum');
    assert.equal(marcarSegunRango('>1.2', 0.5, 1.2), '>1.2*', 'above 1.2 is above a 1.2 maximum');
    assert.equal(marcarSegunRango('>1000', 0, 200), '>1000*');
    assert.equal(marcarSegunRango('<0.01', 0, 5), '<0.01', 'inside the range stays normal');
  });

  it('no value or no range: unchanged, never flagged', () => {
    assert.equal(marcarSegunRango('---', 3.6, 5.0), '---');
    assert.equal(marcarSegunRango('4.0', null, 5.0), '4.0');
    assert.equal(marcarSegunRango('HEMOLIZADA', 3.6, 5.0), 'HEMOLIZADA');
  });
});

describe('anion gap (AG = Na − (Cl + HCO₃), normal 8–12)', () => {
  it('formula, by hand', () => {
    assert.equal(computeAnionGapValue_('140', '103', '17'), 20);
    assert.equal(computeAnionGapValue_('135', '100', '25'), 10);
  });

  it('8 and 12 are normal; 7 and 13 are flagged', () => {
    assert.equal(computeAnionGap_('140', '108', '24'), '8');
    assert.equal(computeAnionGap_('140', '104', '24'), '12');
    assert.equal(computeAnionGap_('140', '109', '24'), '7*');
    assert.equal(computeAnionGap_('140', '103', '24'), '13*');
  });

  it('albumin-corrected AG = AG + 2.5 × (4 − Alb), same 8–12 limits', () => {
    // AG 10, Alb 2.0 → 10 + 5 = 15
    assert.equal(computeAlbuminCorrectedAnionGap_('140', '106', '24', '2.0'), '15*');
    // AG 7, Alb 3.6 → 7 + 1 = 8
    assert.equal(computeAlbuminCorrectedAnionGap_('140', '109', '24', '3.6'), '8');
    assert.equal(computeAlbuminCorrectedAnionGap_('140', '109', '24', '---'), '---');
  });

  it('a missing or «<»-reported input gives no AG', () => {
    assert.equal(computeAnionGap_('140', '---', '24'), '---');
    assert.equal(computeAnionGap_('140', '103', '<5'), '---', 'an unknown HCO₃ cannot give a number');
  });
});

describe('corrected calcium (cCa = Ca + 0.8 × (4 − Alb), normal 8.5–10.5)', () => {
  it('formula, by hand', () => {
    assert.equal(computeCorrectedCalciumValue_('8.0', '2.0'), 9.6);
  });

  it('8.5 and 10.5 are normal; 8.4 and 10.6 are flagged', () => {
    assert.equal(computeCorrectedCalcium_('8.5', '4.0'), '8.5');
    assert.equal(computeCorrectedCalcium_('10.5', '4.0'), '10.5');
    assert.equal(computeCorrectedCalcium_('8.4', '4.0'), '8.4*');
    assert.equal(computeCorrectedCalcium_('10.6', '4.0'), '10.6*');
    // Low albumin lifts a «low» total calcium into range: 7.7 + 0.8 × 1 = 8.5
    assert.equal(computeCorrectedCalcium_('7.7', '3.0'), '8.5');
  });
});

describe('eGFR CKD-EPI 2021 (creatinine, race-free)', () => {
  // Expected values from the published equation, computed independently of this code:
  // 142 × min(Scr/κ,1)^α × max(Scr/κ,1)^−1.200 × 0.9938^age × 1.012 [female]
  // κ 0.7 / 0.9, α −0.241 / −0.302 (female / male).
  var CASES = [
    // [Scr mg/dL, age, female, expected mL/min/1.73 m², branch exercised]
    [1.0, 50, false, 91.69, 'male, Scr > κ'],
    [0.6, 40, false, 125.15, 'male, Scr < κ (α)'],
    [0.9, 30, false, 117.83, 'male, Scr = κ'],
    [0.5, 40, true, 121.52, 'female, Scr < κ (α)'],
    [0.7, 30, true, 119.24, 'female, Scr = κ'],
    [1.4, 60, true, 43.07, 'female, Scr > κ'],
    [3.0, 70, false, 21.67, 'male, CKD stage 4'],
  ];
  CASES.forEach(function (c) {
    it(c[4] + ': Scr ' + c[0] + ', ' + c[1] + ' y → ' + c[3], () => {
      var got = computeEgfrCkdEpi2021Creatinine(c[0], c[1], c[2]);
      assert.ok(Math.abs(got - c[3]) < 0.05, 'expected ' + c[3] + ', got ' + got);
    });
  });

  it('refuses inputs the equation does not cover', () => {
    assert.equal(computeEgfrCkdEpi2021Creatinine(1.0, 17, false), null);
    assert.equal(computeEgfrCkdEpi2021Creatinine(1.0, 121, false), null);
    assert.equal(computeEgfrCkdEpi2021Creatinine(0, 50, false), null);
    assert.equal(computeEgfrCkdEpi2021Creatinine(-1, 50, false), null);
    assert.equal(computeEgfrCkdEpi2021Creatinine('', 50, false), null);
  });

  it('accepts a comma decimal', () => {
    assert.ok(Math.abs(computeEgfrCkdEpi2021Creatinine('1,0', 50, false) - 91.69) < 0.05);
  });
});

describe('ascitic fluid: spontaneous bacterial peritonitis (Runyon, PMN ≥ 250/mm³)', () => {
  var pbe = (alerts) => alerts.some((a) => /peritonitis bacteriana espont/i.test(a));

  it('PMN 250 is SBP; 249 is not', () => {
    assert.equal(pbe(evaluarPbeAscitis_(400, { pmnNum: 250, pmnPct: null, predominant: false }, '')), true);
    assert.equal(pbe(evaluarPbeAscitis_(400, { pmnNum: 249, pmnPct: null, predominant: false }, '')), false);
  });

  it('no absolute PMN: total leukocytes are never shown as PMN, even when PMN predominate', () => {
    [true, false].forEach((predominant) => {
      var alerts = evaluarPbeAscitis_(3000, { pmnNum: null, pmnPct: null, predominant }, '');
      assert.equal(pbe(alerts), false);
      assert.ok(!alerts.some((a) => /^PMN \d/.test(a)), 'the leukocyte count is not a PMN count');
      assert.ok(alerts.some((a) => /Leu 3000 .*descartar PBE \(confirmar PMN absoluto\)/.test(a)), 'still asks to rule out SBP');
    });
  });

  it('low counts raise nothing', () => {
    assert.deepEqual(evaluarPbeAscitis_(100, { pmnNum: 30, pmnPct: 30, predominant: false }, ''), []);
  });
});

describe('Gram stain: «gram negativo» names a bacterium, not a negative result', () => {
  it('organisms seen are positive', () => {
    ['ESCASOS BACILOS GRAM NEGATIVO', 'BACILOS GRAM NEGATIVOS', 'BACILOS GRAM-NEGATIVOS', 'BACILOS GRAMNEGATIVOS',
      'COCOBACILOS GRAM NEGATIVOS', 'DIPLOCOCOS GRAM NEGATIVOS', 'COCOS GRAM POSITIVOS',
      'BACILOS GRAM NEGATIVOS, NO SE OBSERVAN LEVADURAS'].forEach((g) => assert.equal(gramIsPositive_(g), true, g));
  });

  it('negative results and cell counts are not', () => {
    ['', 'NEGATIVO', 'GRAM NEGATIVO', 'TINCION DE GRAM NEGATIVA', 'NO SE OBSERVAN BACTERIAS',
      'NO SE OBSERVAN BACILOS GRAM NEGATIVOS', 'SIN COCOS NI BACILOS', 'NEGATIVO PARA BACILOS GRAM NEGATIVOS',
      'NO SE OBSERVAN COCOS GRAM POSITIVOS', 'ABUNDANTES LEUCOCITOS, NO SE OBSERVAN BACILOS GRAM NEGATIVOS',
      'ABUNDANTES LEUCOCITOS'].forEach((g) => assert.equal(gramIsPositive_(g), false, g));
  });

  it('gram-negative bacilli alert in ascites and CSF even with low cells', () => {
    assert.deepEqual(evaluarPbeAscitis_(100, { pmnNum: null, pmnPct: null, predominant: false }, 'BACILOS GRAM NEGATIVOS'),
      ['Gram BACILOS GRAM NEGATIVOS — infección bacteriana en líquido ascítico?']);
    assert.match(evaluarLcrEtiologia_(80, 65, 70, 'BACILOS GRAM NEGATIVOS', 'NEGATIVO', 100).join(' '), /Meningitis bacteriana\? \(Gram/);
  });
});

describe('pleural fluid: complicated effusion / empyema (BTS 2023)', () => {
  it('pH ≤ 7.20 alerts; 7.21 does not', () => {
    assert.equal(evaluarPleuralInfeccion_(7.2, null, null).length, 1);
    assert.equal(evaluarPleuralInfeccion_(7.21, null, null).length, 0);
  });

  it('glucose < 60 alerts; 60 does not', () => {
    assert.equal(evaluarPleuralInfeccion_(null, 59, null).length, 1);
    assert.equal(evaluarPleuralInfeccion_(null, 60, null).length, 0);
  });

  it('leukocytes ≥ 50,000 alert; 49,999 do not', () => {
    assert.equal(evaluarPleuralInfeccion_(null, null, 50000).length, 1);
    assert.equal(evaluarPleuralInfeccion_(null, null, 49999).length, 0);
  });
});

describe('CSF pH sanity range (7.28–7.42)', () => {
  it('limits are plausible; one step outside is flagged', () => {
    assert.equal(evaluarLcrPhSanity_(7.28), '');
    assert.equal(evaluarLcrPhSanity_(7.42), '');
    assert.notEqual(evaluarLcrPhSanity_(7.27), '');
    assert.notEqual(evaluarLcrPhSanity_(7.43), '');
  });
});
