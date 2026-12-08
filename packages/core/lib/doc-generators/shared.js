'use strict';
const path = require('path');
const fs = require('fs');
const JSZip = require('jszip');

// XML 1.0 forbids these; one in document.xml and Word refuses the whole file.
// eslint-disable-next-line no-control-regex -- matching control chars is the point
const XML_INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

/**
 * Text → safe inside <w:t>. "$" becomes &#36; because callers splice the
 * result in with String.replace, where "$'" / "$&" would paste template XML.
 */
function esc(text) {
  if (text == null || text === '') return '';
  return String(text)
    .toWellFormed() // lone surrogates → U+FFFD; XML 1.0 forbids them and Word refuses the part
    .replace(XML_INVALID, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\$/g, '&#36;');
}

/**
 * Upper case for document text. «µg».toUpperCase() gives Greek capital Mu «ΜG»,
 * which reads as «MG» (a 1000× dose), so the micro sign stays as it is.
 */
function upper(text) {
  return String(text).split('\u00b5').map((s) => s.toLocaleUpperCase('es')).join('\u00b5');
}

function replaceT(xml, oldVal, newVal) {
  const eOld = esc(oldVal);
  const eNew = esc(newVal);
  let out = xml.split(`<w:t>${eOld}</w:t>`).join(`<w:t>${eNew}</w:t>`);
  out = out
    .split(`<w:t xml:space="preserve">${eOld}</w:t>`)
    .join(`<w:t xml:space="preserve">${eNew}</w:t>`);
  return out;
}

function resolveGeneratorBaseDir() {
  const dir = path.join(__dirname, '..', '..');
  if (dir.includes('app.asar')) {
    return dir.replace('app.asar', 'app.asar.unpacked');
  }
  return dir;
}

function resolveTemplatePath(fileName) {
  const base = resolveGeneratorBaseDir();
  const p = path.join(base, fileName);
  if (!fs.existsSync(p)) throw new Error(`Plantilla no encontrada: ${fileName}`);
  return p;
}

/**
 * Named slot in a template, typed by a doctor in Word: {{edad}}. Spaces inside
 * the braces are allowed. Braces survive Word editing as typed (no autocorrect
 * touches them), and a tag cannot be mistaken for real text.
 */
const TAG_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
const RUN_RE = /(<w:t(?:\s[^>]*)?>)([^<]*)<\/w:t>/g;

/**
 * Word splits typed text into runs at spell-check and edit marks, so
 * "{{edad}}" can arrive as "{{ed" + "ad}}". Move each tag into the run where
 * it starts. Runs of different paragraphs are never joined. No split tag:
 * the same string comes back.
 */
function mergeSplitTags(xml) {
  if (!xml.includes('{')) return xml;
  const runs = [...xml.matchAll(RUN_RE)];
  const text = runs.map((r) => r[2]);
  const groups = [];
  runs.forEach((r, i) => {
    const prev = runs[i - 1];
    const between = prev ? xml.slice(prev.index + prev[0].length, r.index) : '<w:p>';
    if (/<\/?w:p[\s>/]/.test(between)) groups.push([i]);
    else groups[groups.length - 1].push(i);
  });
  let moved = false;
  for (const group of groups) {
    const joined = group.map((i) => runs[i][2]).join('');
    if (!joined.includes('{{')) continue;
    const owner = []; // run (index in group) that owns each character
    group.forEach((i, k) => { for (let j = 0; j < runs[i][2].length; j += 1) owner.push(k); });
    let split = false;
    for (const m of joined.matchAll(TAG_RE)) {
      const end = m.index + m[0].length;
      if (owner[end - 1] === owner[m.index]) continue;
      split = true;
      owner.fill(owner[m.index], m.index, end);
    }
    if (!split) continue;
    moved = true;
    group.forEach((i) => { text[i] = ''; });
    for (let j = 0; j < joined.length; j += 1) text[group[owner[j]]] += joined[j];
  }
  if (!moved) return xml;
  let out = '';
  let last = 0;
  runs.forEach((r, i) => {
    if (text[i] === r[2]) return;
    let open = r[1];
    if (/^\s|\s$/.test(text[i]) && !open.includes('xml:space')) open = open.replace('<w:t', '<w:t xml:space="preserve"');
    out += xml.slice(last, r.index) + open + text[i] + '</w:t>';
    last = r.index + r[0].length;
  });
  return out + xml.slice(last);
}

/** Names of the tags in the XML. */
function tagNames(xml) {
  return new Set([...xml.matchAll(TAG_RE)].map((m) => m[1]));
}

/** Every {{name}} with a key in `values` becomes write(value, name); others stay. */
function fillTags(xml, values, write = esc) {
  return xml.replace(TAG_RE, (m, name) => (Object.hasOwn(values, name) ? write(values[name] ?? '', name) : m));
}

/** True when a whole <w:t> run holds exactly `text` (how replaceT finds a slot). */
function hasRun(xml, text) {
  const e = esc(text);
  return xml.includes(`<w:t>${e}</w:t>`) || xml.includes(`<w:t xml:space="preserve">${e}</w:t>`);
}

const PART_RE = /^word\/(document|header\d*|footer\d*)\.xml$/;
const short = (s) => (s.trim().length > 40 ? `${s.trim().slice(0, 40)}…` : s.trim());

/**
 * Problems of a template, each with a message a doctor can act on.
 * parts: { 'word/document.xml': xml, 'word/header1.xml': xml, ... }.
 * spec: { label, slots: [{ tag, what, sample, old(xml) }] }; old() says if
 * the slot's old sample value is still in the template.
 */
function findTemplateProblems(parts, spec) {
  const body = mergeSplitTags(parts['word/document.xml'] || '');
  const tags = tagNames(body);
  const known = spec.slots.map((s) => s.tag);
  const where = spec.label;
  const problems = [];
  for (const s of spec.slots) {
    const old = s.old(body);
    if (!tags.has(s.tag) && !old) {
      problems.push({ tag: s.tag, kind: 'missing',
        message: `Falta la etiqueta {{${s.tag}}} en ${where}. Escríbela donde va ${s.what}.` });
    } else if (tags.has(s.tag) && old) {
      problems.push({ tag: s.tag, kind: 'doubled',
        message: `En ${where} está la etiqueta {{${s.tag}}} y también el texto de muestra «${short(s.sample)}». Borra el texto de muestra.` });
    }
  }
  for (const t of tags) {
    if (!known.includes(t)) {
      problems.push({ tag: t, kind: 'unknown',
        message: `La etiqueta {{${t}}} no existe en ${where}. Revisa cómo está escrita. Etiquetas válidas: ${known.map((k) => `{{${k}}}`).join(', ')}.` });
    }
  }
  for (const [name, xml] of Object.entries(parts)) {
    if (name === 'word/document.xml') continue;
    for (const t of tagNames(mergeSplitTags(xml))) {
      problems.push({ tag: t, kind: 'outside',
        message: `La etiqueta {{${t}}} está en el encabezado o pie de página de ${where}. R+ solo llena el cuerpo del documento: muévela al cuerpo.` });
    }
  }
  return problems;
}

const TEMPLATE_SPECS = {
  nota: () => require('./note.js').NOTE_TEMPLATE,
  indicaciones: () => require('./indicaciones.js').INDICACIONES_TEMPLATE,
  listado: () => require('./listado.js').LISTADO_TEMPLATE,
};

async function unzipDocx(buffer) {
  try {
    return await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('La plantilla no es un archivo .docx válido.');
  }
}

/** Problems of a .docx template for a generator ('nota', 'indicaciones', 'listado'). */
async function checkTemplate(buffer, generator) {
  const spec = Object.hasOwn(TEMPLATE_SPECS, generator) && TEMPLATE_SPECS[generator]();
  if (!spec) throw new Error(`Generador desconocido: ${generator}. Usa nota, indicaciones o listado.`);
  const zip = await unzipDocx(buffer);
  const parts = {};
  for (const name of Object.keys(zip.files)) {
    if (PART_RE.test(name)) parts[name] = await zip.files[name].async('string');
  }
  return findTemplateProblems(parts, spec);
}

/**
 * Template files by name. With a spec, split tags are joined first and a
 * template with problems throws (err.problems) before any document is made.
 * `template` (a .docx buffer) replaces the shipped file.
 */
async function loadDocxTemplate(templateFileName, spec, template) {
  const data = template || (await fs.promises.readFile(resolveTemplatePath(templateFileName)));
  const zip = await unzipDocx(data);
  const files = {};
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
  for (const name of names) {
    files[name] = await zip.files[name].async('nodebuffer');
  }
  if (spec) {
    const xml = (files['word/document.xml'] || Buffer.alloc(0)).toString('utf-8');
    const merged = mergeSplitTags(xml);
    if (merged !== xml) files['word/document.xml'] = Buffer.from(merged, 'utf-8');
    const parts = {};
    for (const name of names) if (PART_RE.test(name)) parts[name] = files[name].toString('utf-8');
    const problems = findTemplateProblems(parts, spec);
    if (problems.length) {
      const err = new Error(problems.map((p) => p.message).join('\n'));
      err.code = 'TEMPLATE_INVALID';
      err.problems = problems;
      throw err;
    }
  }
  return { names, files };
}

async function packDocxBuffer(files, names) {
  const zip = new JSZip();
  for (const name of names) {
    zip.file(name, files[name]);
  }
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = {
  esc,
  upper,
  replaceT,
  resolveGeneratorBaseDir,
  resolveTemplatePath,
  loadDocxTemplate,
  packDocxBuffer,
  mergeSplitTags,
  tagNames,
  fillTags,
  hasRun,
  findTemplateProblems,
  checkTemplate,
};
