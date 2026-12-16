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
  // Epoch ms (number or digits): same cut-off as labSetTimestamp, so small numbers are not guessed.
  if (typeof value === 'number') return Number.isFinite(value) && value > 1e11 && value < 8.64e15 ? new Date(value).toISOString() : value;
  if (typeof value !== 'string' || !value.trim()) return value;
  const s = value.trim();
  if (/^\d{12,16}$/.test(s)) return toCanonicalOpClock(Number(s)) === Number(s) ? value : toCanonicalOpClock(Number(s));
  // Day-first date, as parseDateDMY reads a lab `fecha`: local midnight.
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const d = new Date(+dmy[3], +dmy[2] - 1, +dmy[1]);
    return d.getMonth() === +dmy[2] - 1 && d.getDate() === +dmy[1] ? d.toISOString() : value;
  }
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

/*
 * Grid marks through Nube (entries/{id}/medAdmin). Contract, shared with R+ iOS:
 * R+-ios/docs/meds-sync-desktop-prompt.md.
 *   Wire:    { day, doses: { 'item|HH:mm': { s, at, by } }, prn: { item: [{ t, at, x? }] }, hidden: { item: { v, at } }, updatedAt }
 *            (`x: true` = a removed PRN dose, kept so the removal syncs; `updatedAt` = the op clock)
 *   Local:   patient.medAdmin = { day, notAdmin, hidden, prnLog }; absent key = given (the panel's shape)
 *   Sidecar: patient.medAdminSync = the last merged wire blob, with its stamps
 * Lives here, not in its own file: R+ HF and R+ Neumo already copy this file, and it has no
 * imports. In med-admin-schedule.mjs it split the receta chunk and added a start-up file.
 */

/** Clock for marks made before stamps existed: any real mark beats them. */
const UNSTAMPED_AT = '2000-01-01T00:00:00Z';

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const atMs = (row) => Date.parse(row?.at) || 0;
const keepRows = (map, ok) => Object.fromEntries(Object.entries(isPlain(map) ? map : {}).filter(([, row]) => ok(row)));

/** @returns the wire blob with only well-formed rows, or null when it is not one (missing, sealed, local shape). */
function cleanWire(v) {
  if (!isPlain(v) || v.notAdmin || !/^\d{4}-\d{2}-\d{2}$/.test(String(v.day || ''))) return null;
  const prn = {};
  for (const [id, rows] of Object.entries(isPlain(v.prn) ? v.prn : {})) {
    const ok = (Array.isArray(rows) ? rows : []).filter((r) => /^\d{2}:\d{2}$/.test(String(r?.t || '')));
    if (ok.length) prn[id] = ok;
  }
  return {
    day: v.day,
    doses: keepRows(v.doses, (r) => r?.s === 'given' || r?.s === 'notGiven'),
    prn,
    hidden: keepRows(v.hidden, (r) => typeof r?.v === 'boolean'),
    ...(Date.parse(v.updatedAt) ? { updatedAt: new Date(v.updatedAt).toISOString() } : {}),
  };
}

/** Per key: newer `at` wins; same instant → the row `wins` names. */
function mergeRowMaps(a, b, wins) {
  const out = { ...a };
  for (const [key, row] of Object.entries(b)) {
    const mine = out[key];
    const diff = mine ? atMs(row) - atMs(mine) : 1;
    if (diff > 0 || (diff === 0 && wins(row) && !wins(mine))) out[key] = row;
  }
  return out;
}

const byTime = (rows) => Object.fromEntries((rows || []).map((r) => [r.t, r]));

function mergePrn(a, b) {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    out[id] = Object.values(mergeRowMaps(byTime(a[id]), byTime(b[id]), (row) => row.x !== true)).sort((x, y) => x.t.localeCompare(y.t));
  }
  return out;
}

/** Merge two wire blobs. A side that is not a blob changes nothing. */
export function mergeMedAdmin(aIn, bIn) {
  const a = cleanWire(aIn);
  const b = cleanWire(bIn);
  if (!a || !b) return a || b;
  const hidden = mergeRowMaps(a.hidden, b.hidden, (row) => row.v);
  const clock = [a.updatedAt, b.updatedAt].filter(Boolean).sort().pop();
  const updatedAt = clock ? { updatedAt: clock } : {};
  if (a.day !== b.day) return { ...(a.day > b.day ? a : b), hidden, ...updatedAt };
  return {
    day: a.day,
    doses: mergeRowMaps(a.doses, b.doses, (row) => row.s === 'notGiven'),
    prn: mergePrn(a.prn, b.prn),
    hidden,
    ...updatedAt,
  };
}

/** Wire blob → the shape the panel and Estado actual read. */
export function medAdminToLocal(wire) {
  const keysWhere = (map, ok) => Object.fromEntries(Object.entries(map).filter(([, r]) => ok(r)).map(([k]) => [k, true]));
  const prnTimes = Object.entries(wire.prn).map(([id, rows]) => [id, rows.filter((r) => r.x !== true).map((r) => r.t)]);
  return {
    day: wire.day,
    notAdmin: keysWhere(wire.doses, (r) => r.s === 'notGiven'),
    hidden: keysWhere(wire.hidden, (r) => r.v),
    prnLog: Object.fromEntries(prnTimes.filter(([, times]) => times.length)),
  };
}

/** This patient's marks as a wire blob, unstamped old local ones included; null when there are none. */
export function medAdminToWire(patient) {
  const local = patient?.medAdmin;
  if (!isPlain(local)) return cleanWire(patient?.medAdminSync);
  const rows = (map, row) => Object.fromEntries(Object.keys(isPlain(map) ? map : {}).filter((k) => map[k]).map((k) => [k, row(map[k])]));
  return mergeMedAdmin(patient.medAdminSync, {
    day: local.day,
    doses: rows(local.notAdmin, () => ({ s: 'notGiven', at: UNSTAMPED_AT, by: 'desktop' })),
    prn: rows(local.prnLog, (times) => (Array.isArray(times) ? times : []).map((t) => ({ t, at: UNSTAMPED_AT }))),
    hidden: rows(local.hidden, () => ({ v: true, at: UNSTAMPED_AT })),
  });
}

/** Op clock of the sidecar: last local write or re-push, else the newest mark in it. Canonical ISO, as the Worker needs. */
export function medAdminOpClock(sync) {
  const wire = cleanWire(sync);
  const rows = wire ? [...Object.values(wire.doses), ...Object.values(wire.hidden), ...Object.values(wire.prn).flat()] : [];
  return new Date(Math.max(Date.parse(wire?.updatedAt) || 0, Date.parse(UNSTAMPED_AT), ...rows.map(atMs))).toISOString();
}

/** `2026-12-15T14:40:00-06:00`: local time with its offset, whole seconds. */
function isoWithOffset(ms) {
  const offset = -new Date(ms).getTimezoneOffset();
  const two = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  return new Date(ms + offset * 60000).toISOString().slice(0, 19) + (offset < 0 ? '-' : '+') + two(offset / 60) + ':' + two(offset % 60);
}

function storeMarks(patient, wire) {
  patient.medAdmin = medAdminToLocal(wire);
  patient.medAdminSync = wire;
}

/** Op clock for a blob about to go out: now, but always after the copy it replaces (a phone clock can run fast). */
const clockAfter = (wire, nowIso) => new Date(Math.max(Date.parse(nowIso), (Date.parse(wire?.updatedAt) || 0) + 1)).toISOString();

/**
 * One mark made by a person here. Writes the local shape and the stamped sidecar.
 * @param {Record<string, any>} patient mutated
 * @param {string} day local calendar day of the round
 * @param {string} nowIso
 * @param {'dose'|'hidden'|'prn'|'prnRemove'} kind
 * @param {string} key `item|HH:mm` for a dose, else the item id
 * @param {'given'|'notGiven'|boolean|string} value dose state, hidden flag, or PRN time
 */
export function stampMedAdmin(patient, day, nowIso, kind, key, value) {
  const prev = medAdminToWire(patient);
  const wire = prev?.day === day ? prev : { day, doses: {}, prn: {}, hidden: prev?.hidden || {} };
  // Always later than the mark it replaces: same-second undo, or a phone whose clock runs fast.
  const stamp = (old) => isoWithOffset(Math.max(Date.parse(nowIso), old ? atMs(old) + 1000 : 0));
  if (kind === 'dose') wire.doses[key] = { s: value, at: stamp(wire.doses[key]), by: 'desktop' };
  if (kind === 'hidden') wire.hidden[key] = { v: value, at: stamp(wire.hidden[key]) };
  if (kind === 'prn' || kind === 'prnRemove') {
    const rows = byTime(wire.prn[key]);
    const removed = kind === 'prnRemove';
    if (!rows[value] || (rows[value].x === true) !== removed) {
      rows[value] = { t: value, at: stamp(rows[value]), ...(removed ? { x: true } : {}) };
    }
    wire.prn[key] = Object.values(rows);
  }
  storeMarks(patient, { ...wire, updatedAt: clockAfter(prev, nowIso) });
}

/** Content that matters for "does one side lack something", order-free. */
function marksKey(wire) {
  const rows = (map, state) => Object.keys(map).sort().map((k) => [k, state(map[k]), atMs(map[k])]);
  return JSON.stringify([
    wire.day,
    rows(wire.doses, (r) => r.s),
    Object.keys(wire.prn).sort().map((id) => [id, rows(byTime(wire.prn[id]), (r) => r.x === true)]),
    rows(wire.hidden, (r) => r.v),
  ]);
}

/**
 * Pull: fold the room's blob into the local patient. No blob → nothing changes, ever.
 * @param {Record<string, any>} patient mutated
 * @param {unknown} incoming the room's blob
 * @param {unknown} superseded marks from blobs the same pull saw and the Worker then replaced
 * @param {string} nowIso
 * @param {(mine: unknown, theirs: unknown) => boolean} [mayRepush] loop guard
 * @returns {{ changed: boolean, repush: boolean }} repush: we hold marks the room lacks
 */
export function applyMedAdminToPatient(patient, incoming, superseded, nowIso, mayRepush = () => true) {
  const room = cleanWire(incoming);
  if (!patient || !room) return { changed: false, repush: false };
  const mine = medAdminToWire(patient);
  const merged = mergeMedAdmin(mergeMedAdmin(mine, superseded), room);
  // A new day with no mark yet (the grid was only opened) is not news for the room.
  const blank = merged.day !== room.day && !Object.keys(merged.doses).length && !Object.keys(merged.prn).length;
  const adds = marksKey(blank ? { ...merged, day: room.day, doses: room.doses, prn: room.prn } : merged) !== marksKey(room);
  const repush = adds && mayRepush(merged, room);
  const changed = !patient.medAdminSync || !mine || marksKey(mine) !== marksKey(merged);
  if (changed || repush) storeMarks(patient, repush ? { ...merged, updatedAt: clockAfter(merged, nowIso) } : merged);
  return { changed, repush };
}
