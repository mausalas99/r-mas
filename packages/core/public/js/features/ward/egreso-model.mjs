/** Pure rules for «Resumen de egreso»: what each section says, what is missing. Facts come in as arguments. */
import { dmy } from './documentos-model.mjs';

export var SOURCES = [['dx', 'Diagnósticos'], ['evo', 'Evolución'], ['abx', 'Antibióticos'], ['cx', 'Cultivos'], ['lab', 'Laboratorio'], ['rx', 'Receta de egreso']];

/**
 * Lab rows: first, highest and last value of each key. Keys with no value are left out.
 * @param {any[]} sets lab sets, oldest to newest
 * @param {[string, string][]} keys [key, label]
 * @param {(set: any, key: string) => number|null} valueOf
 * @returns {string[][]}
 */
export function labTable(sets, keys, valueOf) {
  return keys.map(([k, label]) => {
    var v = sets.map((s) => valueOf(s, k)).filter((x) => x != null);
    return v.length ? [label, String(v[0]), String(Math.max(...v)), String(v[v.length - 1])] : null;
  }).filter(Boolean);
}

/** Days in hospital, counting both ends (same rule as facts.stay). */
export function stayDays(from, to, daysBetween) {
  return Math.max(1, daysBetween(from, to) + 1);
}

/** Key events, newest first. */
export function events({ ingreso, dx, abx, cx }) {
  var out = [];
  if (ingreso) out.push([ingreso, dx.length ? 'Ingresa por ' + dx[0].toLowerCase() + '.' : 'Ingresa al servicio.']);
  abx.forEach((a) => { if (a.from) out.push([a.from, 'Inicia ' + a.name + '.']); });
  cx.forEach((c) => {
    if (!c.day) return;
    out.push([c.day, c.state === 'pendiente' ? 'Se toma ' + c.type.toLowerCase() + '. Resultado pendiente.'
      : 'Resultado de ' + c.type.toLowerCase() + ': ' + (c.organism || 'sin desarrollo') + '.']);
  });
  return out.sort((a, b) => (a[0] < b[0] ? 1 : a[0] > b[0] ? -1 : 0)).map(([day, text]) => dmy(day) + '. ' + text);
}

/** Lines of each section, from what R+ has. */
function sectionLines(i) {
  var body = {
    dx: i.dx.length ? i.dx.map((d, n) => (n + 1) + '. ' + d) : ['Sin diagnósticos en R+.'],
    evo: events({ ingreso: i.ingreso, dx: i.dx, abx: i.abx, cx: i.cx }),
    abx: i.abx.length ? i.abx.map((a) => a.label + (a.from ? '. Inicio ' + dmy(a.from) : '') + (a.day ? '. Día ' + a.day : '') + '.') : ['Sin antibióticos activos en R+.'],
    cx: i.cx.length ? i.cx.map((c) => c.type + (c.organism ? ': ' + c.organism : '') + (c.resistance ? ' (' + c.resistance + ')' : '') + (c.state === 'pendiente' ? ', pendiente' : '') + (c.day ? '. ' + dmy(c.day) : '') + '.') : ['Sin cultivos en R+.'],
    lab: [],
    rx: i.rx.trim() ? i.rx.trim().split('\n') : ['Falta'],
  };
  if (!body.evo.length) body.evo = ['Sin eventos en R+.'];
  return body;
}

/**
 * The summary as data. The screen, the copied text and the Word all read this.
 * @param {{ patient: any, today: string, ingreso: string, days: number|null, dx: string[], abx: any[], cx: any[], labRows: string[][], rx: string, cita: string, cut: Record<string, boolean> }} i
 * @returns {{ head: string[], sections: { key: string, title: string, lines: string[], table?: string[][] }[], cita: string, missing: string[] }}
 */
export function buildEgreso(i) {
  var p = i.patient || {};
  var on = (k) => !i.cut[k];
  var missing = [];
  if (!i.ingreso) missing.push('la fecha de ingreso');
  if (!i.cita) missing.push('la cita de control');
  if (on('rx') && !i.rx.trim()) missing.push('la receta de egreso');
  var head = [
    [p.nombre, p.edad != null && p.edad !== '' ? p.edad : '', p.registro ? 'Registro ' + p.registro : ''].filter(Boolean).join(' · '),
    'Ingreso: ' + (i.ingreso ? dmy(i.ingreso) : 'falta') + '. Egreso: ' + dmy(i.today) + '.' + (i.days ? ' ' + i.days + (i.days === 1 ? ' día' : ' días') + ' de estancia.' : ''),
  ];
  var body = sectionLines(i);
  var sections = SOURCES.filter(([k]) => on(k)).map(([k, title]) => {
    var s = { key: k, title: title, lines: body[k] };
    if (k === 'lab') { s.table = i.labRows; if (!i.labRows.length) s.lines = ['Sin laboratorios en R+.']; }
    return s;
  });
  return { head: head, sections: sections, cita: i.cita ? dmy(i.cita) : 'Falta', missing: missing };
}

export function missingMessage(missing) {
  if (!missing.length) return 'No falta nada.';
  return (missing.length === 1 ? 'Falta ' : 'Faltan ') + missing.join(', ') + '.';
}

/** Plain text to paste. */
export function egresoText(e) {
  return ['RESUMEN CLÍNICO DE EGRESO'].concat(e.head).concat(e.sections.flatMap((s) => [
    '', s.title.toUpperCase(),
    ...(s.table && s.table.length ? ['Ingreso / Máximo / Último'].concat(s.table.map((r) => r[0] + ': ' + r[1] + ' / ' + r[2] + ' / ' + r[3])) : s.lines),
  ])).concat(['', 'Cita de control: ' + e.cita]).join('\n');
}
