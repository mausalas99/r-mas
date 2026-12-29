/** Pure rules for «Formatos del servicio»: which tags exist, what R+ knows, what is missing. */

/** Tags R+ fills by itself (when it has the data). */
export var AUTO = ['nombre', 'registro', 'edad', 'sexo', 'cuarto', 'cama', 'fecha', 'diagnostico', 'creatinina', 'hemoglobina', 'plaquetas', 'medico'];
/** Tags the resident types in the filling view. */
export var ASK = ['estudio', 'motivo', 'componente', 'unidades', 'hospital'];

export function dmy(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day || '') ? day.split('-').reverse().join('/') : '';
}

/** @returns {string[]} tags R+ does not know */
export function unknownTags(tags) {
  return (tags || []).filter((t) => !AUTO.includes(t) && !ASK.includes(t));
}

/** Message under the tag list while a file is being added. */
export function tagMessage(tags) {
  var bad = unknownTags(tags);
  if (bad.length) return 'R+ no conoce: ' + bad.map((t) => '{{' + t + '}}').join(', ') + '. Corrígelas en tu Word y vuelve a agregarlo.';
  return tags.length ? 'Todas las etiquetas están bien.' : 'Todavía no hay etiquetas.';
}

/** What R+ knows now. Empty string = no data (the resident types it). */
export function autoValues({ patient, dx, cr, hb, plt, medico, day }) {
  var p = patient || {};
  var num = (x) => (x && x.value != null ? String(x.value) : '');
  return {
    nombre: p.nombre || '',
    registro: p.registro || '',
    edad: p.edad == null ? '' : String(p.edad),
    sexo: p.sexo === 'F' ? 'femenino' : p.sexo === 'M' ? 'masculino' : '',
    cuarto: p.cuarto == null ? '' : String(p.cuarto),
    cama: p.cama == null ? '' : String(p.cama),
    fecha: dmy(day),
    diagnostico: (dx || []).join('; '),
    creatinina: num(cr),
    hemoglobina: num(hb),
    plaquetas: num(plt),
    medico: medico || '',
  };
}

/**
 * @param {string[]} tags tags of the form
 * @param {Record<string, string>} auto from autoValues
 * @param {Record<string, string>} own typed by the resident
 * @returns {{ values: Record<string, string>, known: Set<string>, missing: string[] }}
 */
export function fillPlan(tags, auto, own) {
  var values = {};
  var known = new Set();
  var missing = [];
  tags.forEach((t) => {
    if (auto[t]) { values[t] = auto[t]; known.add(t); return; }
    var typed = String((own && own[t]) || '').trim();
    values[t] = typed;
    if (!typed) missing.push(t);
  });
  return { values: values, known: known, missing: missing };
}

export function leftMessage(n) {
  if (!n) return 'No falta nada.';
  return n === 1 ? 'Falta 1 dato por escribir.' : 'Faltan ' + n + ' datos por escribir.';
}

/** Splits a line into text and tag pieces: [{ text } | { tag }]. */
export function pieces(line) {
  var out = [];
  var last = 0;
  for (var m of String(line).matchAll(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index) });
    out.push({ tag: m[1] });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out;
}

/** File name for a filled form. */
export function wordName(formName, patientName, day) {
  var safe = (s) => String(s || '').normalize('NFC').replace(/[^a-zA-ZáéíóúüñÁÉÍÓÚÜÑ0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return [safe(formName) || 'Formato', safe(patientName), day].filter(Boolean).join('_') + '.docx';
}
