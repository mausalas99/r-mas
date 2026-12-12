/**
 * Corrects local wall-clock skew against the Worker's `Date` response header, so a Mac
 * with the wrong system time still stamps LWW-comparable `updatedAt` values the Worker
 * accepts — instead of every push being rejected as stale forever.
 */

let offsetMs = 0;

/** @param {string | null | undefined} dateHeaderValue HTTP `Date` response header */
export function noteServerDate(dateHeaderValue) {
  const serverMs = Date.parse(String(dateHeaderValue || ''));
  if (Number.isFinite(serverMs)) offsetMs = serverMs - Date.now();
}

/** @returns {string} ISO timestamp adjusted by the last known server/local clock offset */
export function cloudSyncNowIso() {
  return new Date(Date.now() + offsetMs).toISOString();
}

/**
 * Floor clock for content with no clock of its own and a patient with no census clock.
 * Fixed, so the echo guard sees the same (path, updatedAt) every cycle; low, so it never
 * beats a peer's real edit.
 */
export const CLOCKLESS_FLOOR_CLOCK = '2000-01-01T00:00:00.000Z';

/**
 * The Worker refuses any op clock not in toISOString form (it compares clocks as text).
 * Rewrites a parseable clock in another shape (no milliseconds, an offset, a SQLite
 * `YYYY-MM-DD HH:MM:SS`) to the same instant in that form; leaves an unparseable one as is.
 * @param {unknown} value
 */
export function toCanonicalOpClock(value) {
  if (typeof value !== 'string' || !value.trim()) return value;
  const s = value.trim();
  const ms = Date.parse(/^\d{4}-\d{2}-\d{2} \d/.test(s) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? `${s.replace(' ', 'T')}Z` : s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : value;
}

/**
 * Canonical updatedAt (and tombstone deletedAt) on every op, just before a push.
 * @template T @param {T[]} ops @returns {T[]}
 */
export function canonicalizeOpClocks(ops) {
  if (!Array.isArray(ops)) return ops;
  return ops.map((op) => {
    if (!op || typeof op !== 'object') return op;
    const o = /** @type {any} */ (op);
    const out = { ...o, updatedAt: toCanonicalOpClock(o.updatedAt) };
    if (/^tombstones\//.test(String(o.path || '')) && o.value && typeof o.value === 'object' && o.value.deletedAt) {
      out.value = { ...o.value, deletedAt: toCanonicalOpClock(o.value.deletedAt) };
    }
    return out;
  });
}
