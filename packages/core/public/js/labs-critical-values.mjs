/**
 * Umbrales de valores críticos de laboratorio (pánico), no rangos normales.
 * Fuente: convención hospitalaria estándar de valores de pánico.
 */
import { sortLabHistoryChronological } from './tend-core.mjs';

var CRITICAL_LAB_CHECKS = [
  { section: 'ESC', field: 'K', low: 2.5, high: 6.5 },
  { section: 'ESC', field: 'Na', low: 120, high: 160 },
  { section: 'QS', field: 'Glu', low: 40, high: 500 },
  { section: 'BH', field: 'Hb', low: 7 },
  { section: 'BH', field: 'Plt', low: 20000 },
  // Sospecha de neoplasia hematológica: cualquier blasto o promielocito en sangre periférica.
  { section: 'BH', field: 'Blastos', label: 'Blast', high: 0 },
  { section: 'BH', field: 'Promielo', label: 'Prom', high: 0 },
  { section: 'QS', field: 'Cr', high: 4 },
  { section: 'GASES', field: 'pH', low: 7.2, high: 7.6 },
  { section: 'GASES', field: 'Bica', low: 10, high: 40 },
];

/**
 * A shown lab value («6.8», «3,5», «>9.0*», «<1.5», { val: '15' }) → number plus its
 * «<» / «>» qualifier (a value the lab only reports as beyond its measuring limit).
 * @param {unknown} raw
 * @returns {{ n: number, q: '' | '<' | '>' } | null}
 */
function parseShownLabValue_(raw) {
  if (raw == null) return null;
  var s = String(typeof raw === 'object' && /** @type {any} */ (raw).val != null ? /** @type {any} */ (raw).val : raw)
    .replace(/\*/g, '')
    .trim();
  var q = /** @type {'' | '<' | '>'} */ ('');
  var m = s.match(/^([<>])\s*/);
  if (m) {
    q = /** @type {'<' | '>'} */ (m[1]);
    s = s.slice(m[0].length);
  }
  var n = parseFloat(s.replace(',', '.'));
  return Number.isFinite(n) ? { n: n, q: q } : null;
}

/**
 * Past the panic threshold. «<X» is critical-low only when every value below X is
 * (X ≤ low); «>X» is critical-high only when every value above X is (X ≥ high).
 * Plt prints in miles (248) or units (248000); both compare in units.
 * @param {{ field: string, low?: number, high?: number }} c
 * @param {{ n: number, q: '' | '<' | '>' }} shown
 */
function isPastThreshold_(c, shown) {
  var n = c.field === 'Plt' && shown.n < 1000 ? shown.n * 1000 : shown.n;
  var pastLow = c.low != null && (shown.q === '<' ? n <= c.low : shown.q === '' && n < c.low);
  var pastHigh = c.high != null && (shown.q === '>' ? n >= c.high : shown.q === '' && n > c.high);
  return pastLow || pastHigh;
}

/**
 * One shown value (label as printed, e.g. «K», «Plt») past a panic threshold.
 * @param {string} label @param {string|number} value
 */
export function isCriticalLabValue(label, value) {
  var shown = parseShownLabValue_(value);
  if (!shown) return false;
  var key = String(label || '').trim().toUpperCase();
  if (!key) return false;
  return CRITICAL_LAB_CHECKS.some(function (c) {
    if (c.field.toUpperCase() !== key && String(c.label || '').toUpperCase() !== key) return false;
    return isPastThreshold_(c, shown);
  });
}

/** @param {unknown[]} sets historial de laboratorios de un paciente */
export function hasCriticalLabValue(sets) {
  var latest = /** @type {any} */ (sortLabHistoryChronological(sets || [])[0]);
  if (!latest || !latest.parsedBySection) return false;
  return CRITICAL_LAB_CHECKS.some(function (c) {
    var section = latest.parsedBySection[c.section];
    var shown = section ? parseShownLabValue_(section[c.field]) : null;
    return !!shown && isPastThreshold_(c, shown);
  });
}

/**
 * Clinical-importance fallback order for altered-lab chips (Resumen tiles,
 * Labs «Alterados» chips). Earlier = more important = shown first.
 * A clinician can review/edit this list directly; keep it as the single
 * source of ordering truth — do not duplicate it elsewhere.
 */
var CLINICAL_PRIORITY_LABELS = [
  'lactato', 'lac',
  'ph',
  'pco2',
  'po2',
  'bica', 'bicarbonato', 'hco3',
  'k', 'potasio',
  'na', 'sodio',
  'glu', 'glucosa',
  'cr', 'creatinina',
  'bun',
  'hb', 'hemoglobina',
  'hto', 'hematocrito',
  'plaquetas', 'plt',
  'tp', 'inr',
];

export function clinicalPriorityRank(label) {
  var norm = String(label || '').trim().toLowerCase();
  var idx = CLINICAL_PRIORITY_LABELS.indexOf(norm);
  return idx === -1 ? CLINICAL_PRIORITY_LABELS.length : idx;
}
