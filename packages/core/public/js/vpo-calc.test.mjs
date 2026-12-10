import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyVpoState } from './vpo-data.mjs';
import { autofillCalc, buildScaleLines, refreshScaleResults, scaleWarnings, withoutStaleResults } from './vpo-calc.mjs';
import { guptaMica } from './vpo-scores.mjs';
import { blockEnter, buildVpoRiskBlock, isStatistic, keepOneLine, splitResult } from './vpo-text.mjs';

function sample() {
  const s = emptyVpoState();
  Object.assign(s, { edad: '64', spo2: '97', hemoglobina: '13.1', creatinina: '0.9', duracionCirugiaHoras: '2.5', asaKey: 'asa-ii', procedureId: 'gupta-foregut-hpb' });
  s.diagnosticosList = ['COLELITIASIS', 'DM2 INSULINO REQUIRIENTE', 'EPOC', 'TABAQUISMO', 'CARDIOPATIA ISQUEMICA CON STENT'];
  return s;
}

test('autofill reads diagnoses and keeps what the user touched', () => {
  const s = sample();
  s.calc = { touched: { smoker: true }, smoker: false };
  const filled = autofillCalc(s, {});
  assert.deepEqual([s.calc.copd, s.calc.insulin, s.calc.ischemic, s.calc.modStent, s.calc.smoker], [true, true, true, true, false]);
  assert.ok(filled.includes('copd') && !filled.includes('smoker'));
});

test('autofill takes creatinine and hemoglobin from the latest labs only when empty', () => {
  const s = sample();
  s.creatinina = '';
  const labs = [{ fecha: '2026-10-10', parsedBySection: { QS: { Cr: 1.8, Hb: 9.2 } } }];
  autofillCalc(s, { labHistory: labs });
  assert.equal(s.creatinina, '1.8');
  assert.equal(s.hemoglobina, '13.1');
});

test('lines list what is missing', () => {
  const s = emptyVpoState();
  const l = buildScaleLines(s);
  assert.deepEqual(l.rcri.missing, ['cirugía']);
  assert.deepEqual(l.gupta.missing, ['cirugía', 'ASA', 'edad']);
  assert.equal(l.ahaMod.text, 'NINGUNO');
});

test('lines for a full patient', () => {
  const s = sample();
  autofillCalc(s, {});
  s.calc.mets = 'ge4';
  s.calc.cfs = '2';
  const l = buildScaleLines(s);
  assert.equal(l.mets.text, '≥4 METS');
  assert.equal(l.cfs.text, 'CFS 2. NO FRÁGIL.');
  assert.equal(l.asa.text, 'ASA II');
  assert.match(l.rcri.text, /^3 PUNTOS\. CLASE IV\./); // high-risk surgery + ischemic + insulin
  assert.match(l.gupta.text, /^\d+(\.\d)?% DE IAM/);
  assert.equal(l.ahaCv.text.startsWith('ELEVADO'), true);
  assert.equal(l.ahaMod.text, 'STENT CORONARIO O CABG PREVIO');
  assert.match(l.caprini.text, /^\d+ PUNTOS\. /);
});

test('optional scales: autofill and lines', () => {
  const s = sample();
  s.diagnosticosList = ['HTA', 'DM2', 'EVC PREVIO'];
  s.farmacos = [{ nombreDisplay: 'ASPIRINA 100 MG' }];
  autofillCalc(s, { patient: { sexo: 'F' } });
  assert.deepEqual([s.calc.htn, s.calc.dm, s.calc.cva, s.calc.antiplatelets, s.calc.sex], [true, true, true, true, 'F']);
  const l = buildScaleLines(s);
  // HTN 1 + DM 1 + stroke 2 + age 64 (0) + female 1 = 5
  assert.equal(l.chads.text, '5 PUNTOS. 7.2% DE EVC ISQUÉMICO AL AÑO SIN ANTICOAGULACIÓN.');
  // stroke 1 + age>65 no (64) + antiplatelets 1 = 2
  assert.equal(l.hasbled.text, '2 PUNTOS. RIESGO MODERADO. 4.1% DE SANGRADO MAYOR AL AÑO.');
  // HTN 1 + age>50 1 = 2 -> low
  assert.equal(l.stopbang.text, '2 PUNTOS. RIESGO BAJO DE SAOS.');
  assert.equal(l.padua.text, '0 PUNTOS. RIESGO BAJO DE TEV.');
});

test('optional scales ask for sex', () => {
  assert.deepEqual(buildScaleLines(sample()).stopbang.missing, ['sexo']);
});

test('liver scales: lab autofill and lines', () => {
  const s = sample();
  s.creatinina = '1.5';
  s.calc = { sex: 'M', ascites: '2', encephalopathy: '1', touched: {} };
  const labs = [{ fecha: '2026-10-10', parsedBySection: { QS: { BT: 2.5, Alb: 3, Na: 130 }, COAG: { INR: 1.3 } } }];
  autofillCalc(s, { labHistory: labs });
  assert.deepEqual([s.calc.bili, s.calc.alb, s.calc.na, s.calc.inr], ['2.5', '3', '130', '1.3']);
  const l = buildScaleLines(s);
  // bili 2.5 (2) + alb 3.0 (2) + INR 1.3 (1) + slight ascites (2) + none (1) = 8
  assert.equal(l.childpugh.text, '8 PUNTOS. CLASE B.');
  assert.match(l.meld.text, /^MELD 3\.0: \d+ \(SUPERVIVENCIA A 90 DÍAS [\d.]+%\)\. MELD-NA: \d+\. MELD: \d+\.$/);
});

test('liver scales name what is missing', () => {
  const l = buildScaleLines(sample());
  assert.deepEqual(l.childpugh.missing, ['bilirrubina', 'albúmina', 'INR', 'ascitis', 'encefalopatía']);
  assert.deepEqual(l.meld.missing, ['bilirrubina', 'INR', 'sodio', 'albúmina', 'sexo']);
});

test('NRS-2002 and AWOL lines', () => {
  const s = sample();
  s.edad = '82';
  s.calc = { nrsBmi: true, nrsNutrition: '1', nrsSeverity: '2', awolWorld: true, touched: {} };
  const l = buildScaleLines(s);
  assert.equal(l.nrs.text, '4 PUNTOS. EN RIESGO NUTRICIONAL, INICIAR PLAN DE NUTRICIÓN.');
  assert.equal(l.awol.text, '2 PUNTOS. TAMIZAJE POSITIVO DE DELIRIO (15% EN LA COHORTE DE DERIVACIÓN).');
  s.calc = { nrsNutrition: '3', nrsSeverity: '3', touched: {} };
  assert.equal(buildScaleLines(s).nrs.text, 'TAMIZAJE INICIAL NEGATIVO. REPETIR CADA SEMANA.');
  assert.deepEqual(buildScaleLines(emptyVpoState()).nrs.missing, ['estado nutricional', 'gravedad', 'edad']);
});

test('ESC 2022 surgical risk line', () => {
  const s = sample();
  s.calc = { escProcedure: 'esophagectomy', touched: {} };
  assert.equal(buildScaleLines(s).escSurg.text, 'ALTO. >5% DE MUERTE CV, IAM O EVC A 30 DÍAS POR LA CIRUGÍA (ESOFAGECTOMÍA).');
  assert.deepEqual(buildScaleLines(emptyVpoState()).escSurg.missing, ['procedimiento ESC']);
});

test('bridging: warfarin tier line and autofill from drugs and diagnoses', () => {
  const s = sample();
  s.diagnosticosList = ['FIBRILACION AURICULAR', 'HTA', 'DM2', 'ICC'];
  s.farmacos = [{ nombreDisplay: 'WARFARINA 5 MG' }];
  autofillCalc(s, { patient: { sexo: 'M' } });
  assert.deepEqual([s.calc.anticoag, s.calc.af], ['vka', true]);
  // HF 1 + HTN 1 + DM 1 + age 64 (0) = 3 -> low; no valve, no other factor
  assert.equal(buildScaleLines(s).bridging.text, 'BRIDGING: TIER BAJO. SIN PUENTE. SIN FACTORES DE RIESGO MAYORES.');
  s.calc.valveType = 'mitral'; // AF counts as a stroke risk factor -> high
  assert.equal(buildScaleLines(s).bridging.text, 'BRIDGING: TIER ALTO. PUENTE CON HBPM. PRÓTESIS MITRAL CON FACTORES DE RIESGO DE EVC, PRÓTESIS MITRAL.');
  s.calc.antiplatelets = true; // bleeding risk up -> judgment
  assert.match(buildScaleLines(s).bridging.text, /^BRIDGING: TIER ALTO\. PUENTE A CRITERIO CLÍNICO\..*RIESGO DE SANGRADO ELEVADO\.$/);
});

test('bridging: asks for what is missing', () => {
  const s = sample();
  assert.deepEqual(buildScaleLines(s).bridging.missing, ['anticoagulante']);
  s.calc = { touched: {}, anticoag: 'vka' };
  assert.deepEqual(buildScaleLines(s).bridging.missing, ['indicación (válvula, FA o TEV)']);
  s.calc = { touched: {}, anticoag: 'vka', af: true };
  assert.deepEqual(buildScaleLines(s).bridging.missing, ['sexo']);
  s.calc = { touched: {}, anticoag: 'dabigatran' };
  assert.deepEqual(buildScaleLines(s).bridging.missing, ['peso', 'sexo']);
});

test('bridging: DOAC lines', () => {
  const s = sample(); // age 64, creatinine 0.9
  s.calc = { touched: {}, sex: 'M', peso: '80', anticoag: 'apixaban' };
  assert.equal(buildScaleLines(s).bridging.text, 'APIXABÁN: ÚLTIMA DOSIS DÍA -2. REINICIAR DÍA +1. SIN PUENTE.');
  s.calc.bleedSurgHigh = true;
  assert.equal(buildScaleLines(s).bridging.text, 'APIXABÁN: ÚLTIMA DOSIS DÍA -3. REINICIAR DÍA +2 A +3. SIN PUENTE.');
  // CrCl = 76 x 80 / (72 x 0.9) = 93.8 -> dabigatran standard
  s.calc.anticoag = 'dabigatran';
  assert.match(buildScaleLines(s).bridging.text, /^DABIGATRÁN: ÚLTIMA DOSIS DÍA -3\./);
  // CrCl = 76 x 40 / (72 x 3) = 14.07 -> 14: slow clearance, high bleed risk -> day -5, below the PAUSE minimum
  s.edad = '64'; s.creatinina = '3'; s.calc.peso = '40';
  assert.equal(buildScaleLines(s).bridging.text, 'DABIGATRÁN: ÚLTIMA DOSIS DÍA -5. REINICIAR DÍA +2 A +3. SIN PUENTE. CrCl 14 ML/MIN: PAUSE EXCLUYÓ CrCl <30.');
  s.calc.anticoag = 'edoxaban'; s.calc.neuraxial = true;
  assert.match(buildScaleLines(s).bridging.text, /^EDOXABÁN: ÚLTIMA DOSIS DÍA -3\..*ANESTESIA NEURAXIAL.*NO ESTUDIADO EN PAUSE/);
});

test('a number with a unit or other text gives no result; lab flag and % still read', () => {
  const s = sample();
  s.edad = '64a';
  assert.deepEqual(buildScaleLines(s).gupta.missing, ['edad']);
  const ok = sample();
  ok.spo2 = '97%';
  ok.hemoglobina = '9.2*';
  assert.ok(buildScaleLines(ok).ariscat.text);
});

test('values outside a sane range give no result', () => {
  const cases = [
    ['edad', '640', 'gupta', 'edad'],
    ['spo2', '101', 'ariscat', 'SpO₂'],
    ['duracionCirugiaHoras', '90', 'ariscat', 'duración'],
    ['hemoglobina', '131', 'aub', 'hemoglobina'],
    ['creatinina', '900', 'rcri', 'creatinina'],
  ];
  for (const [field, value, line, missing] of cases) {
    const s = sample();
    s[field] = value;
    assert.deepEqual(buildScaleLines(s)[line].missing, [missing], field);
  }
});

test('an unreadable optional value is not silently treated as normal', () => {
  const s = sample();
  s.creatinina = '2.4 mg/dL';
  s.hemoglobina = '8 g';
  s.duracionCirugiaHoras = '3h';
  const l = buildScaleLines(s);
  for (const k of ['rcri', 'gupta', 'hasbled']) assert.ok(l[k].missing.includes('creatinina'), k);
  assert.ok(l.ahaCv.missing.includes('creatinina') && l.ahaCv.missing.includes('hemoglobina'));
  assert.ok(l.ariscat.missing.includes('hemoglobina'));
  assert.ok(l.caprini.missing.includes('duración'));
});

test('liver and weight inputs outside range give no result', () => {
  for (const [key, value, name] of [['bili', '900', 'bilirrubina'], ['alb', '35', 'albúmina'], ['inr', '99', 'INR'], ['na', '1400', 'sodio']]) {
    const s = sample();
    s.calc = { bili: '1', alb: '3', inr: '1.2', na: '140', sex: 'F', ascites: '1', encephalopathy: '1', [key]: value };
    assert.deepEqual(buildScaleLines(s).meld.missing, [name], key);
  }
  const s = sample();
  s.calc = { anticoag: 'apixaban', sex: 'M', peso: '70kg' };
  assert.deepEqual(buildScaleLines(s).bridging.missing, ['peso']);
});

// Limits and their sources: docs/core/26-vpo-input-limits-sources.md
const reads = (field, value) => {
  const s = sample();
  s.calc = { sex: 'F', ascites: '1', encephalopathy: '1', bili: '1', alb: '3', inr: '1.2', na: '140' };
  const where = { spo2: 'ariscat', hemoglobina: 'aub', creatinina: 'rcri' }[field];
  if (where) s[field] = value;
  else s.calc[field] = value;
  return !buildScaleLines(s)[where || 'meld'].missing;
};

for (const [field, accepted, rejected] of [
  ['spo2', ['1', '100'], ['0', '101']],
  ['hemoglobina', ['0', '27.7'], ['27.8']],
  ['creatinina', ['0.06', '150'], ['0.05', '151']],
  ['bili', ['0', '125'], ['126']],
  ['alb', ['0', '9.4'], ['9.5']],
  ['na', ['7', '350'], ['6', '351']],
]) {
  test('sourced limit: ' + field, () => {
    for (const v of accepted) assert.equal(reads(field, v), true, v);
    for (const v of rejected) assert.equal(reads(field, v), false, v);
  });
}

test('adults only: under 18 gives no age-based result', () => {
  const s = sample();
  s.edad = '17';
  const l = buildScaleLines(s);
  for (const k of ['gupta', 'aub', 'ariscat', 'caprini']) assert.ok(l[k].missing, k);
  s.edad = '18';
  assert.ok(buildScaleLines(s).gupta.text);
});

function calculated(keys) {
  const s = sample();
  autofillCalc(s, {});
  const lines = buildScaleLines(s);
  for (const k of keys) s.scaleResults[k] = lines[k].text;
  assert.deepEqual(refreshScaleResults(s).cleared, []);
  return s;
}

test('an old result leaves when its input turns bad or empty', () => {
  for (const bad of ['', '640', '17']) {
    const s = calculated(['gupta', 'asa']);
    s.edad = bad;
    assert.deepEqual(refreshScaleResults(s).cleared.map((d) => d.key), ['gupta'], bad);
    assert.equal(s.scaleResults.gupta, '');
    assert.ok(s.scaleResults.asa);
  }
});

test('an emptied optional input also clears the result it changed', () => {
  const s = sample();
  s.creatinina = '2.4';
  s.scaleResults.rcri = buildScaleLines(s).rcri.text;
  refreshScaleResults(s);
  s.creatinina = '';
  assert.deepEqual(refreshScaleResults(s).cleared, [{ key: 'rcri', missing: ['creatinina'] }]);
  assert.equal(s.scaleResults.rcri, '');
});

test('text written by the doctor is never cleared', () => {
  const s = calculated(['gupta']);
  s.scaleResults.gupta = 'RIESGO BAJO A JUICIO CLÍNICO';
  s.scaleResults.bridging = 'SUSPENDER ACENOCUMAROL';
  s.edad = '';
  assert.deepEqual(refreshScaleResults(s).cleared, []);
  assert.equal(s.scaleResults.gupta, 'RIESGO BAJO A JUICIO CLÍNICO');
  assert.equal(s.scaleResults.bridging, 'SUSPENDER ACENOCUMAROL');
});

// Results saved by an earlier version carry no mark of what the calculator wrote.
test('a saved age-16 result does not show or print, and storage is not touched', () => {
  const s = sample();
  s.edad = '16';
  s.valoracionIntro = '';
  const pct = guptaMica({ age: 16, asa: 2, functional: 'independent', creatinine: 0.9, procedureId: 'gupta-foregut-hpb' });
  const saved = pct + '% DE IAM O PARO CARDIACO INTRAOPERATORIO O A 30 DÍAS.';
  s.scaleResults.gupta = saved;
  assert.equal(withoutStaleResults(s).scaleResults.gupta, '');
  assert.ok(!buildVpoRiskBlock(s).includes(saved));
  assert.equal(s.scaleResults.gupta, saved);
});

test('a saved result from a value outside the limits does not show or print', () => {
  const s = sample();
  s.valoracionIntro = '';
  s.calc = { bili: '1', alb: '12', inr: '1.2', ascites: '1', encephalopathy: '1' };
  s.scaleResults.childpugh = '5 PUNTOS. CLASE A.';
  assert.equal(withoutStaleResults(s).scaleResults.childpugh, '');
  assert.ok(!buildVpoRiskBlock(s).includes('CLASE A'));
  assert.equal(s.scaleResults.childpugh, '5 PUNTOS. CLASE A.');
  s.scaleResults.childpugh = 'CLASE A SEGÚN HEPATOLOGÍA';
  assert.ok(buildVpoRiskBlock(s).includes('CLASE A SEGÚN HEPATOLOGÍA'));
});

function withCreatinine(value) {
  const s = sample();
  s.creatinina = '1.0';
  s.valoracionIntro = '';
  autofillCalc(s, {});
  Object.assign(s.calc, { bili: '3', alb: '3', inr: '1.8', na: '134', sex: 'M' });
  const lines = buildScaleLines(s);
  for (const k of ['rcri', 'gupta', 'hasbled', 'meld', 'asa']) s.scaleResults[k] = lines[k].text;
  refreshScaleResults(s);
  const before = { ...s.scaleResults };
  s.creatinina = value;
  return { s, before };
}

test('a new valid value recalculates each calculated scale it feeds, and only those', () => {
  const { s, before } = withCreatinine('3.0');
  const out = refreshScaleResults(s);
  const now = buildScaleLines(s);
  assert.deepEqual(out.cleared, []);
  assert.ok(out.recalculated.includes('rcri') && out.recalculated.includes('meld'));
  for (const k of ['rcri', 'gupta', 'hasbled', 'meld']) assert.equal(s.scaleResults[k], now[k].text, k);
  assert.notEqual(s.scaleResults.rcri, before.rcri);
  assert.notEqual(s.scaleResults.meld, before.meld);
  assert.equal(s.scaleResults.asa, before.asa);
  assert.equal(s.scaleResults.ahaCv, '', 'never calculated stays not calculated');
  assert.ok(buildVpoRiskBlock(s).includes(now.rcri.text));
  assert.ok(!buildVpoRiskBlock(s).includes(before.rcri));
  s.creatinina = '1.0';
  refreshScaleResults(s);
  assert.equal(s.scaleResults.rcri, before.rcri, 'a recalculated result stays the calculator\'s own');
});

test('a hand-edited result is not replaced by a new value', () => {
  const { s } = withCreatinine('3.0');
  s.scaleResults.rcri = 'RIESGO ELEVADO A JUICIO CLÍNICO';
  assert.ok(!refreshScaleResults(s).recalculated.includes('rcri'));
  assert.equal(s.scaleResults.rcri, 'RIESGO ELEVADO A JUICIO CLÍNICO');
});

test('copy and display use the new number before the field is committed to storage', () => {
  const { s, before } = withCreatinine('3.0');
  assert.equal(withoutStaleResults(s).scaleResults.rcri, buildScaleLines(s).rcri.text);
  assert.equal(s.scaleResults.rcri, before.rcri);
});

/** MELD already calculable, with the sodium given. */
function liver(na, extra) {
  const s = Object.assign(emptyVpoState(), { edad: '64', creatinina: '1.2', hemoglobina: '13', asaKey: 'asa-ii', procedureId: 'gupta-foregut-hpb' }, extra);
  s.calc = { touched: {}, bili: '3', alb: '3', inr: '1.8', sex: 'M', na };
  return s;
}

test('sodium 14 warns on MELD and MELD is still calculated', () => {
  const s = liver('14');
  assert.ok(buildScaleLines(s).meld.text);
  assert.equal(scaleWarnings(s).meld, 'Revisa: sodio 14 mmol/L');
  assert.equal(scaleWarnings(s).rcri, undefined, 'RCRI does not read sodium');
});

test('a real sodium does not warn', () => {
  for (const na of ['82', '118', '140', '202']) assert.deepEqual(scaleWarnings(liver(na)), {}, na);
  for (const na of ['81', '203']) assert.ok(scaleWarnings(liver(na)).meld, na);
});

test('a value outside the hard limit shows «Falta», not the warning', () => {
  const s = liver('6');
  assert.deepEqual(buildScaleLines(s).meld.missing, ['sodio']);
  assert.deepEqual(scaleWarnings(s), {});
});

test('creatinine and haemoglobin warn past the published extremes, two on one row', () => {
  assert.equal(scaleWarnings(liver('140', { creatinina: '90' })).rcri, 'Revisa: creatinina 90 mg/dL');
  assert.equal(scaleWarnings(liver('140', { hemoglobina: '0.2' })).aub, 'Revisa: hemoglobina 0.2 g/dL');
  assert.equal(scaleWarnings(liver('14', { creatinina: '90' })).meld, 'Revisa: creatinina 90 mg/dL, sodio 14 mmol/L');
});

/** Every result text the calculator writes, from patients that reach each branch. */
function realResultTexts() {
  const texts = new Map();
  for (const [edad, cr, na, flags] of [['30', '0.8', '140', false], ['78', '2.4', '128', true]]) {
    for (const procedureId of ['gupta-foregut-hpb', 'gupta-aortic']) {
      const s = Object.assign(emptyVpoState(), { edad, creatinina: cr, spo2: flags ? '89' : '99', hemoglobina: flags ? '9' : '14', duracionCirugiaHoras: flags ? '3.5' : '1', asaKey: flags ? 'asa-iii' : 'asa-ii', procedureId });
      s.calc = { touched: {}, bili: '3', alb: '3', inr: '1.8', na, sex: 'M', ascites: '2', encephalopathy: '2', cfs: '6', peso: '70', nrsNutrition: '2', nrsSeverity: '1', escProcedure: 'x', hf: flags, cad: flags, stroke: flags, diabetes: flags, htn: flags, insulin: flags, antiplatelets: flags, neuraxial: flags, hxVte: flags, malignancy: flags };
      for (const [key, line] of Object.entries(buildScaleLines(s))) if (line.text) texts.set(line.text, key);
    }
  }
  return texts;
}

test('splitting a result for the screen never cuts a phrase, leaves no empty part and keeps every character', () => {
  const texts = realResultTexts();
  assert.ok(new Set(texts.values()).size >= 18, [...new Set(texts.values())].join());
  for (const [text, key] of texts) {
    const p = splitResult(text);
    if (text.length <= 22) { assert.equal(p, null, text); continue; }
    if (!p) continue;
    assert.ok(p.head && p.rest, key + ': ' + text);
    if (p.flow) assert.equal(p.head + ' ' + p.rest, text);
    else assert.ok(text === p.head + ' — ' + p.rest || (text === p.head + ' ' + p.rest && p.head.endsWith('.')), key + ': ' + text);
  }
});

test('split rule: dash, else before the last sentence, else a leading percent; the rest stays whole', () => {
  assert.deepEqual(splitResult('2 PUNTOS. CLASE III. 5% DE IAM, EDEMA PULMONAR.'), { head: '2 PUNTOS. CLASE III.', rest: '5% DE IAM, EDEMA PULMONAR.' });
  assert.deepEqual(splitResult('42 PUNTOS. RIESGO INTERMEDIO — 13.3% (TASA).'), { head: '42 PUNTOS. RIESGO INTERMEDIO', rest: '13.3% (TASA).' });
  assert.deepEqual(splitResult('0.5% DE IAM O PARO CARDIACO A 30 DÍAS.'), { head: '0.5%', rest: 'DE IAM O PARO CARDIACO A 30 DÍAS.', flow: true });
  assert.equal(splitResult('ELEVADO — MACE ≥1%'), null, 'short');
  assert.equal(splitResult('TEXTO ESCRITO A MANO SIN PUNTO NI GUION'), null);
  assert.equal(splitResult(''), null);
});

test('a result field holds one line: pasted breaks become spaces and Enter is stopped', () => {
  const el = { value: 'UNO\r\nDOS\nTRES', selectionStart: 12, setSelectionRange(a) { this.caret = a; } };
  keepOneLine(el);
  assert.equal(el.value, 'UNO DOS TRES');
  assert.equal(el.caret, 11);
  let stopped = 0;
  blockEnter({ key: 'Enter', preventDefault: () => { stopped += 1; } });
  blockEnter({ key: 'Tab', preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1);
});

test('a list of «NAME: value» sentences has no detail part and stays whole', () => {
  assert.equal(splitResult('MELD 3.0: 24 (SUPERVIVENCIA A 90 DÍAS 89.5%). MELD-NA: 26. MELD: 17.'), null);
  const meld = [...realResultTexts()].filter(([, key]) => key === 'meld');
  assert.ok(meld.length);
  for (const [text] of meld) assert.equal(splitResult(text), null, text);
});

test('an instruction is never the quiet part: every anticoagulant bridge text stays whole', () => {
  const texts = new Set();
  for (const anticoag of ['vka', 'apixaban', 'rivaroxaban', 'dabigatran', 'edoxaban']) {
    for (const [cr, flags] of [['0.9', false], ['3.5', true]]) {
      const s = Object.assign(emptyVpoState(), { edad: flags ? '85' : '60', creatinina: cr });
      s.calc = { touched: {}, anticoag, peso: flags ? '50' : '80', sex: 'F', neuraxial: flags, bleedSurgHigh: flags, antiplatelets: flags, af: true, htn: flags, cva: flags, strokeRecent: flags };
      const line = buildScaleLines(s).bridging;
      assert.ok(line.text, anticoag + ' ' + JSON.stringify(line.missing));
      texts.add(line.text);
    }
  }
  const all = [...texts].join('\n');
  for (const branch of ['BRIDGING:', 'SIN PUENTE', 'NEURAXIAL', 'NO ESTUDIADO', 'EXCLUYÓ']) assert.ok(all.includes(branch), branch);
  for (const text of texts) assert.equal(splitResult(text), null, text);
  assert.equal(splitResult('SUSPENDER WARFARINA CINCO DÍAS ANTES. SIN PUENTE.'), null);
});

/** The line that can be grey: the rest, or the whole text when it reads on from a percent. */
const quietPart = (text) => { const p = splitResult(text); return p && (p.flow ? text : p.rest); };

test('grey only for a statistic: every real result text', () => {
  const statKeys = ['rcri', 'aub', 'ariscat', 'gupta', 'guptaResp', 'guptaPneu', 'chads'];
  let stats = 0;
  for (const [text, key] of realResultTexts()) {
    const part = quietPart(text);
    if (!part) continue;
    const stat = statKeys.includes(key) || (key === 'hasbled' && text.includes('%'));
    assert.equal(isStatistic(part), stat, key + ': ' + text);
    if (stat) stats += 1;
  }
  assert.ok(stats >= 8);
});

test('grey only for a statistic: every instruction, verdict, mixed and hand-typed line is dark', () => {
  for (const text of [
    '4 PUNTOS. RIESGO MODERADO. PROFILAXIS MECÁNICA.',
    '6 PUNTOS. RIESGO ALTO. SE RECOMIENDA HBPM O HNF MÁS PROFILAXIS MECÁNICA.',
    '0 PUNTOS. RIESGO MUY BAJO. DEAMBULACIÓN TEMPRANA.',
    '8 PUNTOS. RIESGO ALTO DE TEV, SE INDICA PROFILAXIS FARMACOLÓGICA.',
    '0 PUNTOS. RIESGO BAJO DE TEV.',
    '4 PUNTOS. EN RIESGO NUTRICIONAL, INICIAR PLAN DE NUTRICIÓN.',
    '1 PUNTO. SIN RIESGO NUTRICIONAL, REPETIR CADA SEMANA.',
    '1 PUNTO. RIESGO BAJO DE SAOS.',
    '0 PUNTOS. TAMIZAJE NEGATIVO DE DELIRIO (0% EN LA COHORTE DE DERIVACIÓN).',
    '4 PUNTOS. TAMIZAJE POSITIVO DE DELIRIO. ESTIMACIÓN NO CONFIABLE.',
    '9 PUNTOS. RIESGO MUY ALTO.',
    '2 PUNTOS. CLASE III. 5% DE IAM. SUSPENDER METFORMINA.',
    '5% DE DEXTROSA A 80 ML/H DURANTE EL AYUNO.',
    '1.6% DE NEUMONÍA POSTOPERATORIA, DAR FISIOTERAPIA RESPIRATORIA.',
  ]) {
    const part = quietPart(text);
    assert.ok(part, text);
    assert.equal(isStatistic(part), false, text);
  }
});
