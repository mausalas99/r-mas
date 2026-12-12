/**
 * A reference range belongs to its own SOME row. A row without one («N/A», empty) has no
 * range: it must never take the next row's. Until 2026-12 «pO2 60 mmHg N/A» took Lactato's
 * 0.9 - 1.9 and was flagged against it; any N/A row did the same with the row below.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extraerConRango, extraerConRangoSuero, extraerConRangoPanel } from './labs-extract.mjs';
import { procesarLabs } from './labs.js';
import { extractAllTroponinaFromText_ } from './labs-troponin.mjs';

const HEADER =
  'Expediente:\t9000095-7\tSolicitud:\t2605110244\n' +
  'Nombre:\tDEMO PROPIEDAD\tFecha Registro:\tApr 11 2026 9:42AM\n' +
  'Sexo:\tMASCULINO\tUbicación:\tSERVICIO DEMO\n' +
  'Edad:\t67\tMedico:\tSERVICIO DEMO\n\n';
const TABLE = 'Estudio\t\tResultado\tUnidades\tValor de Referencia\n';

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

const GASO_ROWS = 'pO2\tA\t60\tmmHg\tN/A\nLactato\tB\t0.7\tmmol/L\t0.9 - 1.9\n';

describe('extraerConRango: the range comes from the value\'s own row', () => {
  it('a row with «N/A» has no range, not the next row\'s', () => {
    assert.deepEqual(extraerConRango(['PO2 '], GASO_ROWS), { valor: '60', min: null, max: null });
    assert.deepEqual(extraerConRango(['LACTATO'], GASO_ROWS), { valor: '0.7', min: 0.9, max: 1.9 });
  });

  it('a row with an empty reference column has no range either', () => {
    const rows = 'SODIO\t\t*\t140\tmmol/L\t\nPOTASIO\t\t*\t4.0\tmmol/L\t3.6 - 5.0\n';
    assert.deepEqual(extraerConRango(['SODIO'], rows), { valor: '140', min: null, max: null });
    assert.deepEqual(extraerConRangoSuero(['SODIO'], rows), { valor: '140', min: null, max: null });
    assert.deepEqual(extraerConRangoPanel(['SODIO'], rows), { valor: '140', min: null, max: null });
  });

  it('a SOME row split over several lines keeps its range', () => {
    assert.deepEqual(extraerConRango(['SEGMENTADOS'], 'SEGMENTADOS\t\nA\n77\n%\t50 - 70\nLINFOCITOS\t\n17\n%\t20 - 40\n'), {
      valor: '77',
      min: 50,
      max: 70,
    });
  });

  it('digits inside a unit are not mistaken for the next row\'s result', () => {
    assert.deepEqual(extraerConRango(['WBC'], 'WBC\t\t*\t8.2\t10^3/uL\t4.00 - 11.00\n'), { valor: '8.2', min: 4, max: 11 });
    assert.deepEqual(extraerConRango(['DEPURACION'], 'DEPURACION\t\t*\t95\tmL/min/1.73m2\t90 - 120\n'), { valor: '95', min: 90, max: 120 });
  });

  it('a pasted value that is missing still never reads the range minimum as the result', () => {
    assert.deepEqual(extraerConRango(['SODIO'], 'SODIO\t\t*\t\tmmol/L\t135 - 145\n'), { valor: '---', min: null, max: null });
  });
});

describe('troponin rows', () => {
  it('troponin without a range does not take the next row\'s', () => {
    const hits = extractAllTroponinaFromText_('TROPONINA I (ALTA SENSIBILIDAD)\t*\t45\tng/L\tN/A\nCK-MB\t\t3.1\tng/mL\t0.6 - 6.3\n');
    assert.equal(hits.length, 1);
    assert.equal(hits[0].valor, '45');
    assert.equal(hits[0].min, null);
    assert.equal(hits[0].max, null);
  });

  it('troponin with its own range keeps it', () => {
    const hits = extractAllTroponinaFromText_('TROPONINA I (ALTA SENSIBILIDAD)\t*\t45\tng/L\t0 - 34\n');
    assert.equal(hits[0].min, 0);
    assert.equal(hits[0].max, 34);
  });
});

describe('procesarLabs: an N/A row is judged by the standard range, never its neighbour\'s', () => {
  it('chemistry: Na without a range is not flagged against K 3.6 - 5.0', () => {
    const text =
      HEADER +
      'QUIMICA CLINICA\nSODIO\n' + TABLE + 'SODIO\t\t*\t140\tmmol/L\tN/A\n' +
      'POTASIO\n' + TABLE + 'POTASIO\t\t*\t4.0\tmmol/L\t3.6 - 5.0\n';
    const r = procesarLabs(text);
    assert.deepEqual(r.resLabs, ['ESC\tNa 140 K 4']);
    assert.equal(r.refsBySection.ESC.Na, undefined, 'no range saved for Na');
    assert.deepEqual(r.refsBySection.ESC.K, [3.6, 5]);
  });

  it('venous gas: pO2 «N/A» saves no range and is judged by the standard pO2 range', () => {
    const corpus = GASO_VENOSA;
    const r = procesarLabs(corpus);
    assert.equal(r.refsBySection.GASES.pO2, undefined);
    assert.deepEqual(r.refsBySection.GASES.Lactato, [0.9, 1.9]);
    // 90 mmHg is inside the standard 83 - 100; it was flagged against Lactato's 0.9 - 1.9.
    const at90 = procesarLabs(corpus.replace('pO2\tA\t60', 'pO2\tA\t90'));
    assert.match(at90.resLabs[0], /\bpO2 90(?!\*)/);
  });
});
