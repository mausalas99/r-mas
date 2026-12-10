/**
 * Rotation month (YYYY-MM) in Mexico City time — same key as the Nube month rooms
 * (defaultTurnKey in cloud/sync-worker/src/turn-key.js, currentTurnKey in
 * public/js/features/cloud-sync/ensure-turn-room.mjs). Pure: used by Electron main
 * (lib/db) and the renderer (create-team form), so no Node imports.
 */
export const ROTATION_MONTH_TIMEZONE = 'America/Mexico_City';

/** Last days of a month in which «Crear equipo» defaults to next month's rotation. */
export const NEXT_MONTH_DEFAULT_LAST_DAYS = 5;

const MONTHS_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** @param {Date|string|number} [now] @returns {{ year: number, month: number, day: number }} */
function mexicoCityParts(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ROTATION_MONTH_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  /** @type {Record<string, string>} */
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return { year: Number(map.year), month: Number(map.month), day: Number(map.day) };
}

/** @param {number} year @param {number} month 1–12 */
function formatMonth(year, month) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/** True for a well-formed YYYY-MM key. @param {unknown} value */
export function isRotationMonth(value) {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** Current rotation month in Mexico City. @param {Date|string|number} [now] */
export function currentRotationMonth(now = new Date()) {
  const { year, month } = mexicoCityParts(now);
  return formatMonth(year, month);
}

/** `month` moved by `delta` months. @param {string} month YYYY-MM @param {number} delta */
export function shiftRotationMonth(month, delta) {
  const [y, m] = String(month).split('-').map(Number);
  const index = y * 12 + (m - 1) + Number(delta || 0);
  return formatMonth(Math.floor(index / 12), (index % 12) + 1);
}

/** Next rotation month in Mexico City. @param {Date|string|number} [now] */
export function nextRotationMonth(now = new Date()) {
  return shiftRotationMonth(currentRotationMonth(now), 1);
}

/** Days left in the Mexico City month after today (0 on the last day). @param {Date|string|number} [now] */
export function daysLeftInRotationMonth(now = new Date()) {
  const { year, month, day } = mexicoCityParts(now);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return lastDay - day;
}

/**
 * Default choice of the create-team «¿Para qué rotación?» field: «next» in the last
 * NEXT_MONTH_DEFAULT_LAST_DAYS days of the month (Mexico City), «current» otherwise.
 * @param {Date|string|number} [now]
 * @returns {'current'|'next'}
 */
export function defaultCreateRotationChoice(now = new Date()) {
  return daysLeftInRotationMonth(now) < NEXT_MONTH_DEFAULT_LAST_DAYS ? 'next' : 'current';
}

/** «enero», «febrero»… for a YYYY-MM key; '' when malformed. @param {string} month */
export function rotationMonthNameEs(month) {
  if (!isRotationMonth(month)) return '';
  return MONTHS_ES[Number(month.slice(5, 7)) - 1];
}
