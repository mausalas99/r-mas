'use strict';

const { esc, replaceT, upper, tagNames, fillTags } = require('./shared.js');

const RPR_NORMAL =
  '<w:rPr><w:color w:val="231F20"/><w:spacing w:val="6"/>' +
  '<w:sz w:val="23"/><w:lang w:val="es-ES"/></w:rPr>';

function findParagraphs(xml) {
  const paragraphs = [];
  const re = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let m;
  while ((m = re.exec(xml)) !== null) {
    paragraphs.push(m[0]);
  }
  return paragraphs;
}

/** The template has a fixed number of slots: fold any extra lines into the last one, never drop them. */
function fitSlots(lines, n) {
  return lines.length <= n ? lines : [...lines.slice(0, n - 1), lines.slice(n - 1).join(' | ')];
}

function getTx(tratamiento, i) {
  return i < tratamiento.length ? upper(tratamiento[i]) : '';
}

function normalizeLines(raw) {
  if (!raw) return [];
  return String(raw)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => upper(l));
}

function normalizeStringList(value) {
  if (Array.isArray(value)) {
    return value.map((d) => String(d).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split('\n')
      .map((d) => d.trim())
      .filter(Boolean);
  }
  return [];
}

const TEMPLATE_HEADER_NAME = 'SINTETICO DE PRUEBA UNO';

/** Sample values of the old template, each standing for one slot. */
const NOTE_SAMPLES = {
  nombre: TEMPLATE_HEADER_NAME,
  registro: '8100023-2',
  area: 'CIRUGÍA AB',
  servicio: 'MEDICINA INTERNA',
  edad: '77',
  sexo: 'F',
  cuarto: '440',
  cama: ' 05',
  fecha: '08/04/2026',
  hora: '09:00',
  dx1: 'CONTROL METABÓLICO',
  dx2: 'ABSCESO HEPÁTICO EN LÓBULO HEPÁTICO IZQUIERDO',
  ta: '130/70',
  fr: '19',
  fc: '72  ',
  temp: ' 36°C',
  peso: ' 55.000',
  profesor: 'DRA. MÓNICA SANCHEZ',
};

/**
 * The template holds the header twice (a text box's mc:Choice and its
 * mc:Fallback copy). Fill each copy in its own slice, so the Fallback never
 * keeps the template's sample patient.
 */
function fillPatientHeader(xml, patient, replaceTBound, tags, headerKey) {
  const starts = [];
  for (let i = xml.indexOf(headerKey); i !== -1; i = xml.indexOf(headerKey, i + 1)) starts.push(i);
  if (starts.length < 2) return fillPatientHeaderCopy(xml, patient, replaceTBound, tags);
  let out = fillPatientHeaderCopy(xml.slice(0, starts[1]), patient, replaceTBound, tags);
  for (let k = 1; k < starts.length; k += 1) {
    out += fillPatientHeaderCopy(xml.slice(starts[k], starts[k + 1]), patient, replaceTBound, tags);
  }
  return out;
}

function fillPatientHeaderCopy(xml, patient, replaceTBound, tags) {
  const nombre = upper(patient.nombre || '');
  const registro = patient.registro || '';
  const edad = String(patient.edad || '');
  const sexo = patient.sexo || '';
  const area = upper(patient.area || '');
  const servicio = upper(patient.servicio || '');
  const cuarto = patient.cuarto || '';
  const cama = patient.cama || '';

  // Mark every anchor before writing any value: area "MEDICINA INTERNA" must
  // not be taken for the servicio anchor (it swapped ÁREA and SERVICIO).
  const slots = [
    ['nombre', nombre],
    ['registro', registro],
    ['area', area],
    ['servicio', servicio],
  ].filter(([tag]) => !tags.has(tag));
  let out = xml;
  slots.forEach(([tag], i) => { out = out.replace(NOTE_SAMPLES[tag], `\uE000${i}\uE000`); });
  slots.forEach(([, val], i) => { out = out.replace(`\uE000${i}\uE000`, () => esc(val)); });
  if (!tags.has('edad')) out = replaceTBound(out, NOTE_SAMPLES.edad, edad);
  if (!tags.has('sexo')) out = out.replace(`<w:t>${NOTE_SAMPLES.sexo}</w:t>`, `<w:t>${esc(sexo)}</w:t>`);
  if (!tags.has('cuarto')) out = replaceTBound(out, NOTE_SAMPLES.cuarto, cuarto);
  if (!tags.has('cama')) {
    out = out.replace(
      `<w:t xml:space="preserve">${NOTE_SAMPLES.cama}</w:t>`,
      `<w:t xml:space="preserve"> ${esc(cama)}</w:t>`,
    );
  }
  return out;
}

function fillNoteDateTime(xml, note, replaceTBound, tags) {
  let out = xml;
  if (!tags.has('fecha')) out = replaceTBound(out, NOTE_SAMPLES.fecha, note.fecha || '');
  if (!tags.has('hora')) out = replaceTBound(out, NOTE_SAMPLES.hora, note.hora || '');
  return out;
}

function fillLineReplacements(xml, lines, origLines, replaceTBound) {
  let out = xml;
  lines = fitSlots(lines, origLines.length);
  for (let i = 0; i < origLines.length; i += 1) {
    const newVal = i < lines.length ? lines[i] : '';
    out = replaceTBound(out, origLines[i], newVal);
  }
  return out;
}

function stripLabPrefixes(xml) {
  let out = xml;
  for (const prefix of ['QS', 'ESC', 'BH', 'PFHs']) {
    out = out.replace(
      new RegExp(`<w:t(?:\\s[^>]*)?>${prefix}</w:t>\\s*<w:tab/>`, 'g'),
      '<w:t></w:t>',
    );
  }
  return out;
}

function buildDiagnosticos(note) {
  let diagnosticos = normalizeStringList(note.diagnosticos);
  const dx1 = diagnosticos.length > 0 ? upper(diagnosticos[0]) : '';
  let dx2 = diagnosticos.length > 1 ? upper(diagnosticos[1]) : '';
  if (diagnosticos.length > 2) {
    dx2 += ` | ${diagnosticos.slice(2).map((d) => upper(d)).join(' | ')}`;
  }
  return { dx1, dx2 };
}

function fillVitals(xml, note, replaceTBound, tags) {
  let out = xml;
  if (!tags.has('ta')) out = replaceTBound(out, NOTE_SAMPLES.ta, note.ta || '');
  if (!tags.has('fr')) out = replaceTBound(out, NOTE_SAMPLES.fr, note.fr || '');
  const direct = [
    ['fc', `${esc(note.fc || '')}  `],
    ['temp', ` ${esc(note.temp || '')}°C`],
    ['peso', ` ${esc(note.peso || '')}`],
  ];
  for (const [tag, text] of direct) {
    if (tags.has(tag)) continue;
    out = out.replace(`<w:t xml:space="preserve">${NOTE_SAMPLES[tag]}</w:t>`, `<w:t xml:space="preserve">${text}</w:t>`);
  }
  return out;
}

function fillTratamiento(xml, tratamiento, txLeftOrig, txRightOrig) {
  const paragraphs = findParagraphs(xml);
  if (paragraphs.length <= 68) {
    throw new Error('template.docx: párrafo P68 no encontrado');
  }
  const p68 = paragraphs[68];
  const pprMatch = p68.match(/<w:pPr>[\s\S]*?<\/w:pPr>/);
  const ppr68Str = pprMatch ? pprMatch[0] : '';

  const tx0 = getTx(tratamiento, 0);
  const tx5 = getTx(tratamiento, 5);
  const left1 = tx0 ? `1. ${tx0}` : '1. ___________________________________';
  const right6 = tx5 ? `6. ${tx5}` : '6. ___________________________________';

  const p68New =
    `<w:p><w:pPr>${ppr68Str}</w:pPr>` +
    `<w:r>${RPR_NORMAL}<w:t xml:space="preserve">${esc(left1)}${'  '.repeat(10)}</w:t></w:r>` +
    `<w:r>${RPR_NORMAL}<w:t>${esc(right6)}</w:t></w:r>` +
    '</w:p>';
  let out = xml.replace(p68, p68New);

  for (let i = 0; i < txLeftOrig.length; i += 1) {
    const orig = txLeftOrig[i];
    const tx = getTx(tratamiento, i + 1);
    const newTx = tx ? `${i + 2}. ${tx}` : orig;
    out = out.replace(orig, esc(newTx));
  }

  for (let i = 0; i < txRightOrig.length; i += 1) {
    const orig = txRightOrig[i];
    const num = i + 7;
    const tx = getTx(tratamiento, i + 6);
    if (!tx) continue;
    if (out.includes(orig)) {
      out = out.replace(orig, esc(`${num}. ${tx}`));
      continue;
    }
    // Slots 7–9: the template splits "7.  " and its blank line into separate runs.
    const para = findParagraphs(out).find((p) => p.includes(`>${num}.  </w:t>`));
    if (!para) continue;
    const filled = para
      .replace(`>${num}.  </w:t>`, `>${esc(`${num}. ${tx}`)}</w:t>`)
      .replace(/>_{39}<\/w:t>/, '></w:t>');
    out = out.replace(para, () => filled);
  }
  return out;
}

function fillMedico(xml, medico, origMedicoSuffix) {
  const medicoStr = medico || '';
  return xml.replace(
    new RegExp(
      `<w:t>R3</w:t>(\\s*</w:r>\\s*<w:r>.*?)<w:t>${esc(origMedicoSuffix).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</w:t>`,
      's',
    ),
    `<w:t></w:t>$1<w:t>${esc(medicoStr)}</w:t>`,
  );
}

/** Value of each named tag the nota template can hold. */
function noteTagValues(patient, note) {
  const p = (k) => patient[k] || '';
  const n = (k) => note[k] || '';
  return {
    nombre: upper(p('nombre')),
    registro: p('registro'),
    edad: String(p('edad')),
    sexo: p('sexo'),
    area: upper(p('area')),
    servicio: upper(p('servicio')),
    cuarto: p('cuarto'),
    cama: p('cama'),
    fecha: n('fecha'),
    hora: n('hora'),
    interrogatorio: upper(n('interrogatorio')),
    evolucion: normalizeLines(note.evolucion).join('\n'),
    estudios: normalizeLines(note.estudios).join('\n'),
    diagnosticos: normalizeStringList(note.diagnosticos).map((d) => upper(d)).join('\n'),
    ta: n('ta'),
    fr: n('fr'),
    fc: n('fc'),
    temp: n('temp'),
    peso: n('peso'),
    tratamiento: normalizeStringList(note.tratamiento).map((t, i) => `${i + 1}. ${upper(t)}`).join('\n'),
    medico: n('medico'),
    profesor: n('profesor'),
  };
}

function fillNoteDocumentXml(xml, patient, note, constants) {
  // Two passes: each slot becomes a private-use marker, then every value is
  // written at the end. A value written early (age "19") can then never be
  // taken for a later anchor (FR sample "19").  closes the marker, so
  // marker 1 is not a prefix of marker 10.
  // A named tag ({{edad}}) wins over the slot's old sample value.
  const values = [];
  const mark = (val) => { values.push(val); return `${values.length - 1}`; };
  const replaceTBound = (doc, orig, val) => replaceT(doc, orig, mark(val));
  const tags = tagNames(xml);
  const tagValues = noteTagValues(patient, note);
  const tagMarks = {};
  let out = fillTags(xml, tagValues, (val, name) => { tagMarks[name] ??= mark(val); return tagMarks[name]; });
  out = fillNoteDateTime(out, note, replaceTBound, tags);
  if (!tags.has('interrogatorio')) {
    out = replaceTBound(out, constants.ORIG_INTERR, tagValues.interrogatorio);
  }
  const headerKey = tags.has('nombre') ? tagMarks.nombre : TEMPLATE_HEADER_NAME;
  out = fillPatientHeader(out, patient, replaceTBound, tags, headerKey);
  if (!tags.has('evolucion')) {
    out = fillLineReplacements(out, normalizeLines(note.evolucion), constants.ORIG_EVOL_LINES, replaceTBound);
  }
  if (!tags.has('estudios')) {
    out = fillLineReplacements(out, normalizeLines(note.estudios), constants.ORIG_ESTUDIOS_LINES, replaceTBound);
  }
  out = stripLabPrefixes(out);
  if (!tags.has('diagnosticos')) {
    const { dx1, dx2 } = buildDiagnosticos(note);
    out = replaceTBound(out, NOTE_SAMPLES.dx1, dx1);
    out = replaceTBound(out, NOTE_SAMPLES.dx2, dx2);
  }
  out = fillVitals(out, note, replaceTBound, tags);
  if (!tags.has('tratamiento')) {
    const tratamiento = fitSlots(normalizeStringList(note.tratamiento), 10);
    out = fillTratamiento(out, tratamiento, constants.TX_LEFT_ORIG, constants.TX_RIGHT_ORIG);
  }
  if (!tags.has('medico')) out = fillMedico(out, note.medico, constants.ORIG_MEDICO_SUFFIX);
  if (!tags.has('profesor')) out = replaceTBound(out, NOTE_SAMPLES.profesor, note.profesor || '');
  out = out.replace(/(\d+)/g, (m, i) => esc(values[i]));
  // A raw newline inside <w:t> prints as a space in Word: make it a line break.
  out = out.replace(/(<w:t(?: xml:space="preserve")?>)([^<]*\n[^<]*)<\/w:t>/g, (m, open, text) =>
    open + text.split(/\r?\n/).join('</w:t><w:br/><w:t xml:space="preserve">') + '</w:t>');
  out = out.replace(
    '<w:t xml:space="preserve"> _____</w:t>',
    '<w:t xml:space="preserve"> </w:t>',
  );
  return out;
}

module.exports = {
  fillNoteDocumentXml,
  NOTE_SAMPLES,
  normalizeLines,
  normalizeStringList,
};
