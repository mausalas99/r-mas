/** Monthly report from the ward archive. Pure. Records = summaries from archivo.mjs. */
import { monthKey, germsOf } from './memoria-model.mjs';

const MESES = 'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre'.split(' ');

/** «diciembre 2026» from 'YYYY-MM' */
export const monthName = (key) => MESES[+key.slice(5, 7) - 1] + ' ' + key.slice(0, 4);

/** Month before 'YYYY-MM'. */
export function prevKey(key) {
  const y = +key.slice(0, 4), m = +key.slice(5, 7);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Months that have records, newest first. */
export const monthsOf = (records) => [...new Set(records.map((r) => monthKey(r.at)))].sort().reverse();

const top = (list, n = 5) => {
  const c = new Map();
  list.forEach((x) => c.set(x, (c.get(x) || 0) + 1));
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')).slice(0, n);
};

/** Free-text diagnosis, counted case-insensitively. */
const dxKey = (d) => String(d).trim().toUpperCase();

/**
 * Numbers of one month. `ingresos` is null unless a record has a real admission date
 * (stay.exact) in that month: it counts only patients who already left.
 */
export function buildInforme(records, key) {
  const rows = records.filter((r) => monthKey(r.at) === key);
  const of = (s) => rows.filter((r) => r.salida === s).length;
  const stays = rows.map((r) => r.stay && r.stay.days).filter((d) => d > 0);
  const exact = records.filter((r) => r.stay && r.stay.exact && r.stay.from && r.stay.from.slice(0, 7) === key);
  const areas = [...new Set(rows.map((r) => r.area))].sort((a, b) => a.localeCompare(b, 'es'))
    .map((a) => { const own = rows.filter((r) => r.area === a); return [a, ...['Alta', 'Traslado', 'Defunción'].map((s) => own.filter((r) => r.salida === s).length)]; });
  return {
    key, total: rows.length,
    altas: of('Alta'), traslados: of('Traslado'), defunciones: of('Defunción'),
    estancia: stays.length ? +(stays.reduce((a, b) => a + b, 0) / stays.length).toFixed(1) : null,
    ingresos: exact.length ? exact.length : null,
    dx: top(rows.flatMap((r) => (r.dx || []).map(dxKey))),
    germs: top(rows.flatMap(germsOf)),
    areas,
  };
}

/** Change against the calendar month before: null when that month has no records. */
export function cambios(records, key) {
  const prev = buildInforme(records, prevKey(key));
  if (!prev.total) return null;
  const cur = buildInforme(records, key);
  const d = (a, b) => (a == null || b == null ? null : +(a - b).toFixed(1));
  return { altas: d(cur.altas, prev.altas), traslados: d(cur.traslados, prev.traslados), defunciones: d(cur.defunciones, prev.defunciones), estancia: d(cur.estancia, prev.estancia), ingresos: d(cur.ingresos, prev.ingresos) };
}

/** Tab-separated table to paste in a sheet. */
export function informeTsv(inf) {
  const t = (rows) => rows.map((r) => r.join('\t')).join('\n');
  return t([
    ['Mes', monthName(inf.key)], ...(inf.ingresos != null ? [['Ingresos', inf.ingresos]] : []),
    ['Altas', inf.altas], ['Traslados', inf.traslados], ['Defunciones', inf.defunciones], ['Estancia media (días)', inf.estancia == null ? '' : inf.estancia],
    [], ['Diagnóstico', 'Pacientes'], ...inf.dx, [], ['Germen', 'Pacientes'], ...inf.germs, [], ['Área', 'Altas', 'Traslados', 'Defunciones'], ...inf.areas,
  ]);
}
