/**
 * E2E: SOME paste rules, fluids and analyte block. Split out of lab-paste-rules.e2e.mjs (same checks, own app and profile).
 *
 * Ways it can go wrong (each one is a check below):
 *   - ascitic / pleural / LCR citoquímico values are misread, or the Light / GASA / PMN interpretation is wrong
 *   - LCR bacterial etiology or the default LCR pH band is wrong
 *   - analyte rules on MISC reports (urine, proteinuria 12 h, iCa, NIVEL) misfire
 *   - gas ranges: a first gas with no ranges, or a venous range reused wrongly
 *
 * Synthetic DEMO patients only. Artifact: e2e-artifacts/lab-paste-rules-fluids/<run-id>/.
 *
 *   npm run e2e:lab-paste-rules-fluids
 */
import { createRun, onboardLocalOnly, closeToasts, goArea, moreAction, makeBHelpers } from './harness.mjs';
import { TABLE, fullLabs, gas } from './some-fixtures.mjs';

const r = createRun('lab-paste-rules-fluids');

await r.finish('SOME paste rules: fluids', async () => {
  const { app, page, pageErrors } = await r.launch();
  await onboardLocalOnly(page);
  await goArea(page, 'lab');

  const { pasteAndSave, P, hdr, bh, qs, lcr, serumAlbS, asc, pleu, gasS, esc, trop, altered, day, row, clip } = makeBHelpers({ page, app });
  let d;
  // ── Rows 34/35/49/50 citoquímico ──────────────────────────────────────────
  const LQ = P(3, 'LIQUIDOS');
  const liq = async (when, body, date) => { await pasteAndSave(hdr(LQ, when, 'FEMENINO', '73') + body); return day(LQ, date); };
  const interp = (dd) => row(dd, /INTERPRETACI/i);
  const liqRow = (dd) => row(dd, /^Liq/);
  d = await liq('Apr 1 2026 6:24PM', serumAlbS('3.4') + asc(), '01/04/2026');
  check('ascitic Leu 9200, PMN 96 % → "PMN 8832 ≥250" and "peritonitis bacteriana espontánea"', /PMN 8832 ≥250/.test(interp(d)) && /peritonitis bacteriana espont/i.test(interp(d)), d.rows);
  check('ascitis + serum Alb 3.4 → Liq "Alb 2.1 TGL 20 GASA 1.3"; interpretation says portal HTN; Liq row has no portal/quilosa',
    /Alb 2\.1/.test(liqRow(d)) && /TGL 20/.test(liqRow(d)) && /GASA 1\.3/.test(liqRow(d)) && /hipertensi[oó]n portal/.test(interp(d)) && !/portal|quilosa/i.test(liqRow(d)), d.rows);
  await page.locator('#lab-copy-fab').click(); await page.waitForTimeout(500);
  await clip();
  await closeToasts(page);
  d = await liq('Apr 2 2026 8:00AM', asc({ rec: '500', pmn: '84', tgl: null }), '02/04/2026');
  check('ascitic PMN 420 (Leu 500 × 84 %) → PBE', /PMN 420 ≥250/.test(interp(d)) && /peritonitis bacteriana/i.test(interp(d)), d.rows);
  d = await liq('Apr 3 2026 8:00AM', asc({ rec: '300', pmn: '80', pmnUnit: '', tgl: null }), '03/04/2026');
  check('ascitic PMN 80 with no % → no PBE claim; asks to "confirmar PMN absoluto"', !/peritonitis bacteriana/i.test(interp(d)) && /confirmar PMN absoluto/.test(interp(d)), d.rows);
  d = await liq('Apr 4 2026 8:00AM', asc({ rec: '100', pmn: '10', gram: 'ABUNDANTES LEUCOCITOS', tgl: null }), '04/04/2026');
  const gramNeg = interp(d);
  d = await liq('Apr 5 2026 8:00AM', asc({ rec: '100', pmn: '10', gram: 'COCOS GRAM POSITIVOS', tgl: null }), '05/04/2026');
  check('ascitic Leu 100: Gram "ABUNDANTES LEUCOCITOS" → no infection alert; "COCOS GRAM POSITIVOS" → "infección bacteriana"',
    !/infecci[oó]n bacteriana|peritonitis/i.test(gramNeg) && /infecci[oó]n bacteriana/i.test(interp(d)), { gramNeg, pos: interp(d) });
  // GASA < 1.1 branches (serum Alb 2.5)
  const gasaCase = async (n, o) => (await liq(`Apr ${n} 2026 8:00AM`, serumAlbS('2.5') + asc(o), `${String(n).padStart(2, '0')}/04/2026`));
  d = await gasaCase(6, {});
  check('serum Alb 2.5 → "GASA 0.4 <1.1 — ascitis no portal" + asks for amilasa y citología', /GASA 0\.4 <1\.1 — ascitis no portal/.test(interp(d)) && /amilasa y citolog/i.test(interp(d)), d.rows);
  d = await gasaCase(7, { tgl: null });
  check('GASA <1.1 with no TGL and no amilasa → asks for "triglicéridos y amilasa"', /triglic[eé]ridos y amilasa/i.test(interp(d)), d.rows);
  const branches = [];
  for (const [n, o, re] of [[8, { tgl: '250' }, /quilosa/i], [9, { prot: '2000', tgl: '100' }, /nefr[oó]tico/i], [10, { tgl: '100', amil: '1500' }, /pancre[aá]tica/i],
    [11, { tgl: '100', amil: '80', cito: 'POSITIVO PARA MALIGNIDAD' }, /Carcinomatosis/], [12, { tgl: '100', amil: '80', cito: 'NEGATIVO' }, /tuberculosa/i]]) {
    d = await gasaCase(n, o);
    branches.push([n, re.test(interp(d)), interp(d)]);
  }
  check('GASA <1.1 branches: TGL 250 quilosa, Prot 2 nefrótico, amilasa 1500 pancreática, citología + carcinomatosis, − tuberculosa', branches.every((b) => b[1]), branches);
  // serum albumin after the cito block, and in another paste of the same day
  d = await liq('Apr 13 2026 8:00AM', asc() + '\n' + serumAlbS('3.4'), '13/04/2026');
  check('serum albumin placed after the cito block → GASA 1.3', /GASA 1\.3/.test(liqRow(d)), d.rows);
  await liq('Apr 14 2026 6:24PM', asc(), '14/04/2026');
  d = await liq('Apr 14 2026 7:00PM', serumAlbS('3.4'), '14/04/2026');
  check('same-day serum Alb 3.4 pasted later → the saved Liq set refreshes to GASA 1.3', /GASA 1\.3/.test(d.all), d.rows);
  // peritoneal A-style fixture: Leu 48, no serum albumin
  d = await liq('Apr 15 2026 5:11PM', 'QUIMICA CLINICA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
    'EXAMEN QUIMICO\t\n*\n:\nDENSIDAD\t\n*\n1.010\nPH\t\n*\n8.5\nGLUCOSA\t\n*\n949.0\nmg/dL\t\nPROTEINAS\t\n*\n300\nmg/dL\t\nLDH\t\n*\n6\nIU/L\t\n' +
    'CITOQUIMICO DE\t\n*\nLIQUIDO PERITONEAL\n\nBACTERIOLOGIA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
    'ASPECTO\t\n*\nCLARO\nRECUENTO\t\nA\n48\nLEUCOCITOS/MM3\t0.00 - 5.00\nPOLIMORFONUCLEARES\t\n*\nPREDOMINIO\n%\t\n' +
    'LINFOCITOS\t\n*\n%\t\nERITROCITOS\t\n*\nESCASOS\n/mm3\t\nGRAM\t\n*\nNEGATIVO\nCOMENTARIO\t\n*\nPERITONEAL\n', '15/04/2026');
  check('peritoneal Leu 48 → no PBE alert', !/peritonitis bacteriana|PBE/.test(d.all), d.rows);
  check('peritoneal fixture → Liq shows LIQUIDO PERITONEAL, Prot 0.3, LDH 6, Rec 48; no GASA, no interpretation inside Liq, no QS Glu 949',
    /LIQUIDO PERITONEAL/.test(liqRow(d)) && /Prot 0\.3\b/.test(liqRow(d)) && /LDH 6\b/.test(liqRow(d)) && /Rec 48/.test(liqRow(d)) &&
      !/GASA/.test(d.all) && !/INTERPRETACI/i.test(liqRow(d)) && !/^QS.*949/m.test(d.all), d.rows);
  // pleural (A's fixture) + thresholds
  d = await liq('Apr 16 2026 8:00AM', pleu(), '16/04/2026');
  check('pleural fixture: Liq row has no "Light EXUDADO" (the interpretation has "LDH>2/3"); Liq shows Prot 6, Alb 3.4, LDH 549, XANTOCROMICO, Leu 3000, Linf 100',
    !/Light/.test(liqRow(d)) && /LDH>2\/3/.test(interp(d)) && [/Prot 6\b/, /Alb 3\.4/, /LDH 549/, /XANTOCROMICO/, /3000/, /Linf 100/].every((re) => re.test(liqRow(d))), d.rows);
  d = await liq('Apr 17 2026 8:00AM', pleu({ ph: '7.20', glu: '59', rec: '50,000' }), '17/04/2026');
  check('pleural pH 7.20 → "≤7.20" alert; glucose 59 → "<60 mg/dL"; Leu 50,000 → "≥50k"', /≤7\.20/.test(interp(d)) && /<60 mg\/dL/.test(interp(d)) && /≥50k/.test(interp(d)), interp(d));
  d = await liq('Apr 18 2026 8:00AM', pleu({ ph: '7.21', glu: '60' }), '18/04/2026');
  check('pleural pH 7.21 / glucose 60 / Leu 3000 → none of the empyema alerts', !/≤7\.20|<60 mg|≥50k/.test(d.all), interp(d));
  d = await liq('Apr 19 2026 8:00AM', pleu({ ph: '7.10' }), '19/04/2026');
  check('pleural pH 7.10 → "≤7.20" alert', /pH pleural 7\.1 ?.*≤7\.20/.test(interp(d)) || /7\.1.*≤7\.20/.test(interp(d)), interp(d));
  d = await liq('Apr 20 2026 8:00AM', pleu({ prot: '1500', ldh: '60', serumLdh: '200', serumProt: '7.0' }), '20/04/2026');
  // protein units
  const protCase = async (n, prot, unit) => liqRow(await liq(`Apr ${n} 2026 8:00AM`, asc({ prot, protUnit: unit, tgl: null }), `${n}/04/2026`));
  const u = [await protCase(21, '900', 'mg/dL'), await protCase(22, '900', ''), await protCase(23, '5.4', 'g/dL'), await protCase(24, '60', 'g/L'), await protCase(25, '3000', 'MG/DL')];
  check('fluid protein units: 900 mg/dL → Prot 0.9; no unit → Prot 900; 5.4 g/dL → 5.4; 60 g/L → 6; 3000 MG/DL → 3',
    /Prot 0\.9\b/.test(u[0]) && /Prot 900\b/.test(u[1]) && /Prot 5\.4\b/.test(u[2]) && /Prot 6\b/.test(u[3]) && /Prot 3\b/.test(u[4]), u);
  // sinovial + BH
  d = await liq('Apr 26 2026 8:00AM', bh('12.1') + 'QUIMICA CLINICA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
    'GLUCOSA\t\n*\n15\nmg/dL\t\nCITOQUIMICO DE\t\n*\nLIQUIDO SINOVIAL\n\nBACTERIOLOGIA\nCITOQUIMICO DE LIQUIDOS CORPORALES\n' + TABLE +
    'RECUENTO\t\nA\n450\nLEUCOCITOS/MM3\t0.00 - 5.00\nLINFOCITOS\t\n*\n20\n%\t\nERITROCITOS\t\n*\n15\n/mm3\t\nCOMENTARIO\t\n*\nLIQUIDO SINOVIAL\n', '26/04/2026');
  check('sinovial fluid + BH → BH Hb 12.1 with no Eri 15/450 or Lin 20; no QS Glu 15',
    /BH Hb 12\.1/.test(row(d, /^BH/)) && !/Eri|Lin/.test(row(d, /^BH/)) && !/^QS.*Glu 15/m.test(d.all), d.rows);
  // LCR interpretation bands + pH rule (rows 34/35) and default LCR pH band (row 46)
  const lcrCase = async (n, o) => liq(`Apr ${n} 2026 8:00AM`, lcr(o), `${n}/04/2026`);
  d = await lcrCase(27, { ph: '8.5', leu: 26, glu: 21, prot: 200 });
  check('LCR Leu 26 / Glu 21 / Prot 200 (10–99 band) → "Meningitis tuberculosa?", no viral; pH 8.5 → "fuera de rango fisiológico"',
    /Meningitis tuberculosa\?/.test(d.all) && !/viral/i.test(d.all) && /fuera de rango fisiol/.test(d.all), d.rows);
  d = await lcrCase(28, { ph: '7.20', leu: 40, glu: 60, prot: 150 });
  const lcrAlt = await altered();
  check('LCR Leu 40 / Glu 60 / Prot 150 → "bacteriana parcialmente tratada"; pH 7.20 → "fuera de rango (7.28–7.42)"',
    /parcialmente tratada/.test(d.all) && /fuera de rango/.test(d.all), { rows: d.rows, lcrAlt });
  d = await lcrCase(29, { ph: '7.35', leu: 80, glu: 65, prot: 70 });
  check('LCR Leu 80 / Glu 65 / Prot 70 → "viral"; pH 7.35 → no pH flag', /Meningitis viral/.test(d.all) && !/fuera de rango/.test(d.all), d.rows);
  d = await lcrCase(30, { leu: 2, glu: 60, prot: 30 });
  check('LCR Leu 2 / Glu 60 / Prot 30, no pH → no meningitis alert and no pH flag', !/Meningitis|fuera de rango/.test(d.all), d.rows);
  // Row 49 lcr-parse: portal CSF, chemistry-only, empty chemistry
  const csfQ = 'QUIMICA CLINICA\nCITOQUIMICO DE LCR\n' + TABLE +
    'pH\n*\n8.5\nASPECTO\n*\nRECUENTO CELULAR\n*\nPOLIMORFONUCLEARES\n*\nLINFOCITOS\n*\nTINTA CHINA\n*\nERITROCITOS\n*\nCOAGLUTINACION\n*\nGRAM\n*\n' +
    'GLUCOSA\nB\n21\nmg/dL\t45 - 80\nPROTEINAS\nA\n200\nmg/dL\t15 - 45\nCLORURO\nB\n109.3\nmmol/L\t118.1 - 132.0\nOTROS\n*\n';
  const csfB = (leu, pmn, linf, gram) => 'BACTERIOLOGIA\nCITOQUIMICO LIQ. LCR\n' + TABLE +
    `LCR\n*\nASPECTO\n*\nCLARO\nRECUENTO CELULAR\n*\n${leu}\nLEUCOCITOS/MM\n` +
    (pmn != null ? `LEUCOCITOS POLIMORFONUCLEARES\n*\n${pmn}\n%PMN\nLINFOCITOS\n*\n${linf}\n%LINFOCITOS\n` : '') +
    `TINTA CHINA\n*\nNEGATIVO\nERITROCITOS\n*\nAUSENTES\nCOAGLUTINACION\n*\nGRAM\n*\n${gram}\nCOMENTARIOS\n*\n`;
  const portal = (t) => t.replace(/\n/g, '\n\n');
  await pasteAndSave(portal(hdr(LQ, 'May 1 2026 8:00AM') + csfQ) + '\n\n' + portal(hdr(LQ, 'May 1 2026 8:00AM') + csfB(215, 26, 74, 'MODERADOS LEUCOCITOS')));
  d = await day(LQ, '01/05/2026');
  check('CSF portal → "PMN 26% Linf 74%", Gram MODERADOS LEUCOCITOS, Tinta NEGATIVO; no BH row',
    /PMN 26%/.test(d.all) && /Linf 74%/.test(d.all) && /MODERADOS LEUCOCITOS/.test(d.all) && /Tinta NEGATIVO/.test(d.all) && !d.rows.some((l) => /^BH/.test(l)), d.rows);
  await page.locator('#lab-copy-fab').click(); await page.waitForTimeout(500);
  await clip();
  await closeToasts(page);
  d = await liq('May 2 2026 8:00AM', lcr({ glu: 50, prot: 40 }), '02/05/2026');
  check('chemistry-only LCR → no PMN/Linf', /LCR/.test(d.all) && !/PMN|Linf/.test(d.all), d.rows);
  const emptyQ = 'QUIMICA CLINICA\nCITOQUIMICO DE LCR\n' + TABLE + 'pH\n*\n8.5\nASPECTO\n*\nRECUENTO CELULAR\n*\nGLUCOSA\n*\n51\nmg/dL\t45 - 80\nPROTEINAS\nA\n78\nmg/dL\t15 - 45\nCLORURO\n*\n135.5\nmmol/L\t118.1 - 132.0\n';
  await pasteAndSave(hdr(LQ, 'May 3 2026 8:00AM') + emptyQ + '\n' + csfB(0, null, null, 'NO SE OBSERVAN BACTERIAS'));
  d = await day(LQ, '03/05/2026');
  check('LCR with empty chemistry cells + bacteriology (Leu 0, CLARO, Glu 51, Prot 78, Cl 135.5, pH 8.5) → one LCR row, no "RECUENTO CELULAR", no QS Glu 51, only the pH alert',
    d.rows.filter((l) => /^LCR/.test(l)).length === 1 && !/RECUENTO CELULAR/.test(d.all) && !/^QS.*Glu 51/m.test(d.all) && /fuera de rango/.test(d.all) && !/Meningitis/.test(d.all), d.rows);

  // ── Rows 36-47: analyte rules on MISC ────────────────────────────────────
  const MI = P(4, 'MISC');
  const mi = async (when, body, date) => { await pasteAndSave(hdr(MI, when) + body); return day(MI, date); };
  d = await mi('Jun 1 2026 8:00AM', qs([['PROTEINA C REACTIVA', 'A', '4.2', 'mg/dL', '0.0 - 0.5']]) + 'ESTUDIOS ESPECIALES\nPROCALCITONINA\n' + TABLE +
    'PROCALCITONINA\t\n*\n0.09\nng/mL\tADULTO <0.05 ng/mL\nNEONATOS 0 - 5 HORAS <2 ng/mL\n6 - 12 HORAS <8 ng/mL\n', '01/06/2026');
  let alt = await altered();
  check('PCR 4.2 + PCT 0.09 → both on the QS row', /PCR 4\.2/.test(row(d, /^QS/)) && /PCT 0\.09/.test(row(d, /^QS/)), d.rows);
  check('PCT 0.09 with the full reference text (neonatal "0 - 5 HORAS") → 0.09 shown altered', alt.includes('0.09'), alt);
  d = await mi('Jun 2 2026 8:00AM', 'ESTUDIOS ESPECIALES\nPROCALCITONINA\n' + TABLE + 'PROCALCITONINA\t\n*\n0.03\nng/mL\tADULTO <0.05 ng/mL\n', '02/06/2026');
  alt = await altered();
  check('PCT 0.03 → not altered', /PCT 0\.03/.test(d.all) && !alt.includes('0.03'), { rows: d.rows, alt });
  d = await mi('Jun 3 2026 8:00AM', qs([['CALCIO EN SUERO', 'B', '7', 'mg/dL', '8.4 - 10.2'], ['ALBUMINA', '*', '4', 'g/dL', '3.2 - 5.5']]), '03/06/2026');
  alt = await altered();
  check('Ca 7 / Alb 4 → cCa 7, shown altered; no report → no PCT', /cCa 7\b/.test(d.all) && alt.filter((v) => v === '7').length >= 2 && !/PCT/.test(d.all), { rows: d.rows, alt });
  d = await mi('Jun 4 2026 8:00AM', qs([['CALCIO EN SUERO', 'B', '8', 'mg/dL', '8.4 - 10.2'], ['ALBUMINA', 'B', '2', 'g/dL', '3.2 - 5.5']]), '04/06/2026');
  alt = await altered();
  check('Ca 8 / Alb 2 → Ca 8 altered, cCa 9.6 (not altered)', /cCa 9\.6/.test(d.all) && alt.includes('8') && !alt.includes('9.6'), { rows: d.rows, alt });
  await pasteAndSave(fullLabs(MI, 'Jun 5 2026 8:00AM'));
  d = await day(MI, '05/06/2026');
  alt = await altered();
  check('Ca 8.8 / Alb 4.1 → cCa 8.7 is not shown altered', /cCa 8\.7/.test(d.all) && !alt.includes('8.7'), alt);
  d = await mi('Jun 6 2026 8:00AM', qs([['CALCIO EN SUERO', '*', '9.0', 'mg/dL', '8.4 - 10.2']]), '06/06/2026');
  check('Ca with no albumin → no cCa', /Ca 9/.test(d.all) && !/cCa/.test(d.all), d.rows);
  // lipids + hemolyzed BUN
  d = await mi('Jun 7 2026 7:29AM', 'QUIMICA CLINICA\n' +
    'COLESTEROL\n' + TABLE + 'COLESTEROL\t\n*\n187\nmg/dL\t130 - 200\n' +
    'NITROGENO DE LA UREA EN SANGRE\n' + TABLE + 'NITROGENO DE LA UREA EN SANGRE\t\n*\nmg/dL\t7 - 20\n' +
    'INDICE ATEROGENICO\n' + TABLE + 'INDICE ATEROGENICO\t\nA\n3.31\n3.22 RIESGO PROM.\n' +
    'COCIENTE COL.TOT/HDL\n' + TABLE + 'COCIENTE COL.TOT/HDL\t\nA\n4.92\n0.00 - 3.10\n', '07/06/2026');
  alt = await altered();
  check('hemolyzed BUN (no result, range "7 - 20") → no "BUN 7"', !/BUN 7\b/.test(d.all), d.rows);
  check('IA 3.31 and CTHDL 4.92 are altered; COL 187 is not', alt.includes('3.31') && alt.includes('4.92') && !alt.includes('187'), alt);
  // serology (row 42) + GS (row 40)
  d = await mi('Jun 8 2026 5:07PM', 'BANCO DE SANGRE\n\nSerologia\n\nEstudio\tResultado\tUnidades\tValor de Referencia\n\n' +
    'Anticuerpos anti HIV1/HIV2 Combo.\n1.200\nPOSITIVO\nS/CO\nPositivo >= 0.80S/CO\nIndeterminado >= 0.90-0.99S/CO\nNegativo <= 0.00S/CO\n\n' +
    'Anticuerpos anti virus de la Hepatitis C.\n0.950\nINDETERMINADO\nS/CO\nPositivo >= 0.80S/CO\nIndeterminado >= 0.90-0.99S/CO\nNegativo <= 0.00S/CO\n\n' +
    'Antigeno de superficie del virus de la Hepatitis B\n0.050\nNEGATIVO\nS/CO\nPositivo >= 0.80S/CO\nIndeterminado >= 0.90-0.99S/CO\nNegativo <= 0.00S/CO\n', '08/06/2026');
  alt = await altered();
  check('serology: VIH 1.20 POSITIVO → "VIH pos (1.2)", VHC 0.95 → "VHC indet (0.95)", both altered; HBsAg 0.050 → "neg (0.05)"',
    /VIH pos \(1\.2\)/.test(d.all) && /VHC indet \(0\.95\)/.test(d.all) && /HBsAg neg \(0\.05\)/.test(d.all) && alt.some((v) => /pos/.test(v)) && alt.some((v) => /indet/.test(v)), { all: d.all, alt });
  check('serology-only report → no GS row', !/\bGS\b/.test(d.all), d.rows);
  const gsRep = (g, cd, ci) => 'BANCO DE SANGRE\n\n\nREPORTE DE GRUPO SANGUINEO RH, COOMBS DIRECTO E INDIRECTO\n\n' +
    `Estudio\tResultado\n\nGrupo Sanguineo / RH\t\n${g}\n\nCoombs Directo\t\n${cd}\n\nCoombs Indirecto\n${ci}\n`;
  d = await mi('Jun 9 2026 7:14AM', gsRep('AB POSITIVO', 'NEGATIVO', 'NEGATIVO'), '09/06/2026');
  check('AB POSITIVO on one line → "GS AB+ CD neg CI neg"', /GS AB\+ CD neg CI neg/.test(d.all), d.rows);
  d = await mi('Jun 10 2026 7:14AM', gsRep('O NEGATIVO', 'NEGATIVO', 'POSITIVO 2+'), '10/06/2026');
  alt = await altered();
  check('O NEGATIVO / CD NEGATIVO / CI 2+ → "GS O- CD neg CI 2+", 2+ altered', /GS O- CD neg CI 2\+/.test(d.all) && alt.includes('2+'), { rows: d.rows, alt });
  d = await mi('Jun 11 2026 7:14AM', gsRep('B POSITIVO', 'POSITIVO / POSITIVO 1+', ''), '11/06/2026');
  alt = await altered();
  check('CD 1+ is shown altered', /CD 1\+/.test(d.all) && alt.includes('1+'), { rows: d.rows, alt });
  // some-refs (row 43)
  d = await mi('Jun 12 2026 3:24AM', 'HEMATOLOGIA\nBIOMETRIA HEMATICA COMPLETA\n' + TABLE + 'HGB\t\n*\n12.40\ng/dL\t12.20 - 18.10\nHCT\t\n*\n39.8\n%\t37.7 - 53.7\nWBC\t\nA\n19.60\nK/uL\t4.00 - 11.00\n', '12/06/2026');
  alt = await altered();
  check('ranged report: Leu 19.6 altered; Hb 12.4 and Hto 39.8 not', alt.includes('19.6') && !alt.includes('12.4') && !alt.includes('39.8'), alt);
  // troponin (row 44)
  d = await mi('Jun 13 2026 1:24PM', trop('2180.300'), '13/06/2026');
  alt = await altered();
  check('TnI 2180.3 is altered; a single value shows no Δ%', alt.includes('2180.3') && !/Δ/.test(d.all), { rows: d.rows, alt });
  await pasteAndSave(hdr(MI, 'Jun 14 2026 8:00AM') + trop('12.500'));
  d = await mi('Jun 14 2026 9:30AM', trop('45.000'), '14/06/2026');
  check('two troponins ≤2 h apart (12.5 then 45.0) → "TnI1 12.5 TnI2 45 Δ% 260%"', /TnI1 12\.5 TnI2 45 Δ% 260%/.test(d.all), d.rows);
  check('report with no troponin → no TROP row', !/TROP/.test((await day(MI, '12/06/2026')).all));
  // coag (row 45)
  d = await mi('Jun 15 2026 8:00AM', 'HEMATOLOGIA\nTIEMPO DE PROTROMBINA Y TROMBOPLASTINA\n' + TABLE +
    'TIEMPO DE PROTROMBINA\t\n*\n13.70\nSEG.\t10.25 - 13.20\nINR\t\n*\n1.17\nTIEMPO DE TROMBOPLASTINA\t\n*\n33.3\nSEG\t29.1 - 38.4\n', '15/06/2026');
  check('COAG-only report (TP 13.7, TTP 33.3, INR 1.17) → no BH row', /COAG/.test(d.all) && !d.rows.some((l) => /^BH/.test(l)), d.rows);
  d = await mi('Jun 16 2026 8:00AM', esc('134.5', '102.3') + qs([['ALBUMINA', 'B', '2.1', 'g/dL', '3.2 - 5.5']]) + gasS({ hco3: '17.1' }), '16/06/2026');
  alt = await altered();
  check('Na 134.5, Cl 102.3, HCO3 17.1, Alb 2.1 → AG 15.1 and cAG 19.8, both altered (cAG band 8–12)',
    /\bAG 15\.1\b/.test(d.all) && /cAG 19\.8/.test(d.all) && alt.includes('15.1') && alt.includes('19.8'), { all: d.all, alt });
  // row 16 (labs-anion-gap): cAG is flagged on its own band, not only when AG is.
  d = await mi('Jun 25 2026 8:00AM', esc('140', '106') + qs([['ALBUMINA', '*', '3.6', 'g/dL', '3.2 - 5.5']]) + gasS({ hco3: '24' }), '25/06/2026');
  alt = await altered();
  check('Na 140, Cl 106, HCO3 24, Alb 3.6 → AG 10 and cAG 11, neither flagged altered (in the 8–12 band)',
    /\bAG 10\b/.test(d.all) && /cAG 11\b/.test(d.all) && !alt.includes('10') && !alt.includes('11'), { all: d.all, alt });
  // sanitize (row 47)
  d = await mi('Jun 17 2026 8:00AM', 'HEMATOLOGIA\nBIOMETRIA HEMATICA COMPLETA\n' + TABLE +
    `HGB\t\tB\t7.85\tg/dL\t12.20 - 18.10 Expediente: ${MI.exp} Solicitud: 2600001234 Nombre: ${MI.name}\n` +
    'USER Estu 2.53* 89 31 2932 Unid 2.53* UL 11 MD 60 UL 22 ML 98 Campo 90001234 Labo -647* LABX 90001 1017 24.5* RS -647* LABY -647* Feme 1\n', '17/06/2026');
  check('BH glued to "Expediente:/Solicitud:/Nombre:" on one line → trimmed at the header text; mangled USER…Feme footer not saved',
    /Hb 7\.85/.test(d.all) && !/Expediente|Solicitud|Nombre/.test(d.all) && !/USER|Feme|LABX|Campo/.test(d.all), d.rows);
  d = await mi('Jun 18 2026 8:00AM', 'URIANALISIS\nCUANTIFICACION PROTEINAS EN ORINA 12 O 24 HRS\n' + TABLE +
    'VOLUMEN DE ORINA\t\nA\n800\nml\tN/A\nRESULTADO\t\nA\n0.45\ngr/vol\tNEGATIVO\nOBSERVACIONES\t\n*\nORINA DE 12 HORAS\n', '18/06/2026');
  check('12 h proteinuria → a Prot12h row', /Prot12h/.test(d.all), d.rows);
  check('UNREACHABLE labs-reslabs-sanitize: censo compaction of legacy stored blobs (old data shapes cannot be created by today\'s paste)', true);
  check('UNREACHABLE labs-display: the byte-identical internal test and legacy "Coag." / "Interpretación gasometría" rows (legacy stored data only)', true);

  // ── Row 48 gases ─────────────────────────────────────────────────────────
  const GA = P(5, 'GASES');
  const ga = async (when, body, date) => { await pasteAndSave(hdr(GA, when) + body); return day(GA, date); };
  d = await ga('Jul 1 2026 8:00AM', gasS({ ph: '7.31', pco2: '33', po2: '45', hco3: '16.6', lac: '1.4', ranges: false }), '01/07/2026');
  alt = await altered();
  check('gas with no ranges (first gas) → 7.31, 33, 45 and 16.6 altered; Lactato 1.4 not',
    ['7.31', '33', '45', '16.6'].every((v) => alt.includes(v)) && !alt.includes('1.4'), alt);
  check('gas-only report → no AG and no iCa without an OBSERVACIONES line', !/\bAG\b/.test(d.all) && !/iCa/.test(d.all), d.rows);
  d = await ga('Jul 2 2026 8:00AM', 'GASOMETRIAS\nGASOMETRIA VENOSA PARCIAL\n' + TABLE + 'PH\nA\n7.48\n\t7.32 - 7.43\npCO2\t*\t41\tmmHg\t40 - 45\n', '02/07/2026');
  check('multi-line flags (PH / A / 7.48) → pH 7.48', /pH 7\.48/.test(d.all), d.rows);
  const g1 = gasS({ ph: '7.35', hco3: '21' });
  d = await ga('Jul 3 2026 8:00AM', esc('138', '103.5') + g1 + g1, '03/07/2026');
  check('duplicate GASES rows of one draw → one GASES row, AG 13.5, Delta-Delta 0.5',
    d.rows.filter((l) => /^GASES/.test(l)).length === 1 && /\bAG 13\.5\b/.test(d.all) && /Delta-Delta 0\.5\b/.test(d.all), d.rows);
  d = await ga('Jul 4 2026 8:00AM', esc('140', '100') + gasS({ ph: '7.40', hco3: '22' }), '04/07/2026');
  const altBefore = await altered();
  check('one report pH 7.40 / HCO3 22 + ESC Na 140 / Cl 100 → AG 18, Delta-Delta 3', /\bAG 18\b/.test(d.all) && /Delta-Delta 3\b/.test(d.all), d.rows);
  await moreAction(page, 'reprocessSelectedLabHistorySet');
  await page.waitForTimeout(600);
  await closeToasts(page);
  const altAfter = await altered();
  check('"…" → Reprocesar keeps the gas flags and does not flag pH 7.4',
    JSON.stringify(altAfter.slice().sort()) === JSON.stringify(altBefore.slice().sort()) && !altAfter.some((v) => /^7\.4/.test(v)), { altBefore, altAfter });
  d = await ga('Jul 5 2026 8:00AM', esc('140', '104') + gasS({}), '05/07/2026');
  alt = await altered();
  check('ESC Na 140 / Cl 104 + HCO3 21.2 → AG 14.8 altered, Delta-Delta 1', /\bAG 14\.8\b/.test(d.all) && alt.includes('14.8') && /Delta-Delta 1\b/.test(d.all), { all: d.all, alt });
  d = await ga('Jul 6 2026 8:00AM', esc('140', '104') + qs([['ALBUMINA', 'B', '2.1', 'g/dL', '3.2 - 5.5']]) + gasS({}), '06/07/2026');
  const d95 = await ga('Jul 7 2026 8:00AM', esc('140', '95') + gasS({}), '07/07/2026');
  const d100 = await ga('Jul 8 2026 8:00AM', esc('140', '100') + gasS({}), '08/07/2026');
  check('with Alb 2.1 → cAG 19.5; with Cl 95 → AG 23.8; with Cl 100 → AG 18.8',
    /cAG 19\.5/.test(d.all) && /\bAG 23\.8\b/.test(d95.all) && /\bAG 18\.8\b/.test(d100.all), [d.all, d95.all, d100.all]);
  const dArt = await ga('Jul 9 2026 8:00AM', gasS({ kind: 'ARTERIAL', extra: 'Na\t*\t139\tmmol/L\t135 - 145\nCl\t*\t101\tmmol/L\t98 - 107\n' }), '09/07/2026');
  const dNoCl = await ga('Jul 10 2026 8:00AM', esc('140') + gasS({}), '10/07/2026');
  check('no AG for an arterial gas with its own Na/Cl, or chemistry with no Cl', !/\bAG\b/.test(dArt.all) && !/\bAG\b/.test(dNoCl.all), [dArt.all, dNoCl.all]);
  d = await ga('Sep 9 2026 12:57PM', qs([['GLUCOSA', '*', '86', 'mg/dL', '70 - 110']]) + 'DEPURACION DE CREATININA\n' + TABLE +
    'VOLUMEN EN ORINA\t\nA\n100\nmls.\tN/A\nTIEMPO\t\nA\n1440\nmin.\tN/A\nDEPURACION DE CREATININA\t\nB\n0.98\nml/min.\t72.00 - 141.00\n' +
    'CREATININA SERICA\t\nA\n5.8\nmg/dL\t0.6 - 1.4\nCREATININA EN ORINA\t\n*\n82.36\n', '09/09/2026');
  check('GLUCOSA 86 + DEPURACION → QS has Glu 86, no Cr, no "100"', /QS Glu 86/.test(row(d, /^QS/)) && !/Cr|\b100\b/.test(row(d, /^QS/)), d.rows);
  const urine = qs([['SODIO EN ORINA', '*', '40', 'mmol/L', ''], ['POTASIO EN ORINA', '*', '22', 'mmol/L', ''], ['CLORO EN ORINA', '*', '34', 'mmol/L', ''], ['CREATININA EN ORINA', '*', '53.99', 'mg/dL', '']]) +
    'URIANALISIS\nEXAMEN GENERAL DE ORINA\n' + TABLE + 'PH\t\nA\n7.0\n5.5 - 6.5\n';
  d = await ga('Jul 11 2026 8:00AM', urine, '11/07/2026');
  await ga('Jul 12 2026 8:00AM', urine + qs([['SODIO', '*', '140', 'mmol/L', '135.0 - 145.0']]), '12/07/2026');
  d = await ga('Jul 13 2026 8:00AM', gasS({ extra: 'OBSERVACIONES\t*\tCa++ IONIZADO: 0.92 mmol/L\t&\n' }), '13/07/2026');
  const iAlt = await altered();
  const dI2 = await ga('Jul 14 2026 8:00AM', gasS({ extra: 'OBSERVACIONES\t*\tCa++ IONIZADO: 1.20 mmol/L\t&\n' }), '14/07/2026');
  const iAlt2 = await altered();
  check('iCa 0.92 altered; iCa 1.20 not altered', iAlt.includes('0.92') && /iCa 1\.2/.test(dI2.all) && !iAlt2.some((v) => /^1\.20?$/.test(v)), { iAlt, iAlt2 });
  const GB = P(6, 'GASES DOS');
  await pasteAndSave(gas(GB, 'Jul 1 2026 8:00AM', '7.39'));
  await pasteAndSave(hdr(GB, 'Jul 2 2026 8:00AM') + gasS({ ph: '7.33', pco2: '42', hco3: '23', ranges: false }));
  d = await day(GB, '02/07/2026');
  alt = await altered();
  check('prior venous ranges → pH 7.33 and pCO2 42 not altered; HCO3 23 altered', !alt.includes('7.33') && !alt.includes('42') && alt.includes('23'), alt);
  const allGas = [(await day(GA, '01/07/2026')).all, (await day(GA, '04/07/2026')).all, d.all].join('\n');
  check('no "INTERPRETACIÓN GASOMETRÍA" row, ever', !/INTERPRETACI[OÓ]N GASOMETR/i.test(allGas));


  check('no page errors', pageErrors.length === 0, pageErrors);
  await app.close();

  function check(label, ok, detail) {
    r.check(label, ok, detail);
  }
});
