'use strict';

// Named tags ({{edad}}) in the .docx templates, and the template check.
// Synthetic data only.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const JSZip = require('jszip');
const { esc, mergeSplitTags, checkTemplate, resolveTemplatePath } = require('./shared.js');
const { generateNoteBuffer, ORIG_INTERR } = require('./note.js');
const { generateIndicacionesBuffer } = require('./indicaciones.js');
const { generateListadoBuffer } = require('./listado.js');
const { fillNoteDocumentXml } = require('./note-xml-fill.js');
const { fillIndicacionesPatientFields } = require('./indicaciones-table-fill.js');

const docXml = async (buf) => (await JSZip.loadAsync(buf)).file('word/document.xml').async('string');
const runs = (xml) => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]);
const countRuns = (xml, val) => runs(xml).filter((t) => t === val).length;

/** Shipped template with its document.xml changed by `edit`, as a .docx buffer. */
async function editTemplate(fileName, edit, extraParts = {}) {
  const zip = await JSZip.loadAsync(fs.readFileSync(resolveTemplatePath(fileName)));
  zip.file('word/document.xml', edit(await zip.file('word/document.xml').async('string')));
  for (const [name, xml] of Object.entries(extraParts)) zip.file(name, xml);
  return zip.generateAsync({ type: 'nodebuffer' });
}

// Shipped templates use named tags. These give back the old templates, which
// marked each slot with a sample value instead.
const OLD_NOTE = {
  nombre: 'SINTETICO DE PRUEBA UNO', registro: '8100023-2', edad: '77', sexo: 'F', area: 'CIRUGÍA AB',
  servicio: 'MEDICINA INTERNA', cuarto: '440', cama: '05', fecha: '08/04/2026', hora: '09:00',
  interrogatorio: ORIG_INTERR, ta: '130/70', fr: '19', fc: '72', temp: '36', peso: '55.000',
  profesor: 'DRA. MÓNICA SANCHEZ',
  medico: 'MI KARLA PAOLA MONCADA, R3MI ALEXANDRA MAGAÑA, R2MI PAULINA GARCIA, R1MI MAURICIO SALAS,',
};
const OLD_INDICACIONES = {
  nombre: 'SINTETICO DE PRUEBA UNO', registro: '8100022-5', edad: '68', sexo: 'F', area: 'TRAUMATOLOGIA',
  servicio: 'MEDICINA INTERNA', cuarto: '419', cama: '1',
};
const untag = (xml, old) => xml.replace(/\{\{(\w+)\}\}/g, (m, n) => esc(old[n]));
function oldNote(xml) {
  const r3 = xml.lastIndexOf('<w:t></w:t>', xml.indexOf('{{medico}}')); // the old "R3" run
  return untag(`${xml.slice(0, r3)}<w:t>R3</w:t>${xml.slice(r3 + '<w:t></w:t>'.length)}`, OLD_NOTE);
}
const oldIndicaciones = (xml) => untag(xml, OLD_INDICACIONES);
const oldListado = (xml) => xml.replace(/\{\{(\w+)\}\}/g, (m, n) => `~~${n.toUpperCase()}~~`);

/** Every whole run whose text is `sample` gets `text` (first `max` only, if given). */
function swapRun(xml, sample, text, max = Infinity) {
  let n = 0;
  return xml.replace(/(<w:t(?: xml:space="preserve")?>)([^<]*)<\/w:t>/g, (m, open, t) =>
    t === sample && n++ < max ? `${open}${text}</w:t>` : m);
}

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
  evolucion: 'N: alerta\nV: sin datos de dificultad',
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
const NOTE_CONSTANTS = {
  ORIG_INTERR: 'X',
  ORIG_EVOL_LINES: [],
  ORIG_ESTUDIOS_LINES: [],
  TX_LEFT_ORIG: [],
  TX_RIGHT_ORIG: [],
  ORIG_MEDICO_SUFFIX: 'X',
};

describe('mergeSplitTags: a tag Word split across runs is joined', () => {
  it('"{{ed" + "ad}}" in one paragraph', () => {
    const xml = '<w:p><w:r><w:t>EDAD: {{ed</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>ad}} AÑOS</w:t></w:r></w:p>';
    assert.deepEqual(runs(mergeSplitTags(xml)), ['EDAD: {{edad}}', ' AÑOS']);
    assert.match(mergeSplitTags(xml), /<w:t xml:space="preserve"> AÑOS<\/w:t>/);
  });

  it('each brace in its own run', () => {
    const xml = '<w:p><w:r><w:t>{</w:t></w:r><w:r><w:t>{cuarto</w:t></w:r><w:r><w:t>}</w:t></w:r><w:r><w:t>}</w:t></w:r></w:p>';
    assert.deepEqual(runs(mergeSplitTags(xml)), ['{{cuarto}}', '', '', '']);
  });

  it('never joins runs of two paragraphs; no tag gives the same string', () => {
    const xml = '<w:p><w:r><w:t>{{ed</w:t></w:r></w:p><w:p><w:r><w:t>ad}}</w:t></w:r></w:p>';
    assert.equal(mergeSplitTags(xml), xml);
    const plain = '<w:p><w:r><w:t>sin etiquetas</w:t></w:r></w:p>';
    assert.equal(mergeSplitTags(plain), plain);
  });
});

describe('nota: named tags', () => {
  it('the tagged template and the old template give the same document', async () => {
    const template = await editTemplate('template.docx', oldNote);
    assert.deepEqual(await checkTemplate(template, 'nota'), []);
    const old = await docXml(await generateNoteBuffer({ patient: PATIENT, note: NOTE, template }));
    const tagged = await docXml(await generateNoteBuffer({ patient: PATIENT, note: NOTE }));
    assert.ok(!(await docXml(template)).includes('{{'), 'old template still has a tag');
    assert.equal(countRuns(old, '45'), 2, 'old template: age in both header copies');
    assert.equal(tagged, old);
    assert.ok(!tagged.includes('{{'), 'a tag was left in the output');
  });

  it('a tag split across runs is found and filled', async () => {
    const template = await editTemplate('template.docx', (xml) =>
      swapRun(xml, '{{edad}}', '{{ed</w:t></w:r><w:r><w:t>ad}}'));
    const xml = await docXml(await generateNoteBuffer({ patient: PATIENT, note: NOTE, template }));
    assert.equal(countRuns(xml, '45'), 2);
    assert.ok(!xml.includes('{{') && !xml.includes('ad}}'));
  });

  it('a template with a missing slot fails with the Spanish message (tagged and old)', async () => {
    for (const edit of [(xml) => swapRun(xml, '{{edad}}', '78'), (xml) => swapRun(oldNote(xml), '77', '78')]) {
      const template = await editTemplate('template.docx', edit);
      await assert.rejects(generateNoteBuffer({ patient: PATIENT, note: NOTE, template }),
        /Falta la etiqueta \{\{edad\}\} en la plantilla de la nota/);
    }
  });

  it('multi-line tags write one Word line break per line; tags win over sample values', () => {
    const xml =
      '<w:p><w:r><w:t>{{evolucion}}</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>{{tratamiento}}</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>{{edad}}</w:t></w:r><w:r><w:t>77</w:t></w:r><w:r><w:t>{{fr}}</w:t></w:r></w:p>';
    const out = fillNoteDocumentXml(xml, { edad: '19' }, {
      evolucion: 'N: alerta\nV: eupneico',
      tratamiento: ['Paracetamol', 'Omeprazol'],
      fr: '22',
    }, NOTE_CONSTANTS);
    assert.match(out, />N: ALERTA<\/w:t><w:br\/><w:t xml:space="preserve">V: EUPNEICO</);
    assert.match(out, />1\. PARACETAMOL<\/w:t><w:br\/><w:t xml:space="preserve">2\. OMEPRAZOL</);
    assert.deepEqual(runs(out).slice(-3), ['19', '77', '22']);
  });
});

describe('indicaciones: named tags', () => {
  const IND = { fecha: '2026-12-07', hora: '08:00', medicos: 'Dr. Prueba', dieta: 'Blanda', otros: [] };
  it('the tagged template and the old template give the same document', async () => {
    const template = await editTemplate('template_indicaciones.docx', oldIndicaciones);
    assert.deepEqual(await checkTemplate(template, 'indicaciones'), []);
    const old = await docXml(await generateIndicacionesBuffer({ patient: PATIENT, indicaciones: IND, template }));
    const tagged = await docXml(await generateIndicacionesBuffer({ patient: PATIENT, indicaciones: IND }));
    assert.match(old, /PACIENTE SINTETICO/);
    assert.equal(tagged, old);
  });

  it('the named tag wins when a slot is present both ways', () => {
    const xml = '<w:p><w:r><w:t>{{edad}}</w:t></w:r><w:r><w:t>68</w:t></w:r></w:p>';
    const out = fillIndicacionesPatientFields(xml, { edad: '40' }, 'MI', {
      ORIG_NOMBRE: 'x1', ORIG_REGISTRO: 'x2', ORIG_EDAD: '68', ORIG_SEXO: 'x3',
      ORIG_AREA: 'x4', ORIG_SERVICIO: 'x5', ORIG_CUARTO: 'x6', ORIG_CAMA: 'x7',
    });
    assert.deepEqual(runs(out), ['40', '68']);
  });
});

describe('listado: named tags', () => {
  const LISTADO = { activos: [{ fecha: '2026-12-01', descripcion: 'Neumonia' }], inactivos: [] };
  const MEDICOS = { profesor: 'Dra. Ejemplo', r4: 'Dr. Cuatro', r2: '', r1a: 'Dr. Uno', r1b: '' };
  it('{{tags}} give the same document as ~~sentinels~~, with or without the table marker', async () => {
    const oldTemplate = await editTemplate('template_listado.docx', oldListado);
    assert.deepEqual(await checkTemplate(oldTemplate, 'listado'), []);
    const old = await docXml(await generateListadoBuffer({ patient: PATIENT, listado: LISTADO, medicos: MEDICOS, template: oldTemplate }));
    for (const dropMarker of [false, true]) {
      const template = await editTemplate('template_listado.docx', (xml) =>
        (dropMarker ? xml.replace('<!--LISTADO_TABLE_BODY-->', '') : xml));
      const tagged = await docXml(await generateListadoBuffer({ patient: PATIENT, listado: LISTADO, medicos: MEDICOS, template }));
      assert.equal(tagged.replace('<!--LISTADO_TABLE_BODY-->', ''), old.replace('<!--LISTADO_TABLE_BODY-->', ''), `dropMarker=${dropMarker}`);
    }
    assert.match(old, /DR\. CUATRO|Dr\. Cuatro/);
  });
});

describe('checkTemplate', () => {
  for (const [file, gen] of [
    ['template.docx', 'nota'],
    ['template_indicaciones.docx', 'indicaciones'],
    ['template_listado.docx', 'listado'],
  ]) {
    it(`shipped ${file} has no problems`, async () => {
      assert.deepEqual(await checkTemplate(fs.readFileSync(resolveTemplatePath(file)), gen), []);
    });
  }

  it('lists every problem, each with a Spanish message', async () => {
    const buf = await editTemplate('template.docx', (xml) => {
      let out = swapRun(oldNote(xml), '77', '78'); // edad missing
      out = swapRun(out, '440', '441'); // cuarto missing
      out = swapRun(out, '09:00', '{{hroa}}'); // hora missing + unknown tag
      out = swapRun(out, 'CONTROL METABÓLICO', '{{fr}}'); // fr both ways; dx missing
      return out;
    }, { 'word/header1.xml': '<w:hdr><w:p><w:r><w:t>{{nombre}}</w:t></w:r></w:p></w:hdr>' });
    const problems = await checkTemplate(buf, 'nota');
    const got = problems.map((p) => `${p.kind}:${p.tag}`).sort();
    assert.deepEqual(got, [
      'doubled:fr', 'missing:cuarto', 'missing:diagnosticos', 'missing:edad', 'missing:hora',
      'outside:nombre', 'unknown:hroa',
    ]);
    const byTag = Object.fromEntries(problems.map((p) => [p.tag, p.message]));
    assert.match(byTag.edad, /^Falta la etiqueta \{\{edad\}\} en la plantilla de la nota\./);
    assert.match(byTag.fr, /«19»/);
    assert.match(byTag.hroa, /\{\{hroa\}\} no existe/);
    assert.match(byTag.nombre, /encabezado o pie de página/);
  });

  it('an unknown generator name and a file that is not a .docx get a clear error', async () => {
    await assert.rejects(checkTemplate(Buffer.from('x'), 'receta'), /Generador desconocido: receta/);
    await assert.rejects(checkTemplate(Buffer.from('no es docx'), 'nota'), /no es un archivo \.docx/);
  });
});
