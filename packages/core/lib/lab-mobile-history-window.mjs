/**
 * Shared mobile lab history window (3 calendar days) — used by renderer + sync worker.
 */
import { labSetReportDate, parseFechaLabToMs } from '../public/js/tend-core.mjs';
import { MOBILE_LAB_HISTORY_DAYS } from '../public/js/features/cloud-mobile/origin.mjs';

export { MOBILE_LAB_HISTORY_DAYS };
const DAY_MS = 24 * 60 * 60 * 1000;

/** @param {Date} d */
function startOfLocalDayMs(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * @param {Date} [now]
 * @param {number} [days]
 */
export function mobileLabHistoryCutoffMs(now, days) {
  const ref = now instanceof Date ? now : new Date();
  const n = Math.max(1, Math.floor(Number(days) || MOBILE_LAB_HISTORY_DAYS));
  return startOfLocalDayMs(ref) - (n - 1) * DAY_MS;
}

/** @param {string} fechaStr @param {unknown} [horaStr] @param {Date} [reportDate] */
export function parseLabSetFechaToMs(fechaStr, horaStr, reportDate) {
  const t = String(fechaStr || '').trim();
  // ISO is only used here; every other format follows the desktop parser.
  const mIso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return parseFechaLabToMs(mIso ? `${mIso[3]}/${mIso[2]}/${mIso[1]}` : t, horaStr, reportDate);
}

/** @param {unknown} set */
export function inferLabSetMsFromId(set) {
  if (!set || typeof set !== 'object') return null;
  const row = /** @type {{ id?: unknown }} */ (set);
  const id = String(row.id || '').trim();
  const head = id.match(/^(\d{10,13})/);
  if (!head) return null;
  let ms = parseInt(head[1], 10);
  if (head[1].length === 10) ms *= 1000;
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Best-effort lab set timestamp for mobile window filtering.
 * @param {unknown} set
 */
export function resolveLabSetMs(set) {
  if (!set || typeof set !== 'object') return null;
  const row = /** @type {{ fecha?: unknown, hora?: unknown, id?: unknown, updatedAt?: unknown }} */ (set);
  if (row.fecha === 'Anterior' || row.id === 'migrated-anterior') return null;

  const fecha = String(row.fecha || '').trim();
  let ms = parseLabSetFechaToMs(fecha, row.hora, labSetReportDate(row));
  if (ms != null) return ms;

  ms = inferLabSetMsFromId(row);
  if (ms != null) return ms;

  const updatedAt = String(row.updatedAt || '').trim();
  if (updatedAt) {
    const parsed = Date.parse(updatedAt);
    if (Number.isFinite(parsed)) return parsed;
  }

  return null;
}

const CULTIVO_LINE = /^\s*(CULTIVO|BACTERIOLOGIA|UROCULTIVO|HEMOCULTIVO|FUNGICULTIVO|COPROCULTIVO|TINCION\s+DE\s+GRAM)\b|^\s*[A-ZÁÉÍÓÚÑ][A-ZÁÉÍÓÚÑ .()/-]*\s\d{1,2}\/\d{1,2}(\/\d{2,4})?\s*:/i;

/** True when any resLabs row starts a culture block (same starts as cultivo-block-core). @param {unknown} set */
export function labSetHasCultivo(set) {
  const rows = /** @type {{ resLabs?: unknown }} */ (set).resLabs;
  return Array.isArray(rows) && rows.some((r) => CULTIVO_LINE.test(String(r ?? '')));
}

/**
 * @param {unknown} set
 * @param {Date} [now]
 * @param {number} [days]
 */
export function isLabSetWithinMobileHistoryWindow(set, now, days) {
  if (!set || typeof set !== 'object') return false;
  const row = /** @type {{ fecha?: unknown, id?: unknown }} */ (set);
  if (row.fecha === 'Anterior' || row.id === 'migrated-anterior') return false;
  // Cultures stay on the phone past the window: results and ATB arrive days after the sample.
  if (labSetHasCultivo(set)) return true;

  const ms = resolveLabSetMs(set);
  if (ms == null) return true;
  const ref = now instanceof Date ? now : new Date();
  const windowDays = days != null ? days : MOBILE_LAB_HISTORY_DAYS;
  return ms >= mobileLabHistoryCutoffMs(ref, windowDays);
}

/**
 * @param {unknown[] | null | undefined} sets
 * @param {{ now?: Date, days?: number }} [opts]
 */
export function filterLabHistorySetsForMobileReference(sets, opts) {
  const list = Array.isArray(sets) ? sets : [];
  const now = opts && opts.now instanceof Date ? opts.now : new Date();
  const days = opts && opts.days != null ? opts.days : MOBILE_LAB_HISTORY_DAYS;
  return list.filter(function (set) {
    return isLabSetWithinMobileHistoryWindow(set, now, days);
  });
}

/**
 * @param {Record<string, unknown> | null | undefined} sidecarMap
 * @param {{ now?: Date, days?: number }} [opts]
 */
export function filterLabSidecarMapForMobileReference(sidecarMap, opts) {
  if (!sidecarMap || typeof sidecarMap !== 'object') return {};
  /** @type {Record<string, unknown>} */
  const out = {};
  Object.keys(sidecarMap).forEach(function (setId) {
    const set = sidecarMap[setId];
    if (isLabSetWithinMobileHistoryWindow(set, opts && opts.now, opts && opts.days)) {
      out[setId] = set;
    }
  });
  return out;
}
