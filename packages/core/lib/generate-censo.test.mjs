/**
 * Census PDF never loses a line with no mark. Synthetic data only.
 *   npm run test:one -- packages/core/lib/generate-censo.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFArray, decodePDFRawStream } from 'pdf-lib';
import { renderCensusPdf } from '../generate-censo.js';

/** Every drawn string with its baseline y, page by page. */
async function pdfLines(rows) {
  const pdf = await PDFDocument.load(await renderCensusPdf({ header: { mes: 'DEMO' }, rows }));
  const out = [];
  pdf.getPages().forEach((page, p) => {
    const c = page.node.Contents();
    const streams = c instanceof PDFArray ? c.asArray().map((r) => pdf.context.lookup(r)) : [c];
    for (const st of streams) {
      const src = Buffer.from(decodePDFRawStream(st).decode()).toString('latin1');
      for (const m of src.matchAll(/(-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9a-fA-F]*)>\s*Tj/g)) {
        out.push({ page: p, y: Number(m[2]), text: m[3].replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))) });
      }
    }
  });
  return out;
}

const row = (extra) => ({ num: '1', cama: '501-1', pacienteNombre: 'PACIENTE DEMO', dx: 'DX DEMO', ...extra });
const labLines = (n) => Array.from({ length: n }, (_, i) => `LAB${i + 1} ${i + 1}`);
const medLines = (n) => Array.from({ length: n }, (_, i) => `MED${i + 1} 1 MG`);
const markCount = (lines) => {
  const m = lines.map((l) => l.text.match(/^\+(\d+) más$/)).filter(Boolean);
  return m.length ? m.reduce((s, x) => s + Number(x[1]), 0) : 0;
};

test('censo pdf: labs taller than the other cells show every line', async () => {
  const labs = labLines(12);
  const text = (await pdfLines([row({ labs: labs.join('\n') })])).map((l) => l.text);
  for (const l of labs) assert.ok(text.includes(l), `missing ${l}`);
  assert.ok(!text.some((t) => /más$/.test(t)), 'no cut mark');
});

test('censo pdf: labs and meds over the page limit end with «+N más» and the real count', async () => {
  const labs = labLines(90);
  const meds = medLines(70);
  const drawn = await pdfLines([row({ labs: labs.join('\n'), meds: meds.join('\n') })]);
  const text = drawn.map((l) => l.text);
  const hiddenLabs = labs.filter((l) => !text.includes(l)).length;
  const hiddenMeds = meds.filter((l) => !text.includes(l)).length;
  assert.ok(hiddenLabs > 0 && hiddenMeds > 0, 'row is over the limit');
  assert.ok(text.includes(`+${hiddenLabs} más`), `labs mark +${hiddenLabs} más`);
  assert.ok(text.includes(`+${hiddenMeds} más`), `meds mark +${hiddenMeds} más`);
  // The shown lines are the first ones, in order: the mark closes the cell.
  assert.ok(text.includes(labs[0]) && text.includes(meds[0]));
});

test('censo pdf: no line is drawn below the page bottom', async () => {
  const drawn = await pdfLines([row({ labs: labLines(90).join('\n'), meds: medLines(70).join('\n'), pend: medLines(80).join('\n') })]);
  const low = drawn.filter((l) => !/^Pág\./.test(l.text) && l.y < 34);
  assert.deepEqual(low, [], 'text under the table bottom (y < 34) is off the paper');
});

test('censo pdf: many patients — every input line is shown or counted in a mark', async () => {
  const rows = Array.from({ length: 9 }, (_, i) =>
    row({ num: String(i + 1), pacienteNombre: `PACIENTE ${i + 1}`, labs: labLines(10 + i * 7).map((l) => `P${i + 1}${l}`).join('\n') }),
  );
  const drawn = await pdfLines(rows);
  const text = drawn.map((l) => l.text);
  const all = rows.flatMap((r) => r.labs.split('\n'));
  const hidden = all.filter((l) => !text.includes(l)).length;
  assert.equal(markCount(drawn), hidden);
  assert.ok(!drawn.some((l) => !/^Pág\./.test(l.text) && l.y < 34));
});
