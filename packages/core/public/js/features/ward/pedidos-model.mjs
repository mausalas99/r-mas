/**
 * Study orders: pure logic. A record is kind «pedido», id `${day}:${patientId}`,
 * day = the day the study is FOR ('YYYY-MM-DD'), body { labs, otros, at }.
 */
import { comparePatientsByBed } from '../../../../lib/patient-bed-sort.mjs';

export const KIND = 'pedido';
export const KEEP_DAYS = 14;
export const STUDIES = ['BH', 'QS', 'ES', 'PFH', 'TP', 'Gaso'];

// First word of a resLabs row, as the app writes it («BH\t…», «PFHs\t…», «GASES\t…», «COAG\t…»).
const TAG = { BH: /^BH\b/i, QS: /^QS\b/i, ES: /^(ESC|ELECTROLITOS)\b/i, PFH: /^PFHs?\b/i, TP: /^COAG/i, Gaso: /^GASES\b/i };

/** @param {string} day 'YYYY-MM-DD' @param {number} n @returns {string} */
export function addDays(day, n) {
  const [y, m, d] = String(day).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export const orderId = (day, patientId) => day + ':' + patientId;

/** Split an order id. The patient id may hold «:». */
export function splitId(id) {
  const s = String(id);
  return { day: s.slice(0, 10), patientId: s.slice(11) };
}

export const emptyBody = () => ({ labs: [], otros: [], at: 0 });
export const isEmpty = (b) => !b || (!(b.labs || []).length && !(b.otros || []).length);

const clean = (b) => ({ labs: [...((b && b.labs) || [])], otros: [...((b && b.otros) || [])] });

/** @returns {object|null} new body, or null when nothing is left to order */
export function toggleLab(body, study, now = Date.now()) {
  const b = clean(body);
  b.labs = b.labs.includes(study) ? b.labs.filter((s) => s !== study) : STUDIES.filter((s) => s === study || b.labs.includes(s));
  return isEmpty(b) ? null : { ...b, at: now };
}

export function addOtro(body, text, now = Date.now()) {
  const t = String(text || '').trim();
  const b = clean(body);
  if (t && !b.otros.includes(t)) b.otros.push(t);
  return isEmpty(b) ? null : { ...b, at: now };
}

export function removeOtro(body, index, now = Date.now()) {
  const b = clean(body);
  b.otros.splice(index, 1);
  return isEmpty(b) ? null : { ...b, at: now };
}

/** Add what `from` has to `to`. Marks already in `to` stay. @returns {object|null} null when nothing changes */
export function mergeOrders(from, to, now = Date.now()) {
  if (isEmpty(from)) return null;
  const a = clean(from);
  const b = clean(to);
  const labs = STUDIES.filter((s) => a.labs.includes(s) || b.labs.includes(s));
  const otros = [...b.otros, ...a.otros.filter((o) => !b.otros.includes(o))];
  if (labs.length === b.labs.length && otros.length === b.otros.length) return null;
  return { labs, otros, at: now };
}

/** Did a lab set with this study arrive? @param {string[][]} resLabsOfSets @param {string} study */
export function arrived(resLabsOfSets, study) {
  const re = TAG[study];
  return !!re && resLabsOfSets.some((rows) => (rows || []).some((r) => re.test(String(r || '').trim())));
}

/** Studies in the order the resident reads them. */
export const studiesText = (b) => [...STUDIES.filter((s) => (b?.labs || []).includes(s)), ...(b?.otros || [])].join(', ');

/** Tab-separated: cuarto, name, studies. Patients without orders are left out. */
export function copyText(rows) {
  return rows
    .filter((r) => !isEmpty(r.body))
    .map((r) => [r.cuarto, r.nombre, studiesText(r.body)].join('\t'))
    .join('\n');
}

/** Ids of order records for a day older than KEEP_DAYS. @param {{ id: string }[]} list */
export function oldIds(list, today) {
  const limit = addDays(today, -KEEP_DAYS);
  return list.map((d) => d.id).filter((id) => splitId(id).day < limit);
}

/** Active patients in the app's bed order. */
export function wardPatients(patients) {
  return (patients || []).filter((p) => p && !p.archived).sort(comparePatientsByBed);
}

/** Bed text: floor and bed as the app shows them. */
export const bedText = (p) => [p.cuarto, p.cama].filter(Boolean).join(' · ');
