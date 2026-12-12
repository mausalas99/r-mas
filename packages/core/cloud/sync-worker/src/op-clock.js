/**
 * Sync op clocks are compared as strings (lww.js), which only orders correctly when
 * every clock has the exact shape Date#toISOString produces: UTC, `Z`, milliseconds.
 * `12:00:00.001Z` sorts before `12:00:00Z`, and an offset like `+02:00` is ignored, so
 * any other shape could let an older edit win or an older re-admit undo a delete.
 */
const ISO_CLOCK_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** @param {unknown} value @returns {boolean} true only for a real instant in toISOString form */
export function isCanonicalIsoClock(value) {
  if (typeof value !== 'string' || !ISO_CLOCK_RE.test(value)) return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}
