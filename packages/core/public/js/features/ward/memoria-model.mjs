/** Search, export and text of the ward archive. Pure: no app state, no DOM. */

const MES = 'ene feb mar abr may jun jul ago sep oct nov dic'.split(' ');
const TWO_YEARS = 2 * 365 * 864e5;

/** Stays before this date are due: 2 years old on the last 1 March (owner 2026-12-28). */
export function dueBefore(now = Date.now()) {
  const d = new Date(now);
  const march = new Date(d.getFullYear() - (d.getMonth() < 2 ? 1 : 0), 2, 1);
  return march.getTime() - TWO_YEARS;
}

export const plain = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const uniq = (a) => [...new Set(a.filter(Boolean))];

/** 'YYYY-MM' of a timestamp, local time. */
export const monthKey = (at) => { const d = new Date(at); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
/** «dic 2026» */
export const monthShort = (at) => { const d = new Date(at); return MES[d.getMonth()] + ' ' + d.getFullYear(); };
/** «28 dic 2026» */
export const dateShort = (at) => { const d = new Date(at); return d.getDate() + ' ' + monthShort(at); };

export const germsOf = (r) => uniq((r.cultures || []).map((c) => c.organism));
export const drugsOf = (r) => uniq((r.antibiotics || []).map((a) => a.name));

/** Antibiotic text: «Ertapenem, 10 días». */
export function abxText(r) {
  return (r.antibiotics || []).map((a) => a.name + (a.day ? ', día ' + a.day : '')).join('; ');
}

const haystack = (r) => plain([r.nombre, r.registro, r.area, r.team, r.by, (r.dx || []).join(' '), germsOf(r).join(' '), drugsOf(r).join(' '), r.meds].join(' '));

/**
 * @param {object[]} records
 * @param {{ q?: string, area?: string, germ?: string, med?: string, months?: number, now?: number }} f months 0 = any time
 * @returns {object[]} newest first
 */
export function searchArchive(records, f) {
  const words = plain(f.q).split(/\s+/).filter(Boolean);
  const since = f.months ? new Date(new Date(f.now || Date.now()).getFullYear(), new Date(f.now || Date.now()).getMonth() - (f.months - 1), 1).getTime() : 0;
  return records
    .filter((r) => (!f.area || r.area === f.area) && (!f.germ || germsOf(r).includes(f.germ)) && (!f.med || drugsOf(r).includes(f.med)) && r.at >= since)
    .filter((r) => { const h = haystack(r); return words.every((w) => h.includes(w)); })
    .sort((a, b) => b.at - a.at);
}

export function optionsOf(records) {
  const sorted = (a) => a.sort((x, y) => x.localeCompare(y, 'es'));
  return {
    areas: sorted(uniq(records.map((r) => r.area))),
    germs: sorted(uniq(records.flatMap(germsOf))),
    meds: sorted(uniq(records.flatMap(drugsOf))),
  };
}

/** Tab-separated table with no name, no registro and no exact date (month only). */
export function exportTsv(rows) {
  const head = ['N', 'Área', 'Sexo', 'Edad', 'Diagnóstico', 'Germen', 'Antibiótico', 'Mes', 'Salida', 'Días de estancia'];
  const clean = (v) => String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ');
  return [head, ...rows.map((r, i) => [i + 1, r.area, r.sexo, r.edad || '', (r.dx || []).join('; '), germsOf(r).join('; '), abxText(r), monthKey(r.at), r.salida, r.stay ? r.stay.days : ''])]
    .map((line) => line.map(clean).join('\t')).join('\n');
}

/** Records to back up and erase this year. */
export const oldRecords = (records, now = Date.now()) => records.filter((r) => r.at < dueBefore(now));

/** Rank rule: only R4 and Admin export and see the backup notice (Admin only). */
export function canExport(user, rules) { return rules.effectiveClinicalRank(user) === 'R4' || rules.hasProgramAdminPrivileges(user); }

/** Text to paste: previous stay, and labs at discharge beside now. `nowOf(key)` gives today's value or undefined. */
export function resumenTexto(r, nowOf, labNames) {
  const labs = Object.keys(r.lastLabs || {}).map((k) => `${labNames[k] || k} ${r.lastLabs[k].value}${nowOf ? ` (ahora ${nowOf(k) == null ? 'sin dato' : nowOf(k)})` : ''}`);
  return [
    `Internamiento previo: ${r.area}${r.team ? ', ' + r.team : ''}${r.by ? '. A cargo: ' + r.by : ''}.`,
    `${r.salida}, ${dateShort(r.at)}${r.stay ? ', ' + r.stay.days + ' días' : ''}.`,
    (r.dx || []).length ? `Diagnósticos: ${r.dx.join('; ')}.` : '',
    germsOf(r).length ? `Gérmenes: ${germsOf(r).join(', ')}.` : '',
    abxText(r) ? `Antibióticos: ${abxText(r)}.` : '',
    labs.length ? `Laboratorios al salir: ${labs.join(', ')}.` : '',
  ].filter(Boolean).join('\n');
}

/** The saved chart as plain text, for reading. */
export function expedienteTexto(e) {
  const line = (t, v) => (v ? `${t}\n${v}\n` : '');
  const flat = (v) => (v == null ? '' : typeof v === 'string' ? v : Array.isArray(v) ? v.map(flat).filter(Boolean).join('\n') : Object.values(v).map(flat).filter(Boolean).join('\n'));
  const labs = (e.labHistory || []).map((s) => `${s.fecha || ''} ${s.hora || ''}: ${s.sourceText || ''}`.trim()).join('\n');
  return [
    line('Notas', flat(e.notes)), line('Indicaciones', flat(e.indicaciones)), line('Laboratorios', labs),
    line('Receta', flat(e.receta && e.receta.items && e.receta.items.map((i) => [i.nombreRaw, i.dosisRaw, i.viaRaw, i.frecuenciaRaw].filter(Boolean).join(' ')))),
    line('Problemas', flat(e.problemas)), line('Pendientes', flat((e.todos || []).map((t) => t.text))),
  ].filter(Boolean).join('\n');
}
