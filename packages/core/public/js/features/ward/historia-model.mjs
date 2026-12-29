/**
 * Historia of one patient: the last days, one column each. Pure: takes facts, returns rows.
 * Cell kinds: 'empty' · 'tags' (items; an item with an id opens that procedure) · 'cx' (items) · 'abx' (text, pre = spare days before the treatment)
 * · 'val' (text, out, key) · 'none' (text).
 */
import { daysBetween, dayOf, value, isOut } from './facts.mjs';
import { isVitalAltered } from '../estado-actual-ranges.mjs';

export const WINDOW_DAYS = 14;
export const DEFAULT_KEYS = ['Cr', 'Leu', 'K'];

export function addDays(day, n) {
  const d = new Date(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10) + n);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export const short = (day) => day.slice(8, 10) + '/' + day.slice(5, 7);

/** Cells for one row from per-day cells (null = nothing that day): empty days join into one cell. */
function pack(perDay) {
  const out = [];
  perDay.forEach((c) => {
    const last = out[out.length - 1];
    if (!c) {
      if (last && last.kind === 'empty') last.span++; else out.push({ kind: 'empty', span: 1 });
    } else out.push({ span: 1, ...c });
  });
  return out;
}
/** One day is narrow: a long text may also use up to 2 empty days beside it. */
function widenTags(cells) {
  cells.forEach((c, i) => {
    if (!c.wide) return;
    const room = (x) => (x && x.kind === 'empty' ? x.span : 0);
    c.back = !room(cells[i + 1]) && room(cells[i - 1]) > 0; // no day free after it (today): use the days before
    const from = cells[c.back ? i - 1 : i + 1];
    const take = Math.min(2, room(from));
    if (!take) return;
    c.span += take;
    from.span -= take;
  });
  return cells.filter((c) => c.span);
}
const SHORT_BAR = 4;
/** «TAC DE ABDOMEN» → «TAC de abdomen»: short words may be initials, so they stay. */
export const sentence = (s) => {
  if (s !== s.toUpperCase()) return s;
  const low = s.replace(/\p{L}+/gu, (w) => (w.length > 4 || /^(DE|DEL|LA|EL|LOS|LAS|Y|EN|CON|A)$/.test(w) ? w.toLowerCase() : w));
  return low.charAt(0).toUpperCase() + low.slice(1);
};
const none = (n) => [{ kind: 'none', span: n, text: 'Ninguno' }];

function abxRows(abx, days) {
  if (!abx.length) return [{ label: 'Antibióticos', cells: none(days.length) }];
  return abx.map((a, i) => {
    // Treatment runs from its first day to today. Day unknown: only today.
    let from = !a.from ? days.length - 1 : a.from <= days[0] ? 0 : days.indexOf(a.from);
    if (from < 0) from = days.length - 1;
    const cells = [];
    const text = sentence(a.name) + (a.day != null ? ', día ' + a.day : '');
    const span = days.length - from;
    // A bar of 1 to 3 days is too short for its name: `pre` is the room before it, used only if the name needs it.
    const pre = Math.min(from, Math.max(0, SHORT_BAR - span));
    if (from - pre) cells.push({ kind: 'empty', span: from - pre });
    cells.push({ kind: 'abx', span: span + pre, pre, text });
    return { label: i ? '' : 'Antibióticos', cells };
  });
}

/** «Klebsiella pneumoniae» → «K. pneumoniae»: the full name is in the tooltip. */
const shortGerm = (name) => name.replace(/^([A-Z])[a-z]+ (?=[a-z]{3})/, '$1. ');
const cxLabel = (type) => (!type ? 'Cultivo' : /cultivo|gram/i.test(type) ? type : 'Cx ' + type.charAt(0).toLowerCase() + type.slice(1));

/** One row for each kind of culture, one short result under its day. */
function cultureRows(cultures, days) {
  const shown = cultures.filter((c) => days.includes(c.day));
  if (!shown.length) return [{ label: 'Cultivos', cells: none(days.length) }];
  return [...new Set(shown.map((c) => c.type || ''))].map((type) => ({ label: cxLabel(type), cells: widenTags(pack(days.map((day) => {
    const list = shown.filter((c) => c.day === day && (c.type || '') === type);
    if (!list.length) return null;
    const items = new Map();
    list.forEach((c) => {
      const wait = c.state === 'pendiente';
      const text = c.organism ? shortGerm(c.organism) + (wait ? ', pend.' : '') : wait ? 'Pend.' : 'Neg.';
      items.set(text, { text, title: (type || 'Cultivo') + ' ' + short(day) + ': ' + (c.organism || (wait ? 'pendiente' : 'negativo')) + (c.organism && wait ? ', pendiente' : ''), tone: c.organism ? 'bad' : wait ? 'wait' : 'ok' });
    });
    if (list.some((c) => c.organism)) items.delete('Neg.');
    return { kind: 'cx', wide: list.some((c) => c.organism), items: [...items.values()] };
  }))) }));
}

/**
 * @param {{ today: string, stay: {from:string,days:number,exact:boolean}|null, abx: any[], cultures: any[], temps: Map<string,number>, sets: any[], keys: string[], names: Record<string,string>, procs?: {id:string,name:string,day:string,time:string}[]|null }} d  procs null = row off
 */
export function buildHistoria(d) {
  if (!d.stay) return { empty: true, days: [], rows: [], truncated: false, from: null, exact: false };
  const first = daysBetween(d.stay.from, d.today) + 1 > WINDOW_DAYS ? addDays(d.today, -(WINDOW_DAYS - 1)) : d.stay.from;
  const days = [];
  for (let day = first > d.today ? d.today : first; day <= d.today; day = addDays(day, 1)) days.push(day);
  const rows = [];
  // Today is marked in the table head, so this row only exists when the first day is in view.
  if (days.includes(d.stay.from)) rows.push({ label: 'Ingreso', cells: widenTags(pack(days.map((day) => (day === d.stay.from ? { kind: 'tags', wide: true, items: [{ text: d.stay.exact ? 'Ingreso' : 'Primer dato' }] } : null)))) });
  if (d.procs) {
    const seen = days.map((day) => d.procs.filter((p) => p.day === day).map((p) => ({ id: p.id, text: sentence(p.name), title: [sentence(p.name), short(day) + (p.time ? ' ' + p.time : '')].join(', ') })));
    rows.push({ label: 'Procedimientos', cells: seen.some((x) => x.length) ? widenTags(pack(seen.map((items) => (items.length ? { kind: 'tags', wide: true, items } : null)))) : none(days.length) });
  }
  rows.push(...abxRows(d.abx, days), ...cultureRows(d.cultures, days));
  if (days.some((day) => d.temps.has(day))) {
    rows.push({ label: 'Temperatura', cells: pack(days.map((day) => (d.temps.has(day) ? { kind: 'val', text: String(d.temps.get(day)), out: isVitalAltered('temp', d.temps.get(day)) } : null))) });
  }
  d.keys.forEach((key) => {
    rows.push({ label: d.names[key] || key, key, cells: pack(days.map((day) => {
      const set = d.sets.filter((s) => dayOf(s) === day && value(s, key) != null).pop();
      return set ? { kind: 'val', text: String(value(set, key)), out: isOut(set, key), key } : null;
    })) });
  });
  return { empty: false, days, rows, truncated: d.stay.from < days[0], from: d.stay.from, exact: d.stay.exact };
}

const cellText = (c) => (c.items ? c.items.map((i) => i.text).join(' / ') : c.kind === 'empty' ? '' : c.text);

/** Table as tab-separated text, one column per day (a long cell fills its first day). */
export function tableText(model) {
  const line = (label, cells) => [label].concat(...cells.map((c) => [cellText(c)].concat(Array(c.span - 1).fill('')))).join('\t');
  return [['', ...model.days.map(short)].join('\t')].concat(model.rows.map((r) => line(r.label, r.cells))).join('\n');
}
