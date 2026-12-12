import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  procesarLabs,
  collectPriorRefsFromHistory,
  mergeRefsMap_,
  mergeRefsBySection_,
  buildRefsBySectionFromReport,
  mergeGasRefs_,
} from './labs.js';


/** Química sin columna Valor de Referencia (valores alterados claros). */
const QS_SIN_RANGOS = `
Expediente:	9000002-2	Solicitud:	9000000035
Nombre:	MODELO SIMULADO GENERICO CASOAL	Fecha Registro:	Jul 31 2026 4:10PM
Sexo:	FEMENINO	Ubicación:	URGENCIAS ADULTOS
Edad:	73	Medico:	FICTICIO SINTETICO EJEMPLO A

QUIMICA CLINICA
QUIMICA SANGUINEA
Estudio		Resultado	Unidades	Valor de Referencia
GLUCOSA EN SANGRE
*
250
mg/dL	
CREATININA EN SANGRE
*
0.8
mg/dL	
SODIO
*
130
mmol/L	
POTASIO
*
3.0
mmol/L	
CLORO
*
98
mmol/L	
`;

/** Pegado real HU: refs vacíos; Cl 109.9 fuera de estándar [96,106]. */
const QS_HILDA_SIN_REFS = `Expediente:	9000002-2	Solicitud:	9000000034
Nombre:	MODELO SIMULADO GENERICO CASOAL	Fecha Registro:	Jul 31 2026 4:08PM
Sexo:	FEMENINO	Ubicación:	URGENCIAS ADULTOS
Edad:	73	Medico:	FICTICIO SINTETICO EJEMPLO A

QUIMICA CLINICA
GLUCOSA EN SANGRE
Estudio		Resultado	Unidades	Valor de Referencia
GLUCOSA EN SANGRE	
*
98
mg/dL	
NITROGENO DE LA UREA EN SANGRE
Estudio		Resultado	Unidades	Valor de Referencia
NITROGENO DE LA UREA EN SANGRE	
*
18
mg/dL	
CREATININA EN SANGRE
Estudio		Resultado	Unidades	Valor de Referencia
CREATININA EN SANGRE	
*
0.5
mg/dL	
CLORO
Estudio		Resultado	Unidades	Valor de Referencia
CLORO	
*
109.9
mmol/L	
SODIO
Estudio		Resultado	Unidades	Valor de Referencia
SODIO	
*
142.8
mmol/L	
POTASIO
Estudio		Resultado	Unidades	Valor de Referencia
POTASIO	
*
4.0
mmol/L	
`;

test('procesarLabs marca QS/ESC alterados con rangos estándar si no hay refs', () => {
  const res = procesarLabs(QS_SIN_RANGOS);
  const qs = (res.resLabs || []).find((l) => /^QS\b/.test(l));
  const esc = (res.resLabs || []).find((l) => /^ESC\b/.test(l));
  assert.ok(qs, 'debe emitir QS');
  assert.match(qs, /\bGlu 250\*/);
  assert.match(qs, /\bCr 0\.8(?!\*)/);
  assert.ok(esc, 'debe emitir ESC');
  assert.match(esc, /\bNa 130\*/);
  assert.match(esc, /\bK 3\*/);
});

test('procesarLabs marca Cl en pegado HU sin Valor de Referencia', () => {
  const res = procesarLabs(QS_HILDA_SIN_REFS);
  const esc = (res.resLabs || []).find((l) => /^ESC\b/.test(l));
  assert.ok(esc, 'debe emitir ESC');
  assert.match(esc, /\bCl 109\.9\*/);
  assert.match(esc, /\bNa 142\.8(?!\*)/);
  // Sin PCT en el reporte → no envenenar refsBySection
  assert.ok(!res.refsBySection || !res.refsBySection.QS || !res.refsBySection.QS.PCT);
});

test('procesarLabs prioriza priorRefsBySection sobre estándar en QS', () => {
  // Estándar Glu [70,100] marcaría 95 normal; prior hospitalario [70,90] lo marca.
  const res = procesarLabs(
    `
QUIMICA SANGUINEA
GLUCOSA EN SANGRE
N
95
mg/dL	
`.replace(/\s+/g, ' '),
    { priorRefsBySection: { QS: { Glu: [70, 90] } } }
  );
  const qs = (res.resLabs || []).find((l) => /^QS\b/.test(l));
  assert.ok(qs);
  assert.match(qs, /\bGlu 95\*/);
});

test('procesarLabs usa refs hospitalarias previas en QS/ESC sin columna de rangos', () => {
  const prior = {
    QS: { Glu: [74, 106], Cr: [0.55, 1.02] },
    ESC: { Cl: [98, 107], Na: [135, 145], K: [3.5, 5.1] },
  };
  const res = procesarLabs(QS_HILDA_SIN_REFS, { priorRefsBySection: prior });
  const qs = (res.resLabs || []).find((l) => /^QS\b/.test(l));
  const esc = (res.resLabs || []).find((l) => /^ESC\b/.test(l));
  assert.ok(qs);
  assert.match(qs, /\bCr 0\.5\*/);
  assert.match(qs, /\bGlu 98(?!\*)/);
  assert.ok(esc);
  assert.match(esc, /\bCl 109\.9\*/);
  // Persistir priors en el set para el siguiente pegado
  assert.deepEqual(res.refsBySection.QS.Cr, [0.55, 1.02]);
  assert.deepEqual(res.refsBySection.ESC.Cl, [98, 107]);
});

test('collectPriorRefsFromHistory acumula varias secciones', () => {
  const prior = collectPriorRefsFromHistory([
    { refsBySection: { QS: { Glu: [70, 105] }, BH: { Hb: [12, 16] } } },
    { refsBySection: { ESC: { Na: [135, 145] }, QS: { Cr: [0.5, 1.1] } } },
  ]);
  assert.deepEqual(prior.QS.Glu, [70, 105]);
  assert.deepEqual(prior.QS.Cr, [0.5, 1.1]);
  assert.deepEqual(prior.BH.Hb, [12, 16]);
  assert.deepEqual(prior.ESC.Na, [135, 145]);
  const merged = mergeRefsMap_(prior.QS, { Glu: [70, 100] });
  assert.deepEqual(merged.Glu, [70, 100]);
  assert.deepEqual(merged.Cr, [0.5, 1.1]);
});

test('mergeRefsBySection_ reporte gana y prior rellena', () => {
  const out = mergeRefsBySection_(
    { QS: { Glu: [70, 99] } },
    { QS: { Glu: [74, 106], Cr: [0.55, 1.02] }, ESC: { Cl: [98, 107] } }
  );
  assert.deepEqual(out.QS.Glu, [70, 99]);
  assert.deepEqual(out.QS.Cr, [0.55, 1.02]);
  assert.deepEqual(out.ESC.Cl, [98, 107]);
});

test('tendencias refs fold onto DEFAULT_* without overlapping extras', async () => {
  const { DEFAULT_LAB_REFS, DEFAULT_GASO_REFS } = await import('./labs-default-refs.mjs');
  const constants = await import('./features/tendencias-constants.mjs');
  assert.equal(constants.TEND_REF, undefined);
  assert.equal(constants.TEND_REF_GASES, undefined);
  const { TEND_REF_EXTRAS, TEND_GASO_EXTRAS } = constants;
  for (const key of Object.keys(TEND_REF_EXTRAS)) {
    assert.equal(DEFAULT_LAB_REFS[key], undefined, key);
  }
  for (const key of Object.keys(TEND_GASO_EXTRAS)) {
    assert.equal(DEFAULT_GASO_REFS[key], undefined, key);
  }
  const tendRef = { ...DEFAULT_LAB_REFS, ...TEND_REF_EXTRAS };
  const tendGases = { ...DEFAULT_GASO_REFS, ...TEND_GASO_EXTRAS };
  assert.deepEqual(tendRef.LCR_pH, [7.28, 7.42]);
  assert.deepEqual(tendRef.eTFG, [90, 130]);
  assert.deepEqual(tendGases.cAG, [8, 12]);
  assert.deepEqual(tendGases.pH, DEFAULT_GASO_REFS.pH);
});

test('buildRefsBySectionFromReport no inventa PCT sin estudio', () => {
  const refs = buildRefsBySectionFromReport(QS_HILDA_SIN_REFS);
  assert.ok(!refs.QS || !refs.QS.PCT);
});

// ── History saved before the range fix: a row without range («N/A») had stored the next
// row's range (pO2 → Lactato 0.9 - 1.9). Those sets must not keep misflagging later pastes.
/** Synthetic venous gas (same as scripts/golden/corpus/labs/gaso-venosa-solo.txt): pO2 has «N/A», Lactato follows. */
const GASO_VENOSA =
  "Expediente:\t9000017-4\tSolicitud:\t9000000024\tphi-scan: synthetic\n" +
  "Nombre:\tSIMULADO GENERICO CASOAM\tFecha Registro:\tMay 7 2026 6:43AM\n" +
  "Sexo:\tMASCULINO\tUbicación:\tSERVICIO CLÍNICO 1\n" +
  "Edad:\t58\tMedico:\tFICTICIO SINTETICO EJEMPLO A\n" +
  "\n" +
  "\n" +
  "GASOMETRIAS\n" +
  "GASOMETRIA VENOSA PARCIAL\n" +
  "Estudio\t\tResultado\tUnidades\tValor de Referencia\n" +
  "PH\t*\t7.39\t\t7.32 - 7.43\n" +
  "pCO2\tB\t35\tmmHg\t40 - 45\n" +
  "pO2\tA\t60\tmmHg\tN/A\n" +
  "Lactato\tB\t0.7\tmmol/L\t0.9 - 1.9\n" +
  "HCO3\tB\t21.2\tmmol/L\t24.0 - 30.0\n" +
  "EX. BASE\tB\t-3.4\tmmol/L\t-2.0 - 2.0\n" +
  "SAT 02\tA\t90\t%\t0 - 0\n" +
  "OBSERVACIONES\t*\tCa++ IONIZADO: 0.92 mmol/L\t&\n";
const POISONED_GAS_SET = { refsBySection: { GASES: { pH: [7.32, 7.43], pO2: [0.9, 1.9], Lactato: [0.9, 1.9] } } };

test('collectPriorRefsFromHistory drops a range copied from another row, keeps the real one', () => {
  const prior = collectPriorRefsFromHistory([POISONED_GAS_SET]);
  assert.equal(prior.GASES.pO2, undefined, 'pO2 0.9 - 1.9 is Lactato\'s range');
  assert.deepEqual(prior.GASES.Lactato, [0.9, 1.9]);
  assert.deepEqual(prior.GASES.pH, [7.32, 7.43]);
});

test('collectPriorRefsFromHistory keeps real ranges that two analytes share or that differ from the standard', () => {
  const prior = collectPriorRefsFromHistory([
    { refsBySection: { PFHs: { AST: [10, 42], ALT: [10, 42] }, GASES: { pO2: [25, 40], pCO2: [40, 45] } } },
  ]);
  assert.deepEqual(prior.PFHs.AST, [10, 42], 'AST and ALT really share 10 - 42');
  assert.deepEqual(prior.PFHs.ALT, [10, 42]);
  assert.deepEqual(prior.GASES.pO2, [25, 40], 'a venous pO2 range is not a copied one');
});

test('collectPriorRefsFromHistory: an older clean set still supplies pO2 after a poisoned one', () => {
  const prior = collectPriorRefsFromHistory([{ refsBySection: { GASES: { pO2: [80, 100] } } }, POISONED_GAS_SET]);
  assert.deepEqual(prior.GASES.pO2, [80, 100]);
});

test('mergeGasRefs_ (reprocessing an old set) drops the copied range from the set itself', () => {
  const merged = mergeGasRefs_({}, POISONED_GAS_SET.refsBySection.GASES);
  assert.equal(merged.pO2, undefined);
  assert.deepEqual(merged.Lactato, [0.9, 1.9]);
});

test('procesarLabs with poisoned history: pO2 90 is judged by the standard range, not 0.9 - 1.9', () => {
  const text = GASO_VENOSA.replace('pO2\tA\t60', 'pO2\tA\t90');
  const r = procesarLabs(text, { priorRefsBySection: collectPriorRefsFromHistory([POISONED_GAS_SET]) });
  assert.match(r.resLabs[0], /\bpO2 90(?!\*)/);
});
