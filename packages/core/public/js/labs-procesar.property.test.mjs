/**
 * Property-based tests for the SOME lab parser (procesarLabs).
 *
 * Instead of hand-picked reports, fast-check builds thousands of SOME reports
 * from the real row shapes (random subset of analytes, random values, random
 * flags, random whitespace noise) and checks rules that must always hold:
 *   - every pasted value comes out under its own label, unchanged
 *   - a value is flagged abnormal (*) exactly when it is outside its reference range,
 *     including values sitting on a limit
 *   - each row keeps its own reference range; a row without one never borrows a neighbour's
 *   - no analyte that was not pasted is ever reported
 *   - Windows line endings / trailing spaces do not change the result
 *   - the order of the study blocks does not change the result
 *   - a mangled report (lines dropped, duplicated, cut) never crashes the parser
 *
 * A failure prints the shrunk counterexample report: paste it into the app.
 * Seeded so CI is reproducible; set FC_SEED / FC_RUNS to explore further.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { procesarLabs } from './labs.js';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { DEMO_SOME_LAB_REPORT, OLDER_DEMO_SOME_LAB_REPORT } from './tour-demo-some-lab.mjs';
import { buildEstudiosCopyLinesFromLabSets } from './lab-history-format.mjs';

const { generateNoteBuffer } = createRequire(import.meta.url)('../../lib/doc-generators/note.js');

const SEED = Number(process.env.FC_SEED || 20260927);
const RUNS = Number(process.env.FC_RUNS || 300);
const opts = (extra) => ({ seed: SEED, numRuns: RUNS, ...extra });

const HEADER =
  'Expediente:\t9000095-7\tSolicitud:\t2605110244\n' +
  'Nombre:\tDEMO PROPIEDAD\tFecha Registro:\tApr 11 2026 9:42AM\n' +
  'Sexo:\tMASCULINO\tUbicación:\tSERVICIO DEMO\n' +
  'Edad:\t67\tMedico:\tSERVICIO DEMO\n\n';
const TABLE = 'Estudio\t\tResultado\tUnidades\tValor de Referencia\n';

/**
 * Chemistry analytes, one study block each (the SOME "QUIMICA CLINICA" shape).
 * label/section = how procesarLabs prints them; [min, max, decimals] = value range.
 */
const CHEM = [
  { study: 'GLUCOSA EN SANGRE', row: 'GLUCOSA EN SANGRE', unit: 'mg/dL', ref: '60 - 100', section: 'QS', label: 'Glu', range: [40, 600, 0] },
  { study: 'NITROGENO DE LA UREA EN SANGRE', row: 'NITROGENO DE LA UREA EN SANGRE', unit: 'mg/dL', ref: '7 - 20', section: 'QS', label: 'BUN', range: [3, 150, 0] },
  { study: 'CREATININA EN SANGRE', row: 'CREATININA EN SANGRE', unit: 'mg/dL', ref: '0.6 - 1.4', section: 'QS', label: 'Cr', range: [0.3, 12, 2] },
  { study: 'ACIDO URICO EN SANGRE', row: 'ACIDO URICO EN SANGRE', unit: 'mg/dL', ref: '4.8 - 8.7', section: 'QS', label: 'AU', range: [1, 15, 1] },
  { study: 'COLESTEROL', row: 'COLESTEROL', unit: 'mg/dL', ref: '130 - 200', section: 'QS', label: 'COL', range: [80, 400, 0] },
  { study: 'TRIGLICERIDOS', row: 'TRIGLICERIDOS', unit: 'mg/dL', ref: '35 - 150', section: 'QS', label: 'TGL', range: [30, 900, 0] },
  { study: 'SODIO', row: 'SODIO', unit: 'mmol/L', ref: '135.0 - 145.0', section: 'ESC', label: 'Na', range: [110, 170, 0] },
  { study: 'CLORO', row: 'CLORO', unit: 'mmol/L', ref: '101.0 - 110.0', section: 'ESC', label: 'Cl', range: [80, 130, 0] },
  { study: 'POTASIO', row: 'POTASIO', unit: 'mmol/L', ref: '3.6 - 5.0', section: 'ESC', label: 'K', range: [2, 8, 1] },
  { study: 'FOSFORO EN SANGRE', row: 'FOSFORO', unit: 'mg/dL', ref: '2.5 - 4.6', section: 'ESC', label: 'F', range: [1, 9, 1] },
  { study: 'AST(ASPARTATO AMINOTRANSFERASA)', row: 'AST(ASPARTATO AMINOTRANSFERASA)', unit: 'UI/L', ref: '10 - 42', section: 'PFHs', label: 'AST', range: [5, 900, 0] },
  { study: 'ALT ALANIN AMINO TRANSFERASA', row: 'ALT ALANIN AMINO TRANSFERASA', unit: 'UI/L', ref: '10 - 42', section: 'PFHs', label: 'ALT', range: [5, 900, 0] },
  { study: 'ALP FOSFATASA ALCALINA', row: 'ALP FOSFATASA ALCALINA', unit: 'UI/L', ref: '38 - 126', section: 'PFHs', label: 'FA', range: [20, 900, 0] },
  { study: 'LDH DESHIDROGENASA LACTICA', row: 'LDH DESHIDROGENASA LACTICA', unit: 'UI/L', ref: '91 - 180', section: 'PFHs', label: 'LDH', range: [80, 2000, 0] },
];

/** Blood count rows (one BIOMETRIA HEMATICA table). */
const BH = [
  { row: 'HGB', unit: 'g/dL', ref: '12.20 - 18.10', label: 'Hb', range: [4, 20, 1] },
  { row: 'HCT', unit: '%', ref: '37.7 - 53.7', label: 'Hto', range: [12, 60, 1] },
  { row: 'MCV', unit: 'fL', ref: '80 - 97', label: 'VCM', range: [60, 120, 0] },
  { row: 'WBC', unit: 'K/uL', ref: '4.00 - 11.00', label: 'Leu', range: [0.5, 60, 2] },
  { row: 'PLT', unit: 'K/uL', ref: '142.00 - 424.00', label: 'Plt', range: [5, 900, 0] },
];

const FLAGS = ['*', 'A', 'B'];

function valueArb([min, max, decimals]) {
  const scale = 10 ** decimals;
  return fc.integer({ min: Math.round(min * scale), max: Math.round(max * scale) }).map((n) => (n / scale).toFixed(decimals));
}

/** A pasted reference range «0.6 - 1.4» → [0.6, 1.4]. */
const refLimits = (ref) => ref.split('-').map((x) => Number(x.trim()));

/**
 * Values that sit on a reference limit or one printed step outside it, mixed with random
 * ones: an off-by-one in the abnormal flag only shows exactly there.
 */
function limitBiasedValueArb(spec) {
  const [lo, hi] = refLimits(spec.ref);
  const d = spec.range[2];
  const step = 10 ** -d;
  const edges = [lo - step, lo, hi, hi + step].filter((v) => v > 0).map((v) => v.toFixed(d));
  return fc.oneof(valueArb(spec.range), fc.constantFrom(...edges));
}

/**
 * A random, well-formed SOME report: a subset of chemistry studies (random order) + optional BH.
 * @param {(spec: object) => fc.Arbitrary<string>} valueFor
 * @param {(spec: object) => fc.Arbitrary<string>} [refFor] the row's «Valor de Referencia»
 */
const reportArbWith = (valueFor, refFor = (s) => fc.constant(s.ref)) => fc
  .record({
    chem: fc.subarray(CHEM, { minLength: 1 }).chain((specs) =>
      fc.tuple(
        fc.shuffledSubarray(specs, { minLength: specs.length, maxLength: specs.length }),
        fc.tuple(...specs.map((s) => fc.tuple(valueFor(s), fc.constantFrom(...FLAGS), refFor(s)))),
      ).map(([order, vals]) =>
        order.map((s) => {
          const [value, flag, ref] = vals[specs.indexOf(s)];
          return { ...s, value, flag, ref };
        }),
      ),
    ),
    bh: fc.option(
      fc.tuple(...BH.map((s) => fc.tuple(valueFor(s), fc.constantFrom(...FLAGS), refFor(s)))).map((vals) =>
        BH.map((s, i) => ({ ...s, value: vals[i][0], flag: vals[i][1], ref: vals[i][2] })),
      ),
      { nil: null },
    ),
  })
  .map(({ chem, bh }) => {
    let text = HEADER;
    if (bh) {
      text += 'HEMATOLOGIA\nBIOMETRIA HEMATICA COMPLETA\n' + TABLE;
      for (const r of bh) text += `${r.row}\t\t${r.flag}\t${r.value}\t${r.unit}\t${r.ref}\n`;
      text += '\n';
    }
    text += 'QUIMICA CLINICA\n';
    for (const r of chem) text += `${r.study}\n${TABLE}${r.row}\t\t${r.flag}\t${r.value}\t${r.unit}\t${r.ref}\n`;
    return { text, chem, bh };
  });

const reportArb = reportArbWith((s) => valueArb(s.range));

/** "QS\tGlu 94 Cr 1.35 ..." lines → { 'QS|Glu': 94, ... } (flags like "*" stripped). */
function readValues(res) {
  const out = {};
  for (const line of res.resLabs || []) {
    const [section, rest = ''] = String(line).split('\t');
    for (const m of rest.matchAll(/([A-Za-z][A-Za-z/%]*)\s+(-?\d+(?:\.\d+)?)\*?/g)) out[`${section}|${m[1]}`] = Number(m[2]);
  }
  return out;
}

/** "QS\tGlu 94* Cr 1.35 ..." lines → { 'QS|Glu': true, 'QS|Cr': false, ... } (true = flagged abnormal). */
function readFlags(res) {
  const out = {};
  for (const line of res.resLabs || []) {
    const [section, rest = ''] = String(line).split('\t');
    for (const m of rest.matchAll(/([A-Za-z][A-Za-z/%]*)\s+(-?\d+(?:\.\d+)?)(\*?)/g)) out[`${section}|${m[1]}`] = m[3] === '*';
  }
  return out;
}

const pasted = ({ chem, bh }) => [
  ...chem.map((r) => ({ key: `${r.section}|${r.label}`, value: Number(r.value), row: r.row, ref: r.ref })),
  ...(bh || []).map((r) => ({ key: `BH|${r.label}`, value: Number(r.value), row: r.row, ref: r.ref })),
];

test('every pasted value comes out under its own label, unchanged', () => {
  fc.assert(
    fc.property(reportArb, (rep) => {
      const got = readValues(procesarLabs(rep.text));
      for (const p of pasted(rep)) {
        assert.ok(p.key in got, `${p.row} (${p.key}) missing from output`);
        assert.equal(got[p.key], p.value, `${p.row}: pasted ${p.value}, got ${got[p.key]}`);
      }
    }),
    opts(),
  );
});

test('the abnormal flag (*) is set exactly when the value is outside its pasted reference range', () => {
  // The SOME flag column (*, A, B) is random on purpose: R+ must flag from the range, not copy it.
  const specs = new Map([...CHEM.map((s) => [`${s.section}|${s.label}`, s]), ...BH.map((s) => [`BH|${s.label}`, s])]);
  fc.assert(
    fc.property(reportArbWith(limitBiasedValueArb), (rep) => {
      const flags = readFlags(procesarLabs(rep.text));
      for (const p of pasted(rep)) {
        const [lo, hi] = refLimits(specs.get(p.key).ref);
        const outside = p.value < lo || p.value > hi;
        assert.equal(flags[p.key], outside, `${p.row} ${p.value} with range ${lo}–${hi}: ${outside ? 'must' : 'must not'} be flagged`);
      }
    }),
    opts(),
  );
});

test('a row keeps exactly its own reference range; a row without one («N/A») borrows none', () => {
  fc.assert(
    fc.property(reportArbWith((s) => valueArb(s.range), (s) => fc.constantFrom(s.ref, 'N/A')), (rep) => {
      const refs = procesarLabs(rep.text).refsBySection || {};
      for (const p of pasted(rep)) {
        const [section, label] = p.key.split('|');
        const got = refs[section] && refs[section][label];
        if (p.ref === 'N/A') assert.equal(got, undefined, `${p.row} has no range but got ${JSON.stringify(got)}`);
        else assert.deepEqual(got, refLimits(p.ref), `${p.row}: range ${p.ref}`);
      }
    }),
    opts(),
  );
});

test('no analyte that was not pasted is ever reported (derived values aside)', () => {
  // Derived: BUN/CR needs BUN+Cr, eTFG needs Cr — only allowed when their inputs were pasted.
  const derived = { 'QS|BUN/CR': ['QS|BUN', 'QS|Cr'], 'QS|eTFG': ['QS|Cr'] };
  fc.assert(
    fc.property(reportArb, (rep) => {
      const keys = new Set(pasted(rep).map((p) => p.key));
      for (const k of Object.keys(readValues(procesarLabs(rep.text)))) {
        if (derived[k]) {
          assert.ok(derived[k].every((d) => keys.has(d)), `${k} reported without its inputs`);
          continue;
        }
        assert.ok(keys.has(k), `${k} reported but never pasted`);
      }
    }),
    opts(),
  );
});

test('Windows line endings and trailing spaces do not change the result', () => {
  fc.assert(
    fc.property(reportArb, fc.constantFrom('\r\n', '\n'), fc.constantFrom('', ' ', '  \t'), (rep, eol, trail) => {
      const noisy = rep.text.split('\n').map((l) => (l ? l + trail : l)).join(eol);
      assert.deepEqual(procesarLabs(noisy).resLabs, procesarLabs(rep.text).resLabs);
    }),
    opts(),
  );
});

test('the order of study blocks does not change the result', () => {
  fc.assert(
    fc.property(reportArb, fc.integer(), (rep, salt) => {
      const reversed = { ...rep, chem: [...rep.chem].sort((a, b) => ((a.label.length * 31 + salt) % 7) - ((b.label.length * 31 + salt) % 7)) };
      let text = HEADER;
      if (rep.bh) {
        text += 'HEMATOLOGIA\nBIOMETRIA HEMATICA COMPLETA\n' + TABLE;
        for (const r of rep.bh) text += `${r.row}\t\t${r.flag}\t${r.value}\t${r.unit}\t${r.ref}\n`;
        text += '\n';
      }
      text += 'QUIMICA CLINICA\n';
      for (const r of reversed.chem) text += `${r.study}\n${TABLE}${r.row}\t\t${r.flag}\t${r.value}\t${r.unit}\t${r.ref}\n`;
      assert.deepEqual(readValues(procesarLabs(text)), readValues(procesarLabs(rep.text)));
    }),
    opts(),
  );
});

test('a mangled report (lines dropped, duplicated, cut, junk inserted) never crashes the parser', () => {
  const lines = DEMO_SOME_LAB_REPORT.split('\n');
  const edit = fc.oneof(
    fc.record({ kind: fc.constant('drop'), at: fc.nat() }),
    fc.record({ kind: fc.constant('dup'), at: fc.nat() }),
    fc.record({ kind: fc.constant('cut'), at: fc.nat(), len: fc.nat({ max: 40 }) }),
    fc.record({ kind: fc.constant('junk'), at: fc.nat(), text: fc.string({ maxLength: 30 }) }),
  );
  fc.assert(
    fc.property(fc.array(edit, { maxLength: 12 }), (edits) => {
      const ls = [...lines];
      for (const e of edits) {
        const i = e.at % Math.max(1, ls.length);
        if (e.kind === 'drop') ls.splice(i, 1);
        else if (e.kind === 'dup') ls.splice(i, 0, ls[i] ?? '');
        else if (e.kind === 'cut') ls[i] = String(ls[i] ?? '').slice(0, e.len);
        else ls.splice(i, 0, e.text);
      }
      const res = procesarLabs(ls.join('\n'));
      assert.ok(res && Array.isArray(res.resLabs));
    }),
    opts(),
  );
});

// ── Scorecard fuzz: a value is parsed exactly, or not reported. Never changed. ──
const FUZZ_RUNS = Number(process.env.FC_FUZZ_RUNS || 10000);
const UNIT_VARIANTS = {
  'mg/dL': ['mg/dl', 'MG/DL', 'mg / dL', 'mg/dL ', 'mg%'],
  'mmol/L': ['mmol/l', 'mEq/L', 'MMOL/L', 'mmol / L'],
  'UI/L': ['U/L', 'ui/l', 'IU/L', 'UI / L'],
  'g/dL': ['g/dl', 'G/DL', 'g/L'],
  'K/uL': ['10^3/uL', 'x10³/µL', 'k/ul', '10e3/uL'],
};
const mangleArb = fc.record({
  decimalComma: fc.boolean(),
  unit: fc.nat({ max: 5 }),
  pad: fc.constantFrom('', ' ', '  ', ' \t'),
  noTabs: fc.boolean(),
  cutAfterValue: fc.boolean(),
  refComma: fc.boolean(),
});

/** One analyte row with a mangle applied. Value digits are never touched except the decimal mark. */
function mangledRow(r, m) {
  const value = m.decimalComma ? r.value.replace('.', ',') : r.value;
  const variants = UNIT_VARIANTS[r.unit] || [];
  const unit = variants.length ? variants[m.unit % (variants.length + 1)] ?? r.unit : r.unit;
  const ref = m.refComma ? r.ref.replace(/\./g, ',') : r.ref;
  const cols = [r.row, '', r.flag, value, ...(m.cutAfterValue ? [] : [unit, ref])].map((c) => m.pad + c + m.pad);
  return cols.join(m.noTabs ? '   ' : '\t');
}

test(`fuzz ${FUZZ_RUNS}: mangled pastes never change or lose a value`, () => {
  const mangledReportArb = fc.tuple(reportArb, fc.array(mangleArb, { minLength: 40, maxLength: 40 })).map(([rep, ms]) => {
    let text = HEADER;
    let i = 0;
    if (rep.bh) {
      text += 'HEMATOLOGIA\nBIOMETRIA HEMATICA COMPLETA\n' + TABLE;
      for (const r of rep.bh) text += mangledRow(r, ms[i++ % ms.length]) + '\n';
      text += '\n';
    }
    text += 'QUIMICA CLINICA\n';
    for (const r of rep.chem) text += `${r.study}\n${TABLE}${mangledRow(r, ms[i++ % ms.length])}\n`;
    return { rep, text };
  });
  fc.assert(
    fc.property(mangledReportArb, ({ rep, text }) => {
      const got = readValues(procesarLabs(text));
      for (const p of pasted(rep)) {
        // Every mangle here keeps the value readable, so it must come out exact (never changed, never lost).
        assert.ok(p.key in got, `${p.row} (${p.key}) lost`);
        assert.equal(got[p.key], p.value, `${p.row}: pasted ${p.value}, got ${got[p.key]}`);
      }
    }),
    { seed: SEED, numRuns: FUZZ_RUNS },
  );
});

// ── Round trip: paste → parse → note .docx → read back → every value is still there ──
const PAIR = /([A-Za-z][A-Za-z/%]*)\s+(-?\d+(?:\.\d+)?)/g;
const pairsOf = (lines) => {
  const out = new Set();
  for (const line of lines) {
    const rest = String(line).split('\t').slice(1).join(' ');
    for (const m of rest.matchAll(PAIR)) out.add(`${m[1].toUpperCase()} ${m[2]}`);
  }
  return out;
};

async function docxRoundTrip(text) {
  const { resLabs } = procesarLabs(text);
  const estudios = buildEstudiosCopyLinesFromLabSets([{ id: 'rt', fecha: '11/04/2026', hora: '09:42', resLabs }]).join('\n');
  const buf = await generateNoteBuffer({ patient: { nombre: 'DEMO PROPIEDAD' }, note: { estudios } });
  const xml = await (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
  const docText = xml.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  return { resLabs, docText };
}

function missingInDocx({ resLabs, docText }) {
  return [...pairsOf(resLabs)].filter((p) => !docText.includes(p));
}

test('round trip: demo SOME reports → .docx keeps every parsed value', async () => {
  for (const [name, text] of [['demo', DEMO_SOME_LAB_REPORT], ['older demo', OLDER_DEMO_SOME_LAB_REPORT]]) {
    const rt = await docxRoundTrip(text);
    assert.ok(pairsOf(rt.resLabs).size > 10, `${name}: parser found too few values`);
    assert.deepEqual(missingInDocx(rt), [], `${name}: value lost on the way to .docx`);
  }
});

test('round trip: fuzzed pastes → .docx keeps every parsed value', async () => {
  const samples = fc.sample(reportArb, { seed: SEED, numRuns: Number(process.env.FC_RT_RUNS || 150) });
  const t0 = performance.now();
  for (const rep of samples) {
    const rt = await docxRoundTrip(rep.text);
    assert.deepEqual(missingInDocx(rt), [], `value lost on the way to .docx\n${rep.text}`);
    for (const p of pasted(rep)) assert.ok(rt.docText.includes(`${p.key.split('|')[1].toUpperCase()} ${p.value}`), `${p.row} ${p.value} not in .docx`);
  }
  const perPaste = (performance.now() - t0) / samples.length;
  assert.ok(perPaste < 200, `parse → .docx took ${perPaste.toFixed(0)} ms per paste`);
});
