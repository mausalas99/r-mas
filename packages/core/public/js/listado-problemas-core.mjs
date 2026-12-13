// Listado de Problemas — manipulación inmutable.

const SECCIONES = ['activos', 'inactivos'];

function nuevoId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function emptyListado(fecha, hora) {
  return {
    fecha: String(fecha || ''),
    hora: String(hora || ''),
    activos: [],
    inactivos: []
  };
}

function ensureSeccion(seccion) {
  if (!SECCIONES.includes(seccion)) {
    throw new Error('sección inválida: ' + seccion);
  }
}

export function addProblema(listado, seccion, datos) {
  ensureSeccion(seccion);
  const item = {
    id: nuevoId(),
    fecha: String((datos && datos.fecha) || ''),
    descripcion: String((datos && datos.descripcion) || '')
  };
  return Object.assign({}, listado, {
    [seccion]: (listado[seccion] || []).concat([item])
  });
}

export function removeProblema(listado, seccion, id) {
  ensureSeccion(seccion);
  const arr = listado[seccion] || [];
  const filtered = arr.filter(p => p.id !== id);
  if (filtered.length === arr.length) return listado;
  return Object.assign({}, listado, { [seccion]: filtered });
}


// «A)» to «D)» lines inside one problem's text. Pure: text in, { text, caret } out.

function letterLine(letter) {
  return new RegExp('^[ \\t]*' + letter + '\\)[^\\n]*', 'im');
}

/** Caret position at the end of the line that starts with «letter)», or -1. */
export function findLetterLineEnd(text, letter) {
  const m = letterLine(letter).exec(String(text || ''));
  return m ? m.index + m[0].length : -1;
}

/** Add a «letter) » line before the first later letter, else at the end. An existing line is reused. */
export function insertLetterLine(text, letter) {
  const src = String(text || '');
  const end = findLetterLineEnd(src, letter);
  if (end >= 0) return { text: src, caret: end };
  const line = letter + ') ';
  const later = 'ABCD'.slice('ABCD'.indexOf(letter) + 1);
  const next = later && new RegExp('^[ \\t]*[' + later + ']\\)', 'im').exec(src);
  if (next) {
    return { text: src.slice(0, next.index) + line + '\n' + src.slice(next.index), caret: next.index + line.length };
  }
  const head = !src || src.endsWith('\n') ? src : src + '\n';
  return { text: head + line, caret: head.length + line.length };
}

/** «ANALITO DE previo A hoy UNIDAD», or «ANALITO hoy UNIDAD». The micro sign stays «µ»: «ΜL» reads as mL. */
export function formatLabPhrase({ name, prev, now, unit }) {
  const value = prev ? 'de ' + prev + ' a ' + now : String(now);
  return [name, value, unit].filter(Boolean).join(' ').split(/[µμ]/).map((p) => p.toUpperCase()).join('µ');
}

/** Write a lab phrase on the «C)» line, joined with «, ». */
export function appendLabToC(text, phrase) {
  const { text: src, caret } = insertLetterLine(text, 'C');
  let head = src.slice(0, caret).replace(/[ \t]+$/, '');
  const dot = head.endsWith('.') ? '.' : '';
  if (dot) head = head.slice(0, -1);
  head += (/(^|\n)[ \t]*C\)$/i.test(head) ? ' ' : ', ') + phrase + dot;
  return { text: head + src.slice(caret), caret: head.length };
}
