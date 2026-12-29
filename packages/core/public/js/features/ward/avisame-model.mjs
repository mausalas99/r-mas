/**
 * «Avísame si…»: pure logic. A rule is kind «aviso», body
 * { patientId, k|null, ev|null, op:'sube'|'baja', v, baseline, createdAt, fired:null|{day,value,at}, seen }.
 * `baseline` lists what already existed when the rule was made («s:<set>», «c:<culture>»):
 * a rule fires only for a result that is not in it. A result is never judged by its date alone.
 */
export const KIND = 'aviso';
export const EVENTS = ['Labs nuevos', 'Resultado de cultivo'];
/** Limit a new rule starts with, per lab: [op, value]. */
export const LIMITS = { K: ['sube', 5.5], Na: ['baja', 130], Cr: ['sube', 2], Hb: ['baja', 7], Leu: ['sube', 15], Plt: ['baja', 50] };

export const newId = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Id of a lab set; sets without one are known by date, hour and size. */
export const setKey = (s) => 's:' + (s && s.id != null && s.id !== '' ? s.id : [s && s.fecha, s && s.hora, ((s && s.resLabs) || []).join('').length].join('|'));
const localDay = (ms) => { const d = new Date(ms || 0); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); };
const cxKey = (c) => 'c:' + c.id;

/** Everything that exists now. Only finished cultures count: a pending one that finishes is a new result. */
export function baselineOf(sets, cultures) {
  return [...sets.map(setKey), ...cultures.filter((c) => c.state === 'final').map(cxKey)];
}

const validForm = ({ patientId, k, ev, op, v }) => {
  if (!patientId || (!k) === (!ev)) return false;
  if (ev) return EVENTS.includes(ev);
  return k in LIMITS && ['sube', 'baja'].includes(op) && typeof v === 'number' && Number.isFinite(v);
};

/** @returns {object|null} the rule body, or null when the form is not valid */
export function makeRule(form, sets, cultures, now = Date.now()) {
  if (!validForm(form)) return null;
  const { patientId, k, ev, op, v } = form;
  return {
    patientId: String(patientId), k: k || null, ev: ev || null, op: k ? op : 'sube', v: k ? v : 0,
    baseline: baselineOf(sets, cultures), createdAt: now, fired: null, seen: false,
  };
}

export const ruleText = (r) => (r.ev ? `Cuando llegue: ${r.ev}` : `${r.k} ${r.op} de ${r.v}`);

/** The last value already passes the limit: the rule would not fire until the next result. */
export const alreadyPast = (now, op, v) => Number.isFinite(now) && Number.isFinite(v) && (op === 'sube' ? now > v : now < v);

function firesOnValue(rule, fresh, data, now) {
  for (let i = fresh.length - 1; i >= 0; i -= 1) {
    const x = data.value(fresh[i], rule.k);
    if (Number.isFinite(x) && (rule.op === 'sube' ? x > rule.v : x < rule.v)) return { day: data.dayOf(fresh[i]) || '', value: x, at: now };
  }
  return null;
}

/**
 * Does this rule fire now?
 * @param {object} rule
 * @param {{ sets: any[], cultures: any[], value: (set: any, key: string) => number|null, dayOf: (set: any) => string|null }} data
 * @returns {{ day: string, value: number|null, at: number }|null}
 */
export function evaluate(rule, data, now = Date.now()) {
  if (!rule || rule.fired) return null;
  const known = new Set(rule.baseline || []);
  if (rule.ev === 'Resultado de cultivo') {
    const c = data.cultures.find((x) => x.state === 'final' && !known.has(cxKey(x)));
    return c ? { day: c.day || '', value: null, at: now } : null;
  }
  // Old labs loaded later are not news: only sets from the day before the rule on.
  const since = localDay(rule.createdAt - 86400000);
  const fresh = data.sets.filter((s) => !known.has(setKey(s)) && !(data.dayOf(s) < since));
  if (rule.ev === 'Labs nuevos') return fresh.length ? { day: data.dayOf(fresh[fresh.length - 1]) || '', value: null, at: now } : null;
  return firesOnValue(rule, fresh, data, now);
}

/** Rules that fire now. @param {{ id: string, body: any }[]} list @param {(patientId: string) => any} read */
export function newlyFired(list, read, now = Date.now()) {
  const cache = new Map();
  const out = [];
  for (const { id, body } of list) {
    if (!body || body.fired) continue;
    if (!cache.has(body.patientId)) cache.set(body.patientId, read(body.patientId));
    const fired = evaluate(body, cache.get(body.patientId), now);
    if (fired) out.push({ id, body, fired });
  }
  return out;
}

/** Text of the toast: «Cto. 312: K 5.9». */
export function firedText(rule, fired, cuarto) {
  const what = rule.ev === 'Labs nuevos' ? 'labs nuevos' : rule.ev ? 'resultado de cultivo' : `${rule.k} ${fired.value}`;
  return `Cto. ${cuarto || '?'}: ${what}`;
}

/** The patient's door in the header. @param {any[]} bodies rules of that patient */
export function doorState(bodies) {
  if (bodies.some((r) => r.fired)) return { attr: 'fired', text: 'Aviso cumplido' };
  if (bodies.length) return { attr: 'on', text: `Avisos ${bodies.length}` };
  return { attr: '', text: 'Avísame si…' };
}

/** Patients with a fired rule that was not seen. @returns {Set<string>} */
export function dotPatients(bodies) {
  return new Set(bodies.filter((r) => r.fired && !r.seen).map((r) => String(r.patientId)));
}

/** Ids of old rules whose patient is gone. The list can miss a patient for a while (undo, another room), so recent rules stay. */
export function orphanIds(list, patientIds, now = Date.now()) {
  const have = new Set(patientIds.map(String));
  return list.filter((d) => d.body && !have.has(String(d.body.patientId)) && now - (d.body.createdAt || 0) > 30 * 86400000).map((d) => d.id);
}
