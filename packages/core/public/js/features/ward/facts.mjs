/**
 * Clinical facts about patients for the ward pages. Read only: nothing here writes.
 * Day = local calendar day as 'YYYY-MM-DD'. Pure helpers take data; the `get…`
 * wrappers read app state.
 */
import { getLabHistory, getPatients, getMedRecetaByPatient } from '../../app-state.mjs';
import { getSetTrendValueForSeries, parseFechaLabToMs } from '../../tend-core.mjs';
import { DEFAULT_LAB_REFS, resolveLabFieldRange_ } from '../../labs-default-refs.mjs';
import { classifyMedicationSoapCategory } from '../../med-receta-soap.mjs';
import { effectiveDiaTratamiento, rewriteAbxDisplayText } from '../../med-receta-dates.mjs';
import { liveHistorial } from '../estado-actual-data-model.mjs';
import { accesoFechaToDateInputValue } from '../../patient-date-fields.mjs';
import { parseDiagnosticosText } from '../../patient-diagnosticos.mjs';
import { extractSensCrudasForGermFromSource, classifyAtbInterp } from '../../labs-cultivo-atb.mjs';
import { extractCultivoTableRowsFromHistory } from '../expediente/expediente-cultivos-table.mjs';
import { pendingCultivosForPatient, findPendingForRow } from '../cultivo-pending.mjs';

/** Labs shown in the ward pages: [key in a lab set, label]. */
export const KEYS = [['K', 'Potasio'], ['Na', 'Sodio'], ['Cr', 'Creatinina'], ['Hb', 'Hemoglobina'], ['Leu', 'Leucocitos'], ['Plt', 'Plaquetas']];

// Section of `parsedBySection` that holds each key (as the app's own lab catalog files them).
var SECTION = { K: 'ESC', Na: 'ESC', Cr: 'QS', Hb: 'BH', Leu: 'BH', Plt: 'BH' };

var pad = (n) => String(n).padStart(2, '0');
function dayOfDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

/** @returns {string} today as YYYY-MM-DD, local time */
export function today(now) { return dayOfDate(now || new Date()); }

/** @returns {number} whole days from day a to day b (negative if b is before a) */
export function daysBetween(a, b) {
  var t = (s) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
  return Math.round((t(b) - t(a)) / 86400000);
}

function setMs(set) {
  var ms = parseFechaLabToMs(set && set.fecha, set && set.hora);
  return typeof ms === 'number' && isFinite(ms) ? ms : null;
}

/** @returns {string|null} day of a lab set; null when its date is unknown («Anterior») */
export function dayOf(set) {
  var ms = setMs(set);
  return ms == null ? null : dayOfDate(new Date(ms));
}

/** Lab sets of one patient, oldest to newest. Sets with no usable date are left out. */
export function labSetsOf(history) {
  return (Array.isArray(history) ? history : [])
    .filter((s) => s && setMs(s) != null)
    .sort((a, b) => setMs(a) - setMs(b));
}
export function labSets(patientId) { return labSetsOf((getLabHistory() || {})[String(patientId)]); }

/** @returns {number|null} number of `key` in one set */
export function value(set, key) {
  var pb = set && set.parsedBySection;
  if (!pb) return null;
  var want = SECTION[key];
  var sec = pb[want] ? want : Object.keys(pb).find((k) => k.toUpperCase() === String(want).toUpperCase());
  return sec ? getSetTrendValueForSeries(set, sec, key) : null;
}

/** @returns {{ value: number, day: string }|null} newest value of `key` */
export function latest(patientId, key) {
  var sets = labSets(patientId);
  for (var i = sets.length - 1; i >= 0; i--) {
    var v = value(sets[i], key);
    if (v != null) return { value: v, day: dayOf(sets[i]) };
  }
  return null;
}

/** True when the value is outside the range the report gave, or the app's default range. */
export function isOut(set, key) {
  var v = value(set, key);
  if (v == null) return false;
  var sec = SECTION[key];
  var prior = set.refsBySection && set.refsBySection[sec];
  var r = resolveLabFieldRange_(null, key, prior, DEFAULT_LAB_REFS);
  return !!r && (v < r[0] || v > r[1]);
}

var ABX_NAME_MAX = 80;
function abxName(raw) {
  var s = String(raw || '').trim().replace(/\s*\([^)]*\)\s*$/, '');
  return ((s.split(/\s+(?=\d)/)[0] || s).slice(0, ABX_NAME_MAX)).trim();
}
var FLUID_RE = /^(HARTMANN|RINGER|SOL|SOLUCION|SSN|CLORURO|GLUCOSA|DEXTROSA|AGUA)\b/;
var LOCAL_RE = /\b(TOPIC|CUTANE|VAGINAL|OVULO|CREMA|UNGUENTO|POMADA|SHAMPOO|CHAMPU|OFTALM|OTIC)/;
/** False for a fluid that only carries the drug, and for creams, drops and ovules. */
function isTreatment(it, name) {
  var up = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  return !FLUID_RE.test(up(name)) && !LOCAL_RE.test(up([it.nombreRaw, it.dosisRaw, it.viaRaw, it.frecuenciaRaw].join(' ')));
}
function startDay(dia, now) {
  if (dia == null) return null;
  var d = new Date(now || new Date());
  d.setDate(d.getDate() - (dia - 1));
  return dayOfDate(d);
}

/**
 * Active antibiotics with the treatment day. `from` = first day of treatment (day 1), null if day unknown.
 * Source: the medication list (Manejo); if it holds none, the Estado actual line.
 * @returns {{ name: string, label: string, day: number|null, from: string|null }[]}
 */
export function antibioticsOf(patient, recetaBlock, now) {
  var out = [];
  var items = recetaBlock && Array.isArray(recetaBlock.items) ? recetaBlock.items : [];
  var fecha = recetaBlock && recetaBlock.fechaActualizacion;
  items.forEach((it) => {
    if (!it || it.suspendido) return;
    if (classifyMedicationSoapCategory(it.nombreRaw) !== 'abx') return;
    var name = abxName(it.nombreRaw);
    if (!name) return;
    if (!isTreatment(it, name)) return;
    var day = effectiveDiaTratamiento(it.diaTratamiento, fecha, now);
    out.push({ name: name, label: String(it.nombreRaw).trim().slice(0, 120), day: day, from: startDay(day, now) });
  });
  if (out.length) return out;
  var text = patient && patient.monitoreo && patient.monitoreo.estadoClinico && patient.monitoreo.estadoClinico.abx;
  if (!text || !String(text).trim()) return out;
  var shown = rewriteAbxDisplayText(String(text), fecha || (patient.monitoreo && patient.monitoreo.abxDiaAnchorDate) || '', items, now);
  shown.split(/\n|;|\|/).forEach((line) => {
    line = line.trim();
    if (!line || /^(no|ninguno|sin)\b/i.test(line)) return;
    var m = /D[IÍ]A\s*#?\s*(\d+)/i.exec(line);
    var day = m ? parseInt(m[1], 10) : null;
    out.push({ name: abxName(line.replace(/\(?\s*D[IÍ]A\s*#?\s*\d+\s*\)?/i, '')), label: line.slice(0, 120), day: day, from: startDay(day, now) });
  });
  return out.filter((a) => a.name);
}

export function getPatient(patientId) {
  return (getPatients() || []).find((p) => p && String(p.id) === String(patientId)) || null;
}
export function antibiotics(patient) {
  return antibioticsOf(patient, patient && (getMedRecetaByPatient() || {})[patient.id]);
}

var NO_GERM_RE = /NEGATIV|CONTAMINAD|MICROBIOTA|SIN DESARROLLO/i;
var PENDING_RE = /preliminar|pendiente|en proceso/i;

/**
 * Cultures of one patient, as the Cultivos table reads them (one per sample and germ).
 * state 'pendiente' only when the report says preliminary/pending. No germ (negative, flora) -> organism ''.
 * @returns {{ id: string, type: string, kind: string, day: string|null, state: 'pendiente'|'final', organism: string, resistance: string, sensitivity: { drug: string, result: 'S'|'I'|'R' }[], isNew: boolean }[]}
 */
export function cultures(patientId) {
  var pid = String(patientId);
  var rows = extractCultivoTableRowsFromHistory(pid);
  var sets = (getLabHistory() || {})[pid] || [];
  var pending = pendingCultivosForPatient(pid);
  return rows.map((r) => cultureFact(r, sets, pending));
}

function sensitivityOf(sets, r, germ) {
  var set = sets.find((s) => String(s.id) === String(r.labSetId));
  var raw = set && set.sourceText ? extractSensCrudasForGermFromSource(set.sourceText, germ) : null;
  return (raw || []).map((s) => ({ drug: String(s.med || '').trim(), result: classifyAtbInterp(s.interp).toUpperCase() }));
}

function cultureFact(r, sets, pending) {
  var parts = String(r.organismo || '').split(/\s*·\s*/);
  var isGerm = !r.negativo && !NO_GERM_RE.test(r.organismo || '');
  var sens = isGerm ? sensitivityOf(sets, r, parts[0]) : [];
  var ms = r.sortKeyMs != null ? r.sortKeyMs : r.sortMs;
  return {
    id: String(r.labSetId) + '|' + parts[0] + '|' + (r.sitio || ''),
    type: r.tipoLabel || '',
    kind: r.tipoKey || '',
    day: ms ? dayOfDate(new Date(ms)) : null,
    state: PENDING_RE.test((r.organismo || '') + ' ' + (r.resistencias || '')) ? 'pendiente' : 'final',
    organism: isGerm ? parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase() : '',
    resistance: parts.slice(1).filter((t) => !PENDING_RE.test(t)).join(' · '),
    sensitivity: sens,
    isNew: !!findPendingForRow(pending, r, r.fechaMuestra),
  };
}

/** Highest temperature of each day, from the vital signs history. @returns {Map<string, number>} */
export function maxTempByDay(patient) {
  var out = new Map();
  liveHistorial(patient && patient.monitoreo && patient.monitoreo.historial).forEach((e) => {
    var d = new Date(e.recordedAt);
    if (isNaN(d)) return;
    var v = e.vitals || {};
    var temps = [v.temp, v.tempPeak].concat(((e.vitalSeries && e.vitalSeries.temp) || []).map((x) => x && x.value));
    var day = dayOfDate(d);
    temps.forEach((t) => {
      if (t == null || t === '') return;
      var n = Number(t);
      if (isFinite(n) && n > 0 && (!out.has(day) || n > out.get(day))) out.set(day, n);
    });
  });
  return out;
}

/** @returns {string[]} diagnoses, in the order of the patient's list */
export function diagnoses(patient) {
  if (!patient) return [];
  var list = Array.isArray(patient.diagnosticosList) && patient.diagnosticosList.length
    ? patient.diagnosticosList
    : parseDiagnosticosText(patient.diagnosticosText);
  return list.map((d) => String(d || '').trim()).filter(Boolean);
}

/**
 * Stay in the hospital. exact:true = a real admission date is in the data (service entry, else ER entry).
 * Otherwise the first lab or vital sign day, exact:false. null when there is nothing.
 * @returns {{ from: string, days: number, exact: boolean }|null}
 */
export function stay(patient, patientId, now) {
  var t = today(now);
  var iso = patient && [patient.fimiFecha, patient.fiuxFecha].map(accesoFechaToDateInputValue).find(Boolean);
  if (iso) return { from: iso, days: Math.max(1, daysBetween(iso, t) + 1), exact: true };
  var days = labSets(patientId).map(dayOf).concat([...maxTempByDay(patient).keys()]).filter(Boolean).sort();
  if (!days.length) return null;
  return { from: days[0], days: Math.max(1, daysBetween(days[0], t) + 1), exact: false };
}
