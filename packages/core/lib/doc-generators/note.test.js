'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');
const { generateNoteBuffer } = require('./note.js');

async function readDocumentXml(buf) {
  const zip = await JSZip.loadAsync(buf);
  return zip.file('word/document.xml').async('string');
}

/** Text of every <w:t> run, in order. */
const runs = (xml) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]);
const countRuns = (xml, val) => runs(xml).filter((t) => t === val).length;

const fill = async (patient, note) => readDocumentXml(await generateNoteBuffer({ patient, note }));

// Synthetic only.
const PATIENT = {
  nombre: 'Paciente Sintetico',
  registro: '1234567-8',
  edad: '45',
  sexo: 'M',
  area: 'Urgencias',
  servicio: 'Medicina Interna',
  cuarto: '312',
  cama: '2',
};
const NOTE = {
  fecha: '07/12/2026',
  hora: '10:30',
  interrogatorio: 'Masculino sintetico de 45 años con neumonia.',
  evolucion: 'N: alerta\nV: sin datos de dificultad\nHD: estable',
  estudios: '01.12.26\nGlu 90 Cr 0.8',
  diagnosticos: ['Neumonia', 'DM2'],
  ta: '120/80',
  fr: '22',
  fc: '80',
  temp: '36.5',
  peso: '70',
  tratamiento: ['Paracetamol 1 g VO cada 8 h'],
  medico: 'Dr. Prueba',
  profesor: 'Dra. Ejemplo',
};

describe('nota: a value written early is never taken for a later anchor', () => {
  it('age "19" stays in both header copies when FR is "22"', async () => {
    const xml = await fill({ ...PATIENT, edad: '19' }, { ...NOTE, fr: '22' });
    assert.equal(countRuns(xml, '19'), 2);
    assert.equal(countRuns(xml, '22'), 1);
  });

  it('room "19" stays in both header copies when FR is "22"', async () => {
    const xml = await fill({ ...PATIENT, cuarto: '19' }, { ...NOTE, fr: '22' });
    assert.equal(countRuns(xml, '19'), 2);
    assert.equal(countRuns(xml, '22'), 1);
  });

  it('a value equal to another sample anchor is not overwritten', async () => {
    const cases = [
      // [field override, value that must survive, expected run count]
      [{ patient: { edad: '440' } }, '440', 2], // age vs room anchor '440'
      [{ note: { fecha: '09:00' } }, '09:00', 1], // fecha vs hora anchor '09:00'
      [{ note: { interrogatorio: '77' } }, '77', 2], // interrogatorio (text box + its fallback copy) vs age anchor '77'
      [{ note: { evolucion: '130/70' } }, '130/70', 2], // evolucion line (two copies) vs TA anchor
      [{ note: { ta: '19' } }, '19', 1], // TA vs FR anchor '19'
    ];
    for (const [over, val, n] of cases) {
      const xml = await fill({ ...PATIENT, ...over.patient }, { ...NOTE, ...over.note });
      assert.equal(countRuns(xml, val), n, `${JSON.stringify(over)}: "${val}" overwritten`);
    }
  });
});

describe('nota: no template sample value is left after fill (catalog 13.2)', () => {
  const SAMPLES_WHOLE_RUN = ['77', '440'];
  const SAMPLES_ANYWHERE = ['8100023-2', 'CIRUGÍA AB', '08/04/2026', '09:00', '130/70'];
  for (const [label, patient, note] of [
    ['full synthetic record', PATIENT, NOTE],
    ['empty record', {}, {}],
  ]) {
    it(label, async () => {
      const xml = await fill(patient, note);
      const text = runs(xml);
      for (const s of SAMPLES_WHOLE_RUN) {
        assert.ok(!text.some((t) => t.trim() === s), `sample "${s}" left in output`);
      }
      const all = text.join('\n');
      for (const s of SAMPLES_ANYWHERE) assert.ok(!all.includes(s), `sample "${s}" left in output`);
    });
  }
});

describe('nota: interrogatorio keeps its line breaks (catalog 13.5)', () => {
  it('each typed line becomes a Word line break, not a raw newline', async () => {
    const xml = await fill(PATIENT, { ...NOTE, interrogatorio: 'linea uno\nlinea dos\r\n\nlinea tres' });
    assert.ok(!runs(xml).some((t) => /[\r\n]/.test(t) && /LINEA/.test(t)), 'raw newline inside <w:t>');
    const i = xml.indexOf('>LINEA UNO</w:t>');
    assert.ok(i !== -1, 'first line missing');
    const tail = xml.slice(i, xml.indexOf('LINEA TRES', i));
    assert.equal(tail.match(/<w:br\/>/g)?.length, 3);
    assert.match(tail, />LINEA DOS<\/w:t>/);
  });
});
