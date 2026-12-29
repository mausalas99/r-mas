/**
 * Infecciones: who is on an antibiotic, and what the germs of the ward answered.
 * Pure: takes entries { id, bed, name, abx, cultures } built from ward/facts.mjs.
 * R+ counts. It never says what to give.
 */
import { daysBetween } from './facts.mjs';

export const LONG_DAYS = 7;
export const MIN_FOR_PERCENT = 10;
export const MAX_DRUGS = 8;

export const FILTERS = [['todos', 'Todos'], ['nuevo', 'Cultivo nuevo'], ['pend', 'Cultivo pendiente'], ['largo', LONG_DAYS + ' días o más']];

const sentence = (s) => { const t = String(s || '').trim().toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

/** The culture to show beside an antibiotic: new first, then pending, then the latest. */
export function cultureCell(cultures, today) {
  const list = (cultures || []).slice().sort((a, b) => String(b.day || '').localeCompare(String(a.day || '')));
  const c = list.find((x) => x.isNew) || list.find((x) => x.state === 'pendiente') || list[0];
  if (!c) return null;
  const text = c.type + (c.organism ? ': ' + sentence(c.organism) + (c.resistance ? ' ' + c.resistance : '') : '');
  if (c.isNew) return { text, tag: 'nuevo', tagText: 'Nuevo, sin revisar' };
  if (c.state !== 'pendiente') return { text, tag: '', tagText: '' };
  const n = c.day ? Math.max(0, daysBetween(c.day, today)) : null;
  return { text, tag: 'pend', tagText: n == null ? 'Pendiente' : 'Pendiente, ' + n + (n === 1 ? ' día' : ' días') };
}

/** On an antibiotic, or with a culture someone must see: new, pending or with a germ. */
const counts = (e) => (e.abx && e.abx.length) || (e.cultures || []).some((c) => c.isNew || c.state === 'pendiente' || c.organism);

/** One row per such patient, longest treatment first. Unknown day, then no antibiotic, go last. */
const rank = (r) => r.day ?? (r.abx ? -1 : -2);
export function buildRows(entries, today) {
  return (entries || [])
    .filter(counts)
    .map((e) => {
      const days = (e.abx || []).map((a) => a.day).filter((d) => d != null);
      return { id: e.id, bed: e.bed, name: e.name, abx: (e.abx || []).map((a) => a.name).join(' + '), day: days.length ? Math.max(...days) : null, cx: cultureCell(e.cultures, today) };
    })
    .sort((a, b) => rank(b) - rank(a));
}

const TESTS = {
  todos: () => true,
  nuevo: (r) => r.cx && r.cx.tag === 'nuevo',
  pend: (r) => r.cx && r.cx.tag === 'pend',
  largo: (r) => r.day != null && r.day >= LONG_DAYS,
};
export const filterRows = (rows, f) => rows.filter(TESTS[f] || TESTS.todos);
export const countRows = (rows) => Object.fromEntries(FILTERS.map(([k]) => [k, filterRows(rows, k).length]));

/**
 * Germs of the patients in `entries`: one isolate per germ per patient (the newest one with a
 * sensitivity list, else the newest). Per drug: how many tested, how many sensitive.
 * Gram stains and cultures with no germ are not isolates.
 * @returns {{ patients: number, withGerm: number, isolates: number, drugs: string[], rows: { germ: string, n: number, cells: Record<string, { s: number, t: number, pct: number|null }> }[] }}
 */
export function germTable(entries) {
  const byGerm = new Map();
  let withGerm = 0;
  (entries || []).forEach((e) => {
    const mine = new Map();
    (e.cultures || []).filter((c) => c.organism && c.kind !== 'gram').forEach((c) => {
      const k = c.organism.trim().toUpperCase();
      const old = mine.get(k);
      const better = !old || (!!c.sensitivity.length > !!old.sensitivity.length) || (!!c.sensitivity.length === !!old.sensitivity.length && String(c.day) > String(old.day));
      if (better) mine.set(k, c);
    });
    if (mine.size) withGerm++;
    mine.forEach((c, k) => { if (!byGerm.has(k)) byGerm.set(k, []); byGerm.get(k).push(c); });
  });
  const tested = new Map();
  const rows = [...byGerm.entries()].map(([k, list]) => {
    const cells = {};
    list.forEach((c) => c.sensitivity.forEach((s) => {
      const d = s.drug.toUpperCase();
      if (!d) return;
      const cell = cells[d] || (cells[d] = { s: 0, t: 0, pct: null });
      cell.t++;
      if (s.result === 'S') cell.s++;
      tested.set(d, (tested.get(d) || 0) + 1);
    }));
    Object.values(cells).forEach((c) => { c.pct = c.t >= MIN_FOR_PERCENT ? Math.round((c.s / c.t) * 100) : null; });
    return { germ: sentence(k), n: list.length, cells };
  }).sort((a, b) => b.n - a.n || a.germ.localeCompare(b.germ));
  const drugs = [...tested.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, MAX_DRUGS).map(([d]) => d);
  return { patients: (entries || []).length, withGerm, isolates: rows.reduce((n, r) => n + r.n, 0), drugs, rows };
}
export const drugLabel = sentence;
