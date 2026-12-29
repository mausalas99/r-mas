import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeRule, evaluate, newlyFired, firedText, doorState, dotPatients, orphanIds, alreadyPast, ruleText, baselineOf, setKey,
} from './avisame-model.mjs';

const set = (id, K, day = '2026-12-28') => ({ id, K, day });
const data = (sets, cultures = []) => ({ sets, cultures, value: (s, k) => s[k] ?? null, dayOf: (s) => s.day });

test('a new rule needs a lab with a finite limit, or one event', () => {
  const f = (o) => makeRule({ patientId: 'p', ...o }, [], [], 1);
  assert.ok(f({ k: 'K', op: 'sube', v: 5.5 }));
  assert.equal(f({ k: 'K', op: 'sube', v: NaN }), null);
  assert.equal(f({ k: 'K', op: 'sube', v: Infinity }), null);
  assert.equal(f({ k: 'K', op: 'sube', v: '5' }), null);
  assert.equal(f({ k: 'XX', op: 'sube', v: 5 }), null);
  assert.equal(f({ k: 'K', ev: 'Labs nuevos', op: 'sube', v: 5 }), null);
  assert.equal(f({}), null);
  assert.equal(f({ ev: 'Otra cosa' }), null);
  assert.ok(f({ ev: 'Labs nuevos' }));
  assert.equal(makeRule({ k: 'K', op: 'sube', v: 5 }, [], [], 1), null);
});

test('value rule: old value past the limit does not fire; a later result does, once', () => {
  const old = set('s1', 6.1);
  const r = makeRule({ patientId: 'p', k: 'K', op: 'sube', v: 5.5 }, [old], [], 1);
  assert.equal(evaluate(r, data([old])), null);
  const ok = set('s2', 4.9);
  assert.equal(evaluate(r, data([old, ok])), null);
  const hit = set('s3', 5.9, '2026-12-29');
  const f = evaluate(r, data([old, ok, hit]), 7);
  assert.deepEqual(f, { day: '2026-12-29', value: 5.9, at: 7 });
  assert.equal(evaluate({ ...r, fired: f }, data([old, ok, hit])), null);
});

test('a result from the same day as the rule still fires when it is new', () => {
  const r = makeRule({ patientId: 'p', k: 'K', op: 'sube', v: 5.5 }, [set('s1', 4)], [], 1);
  assert.equal(evaluate(r, data([set('s1', 4), set('s2', 6)])).value, 6);
});

test('baja rule and non finite value in a new set', () => {
  const r = makeRule({ patientId: 'p', k: 'Hb', op: 'baja', v: 7 }, [], [], 1);
  assert.equal(evaluate(r, data([{ id: 'a', Hb: NaN, day: 'd' }])), null);
  assert.equal(evaluate(r, data([{ id: 'a', Hb: null, day: 'd' }])), null);
  assert.equal(evaluate(r, data([{ id: 'a', Hb: 6.4, day: 'd' }])).value, 6.4);
  assert.equal(evaluate(r, data([{ id: 'a', Hb: 7, day: 'd' }])), null, 'equal is not below');
});

test('labs nuevos fires on any set not known before', () => {
  const r = makeRule({ patientId: 'p', ev: 'Labs nuevos' }, [set('s1', 1)], [], 1);
  assert.equal(evaluate(r, data([set('s1', 1)])), null);
  assert.ok(evaluate(r, data([set('s1', 1), set('s2', 1)])));
});

test('sets without id are known by date, hour and size', () => {
  const a = { fecha: '28/12/2026', hora: '07:00', resLabs: ['BH\tx'] };
  assert.equal(setKey(a), setKey({ ...a }));
  assert.notEqual(setKey(a), setKey({ ...a, hora: '08:00' }));
  assert.deepEqual(baselineOf([a], []), [setKey(a)]);
});

test('culture rule: new final culture fires; a pending one that ends fires; a pending one does not', () => {
  const pend = { id: 'c1', state: 'pendiente', day: '2026-12-27' };
  const r = makeRule({ patientId: 'p', ev: 'Resultado de cultivo' }, [], [pend, { id: 'c0', state: 'final' }], 1);
  assert.equal(evaluate(r, data([], [pend, { id: 'c0', state: 'final' }, { id: 'c2', state: 'pendiente' }])), null);
  assert.equal(evaluate(r, data([], [{ ...pend, state: 'final', day: '2026-12-28' }, { id: 'c0', state: 'final' }])).day, '2026-12-28');
  assert.ok(evaluate(r, data([], [{ id: 'c9', state: 'final' }])));
});

test('newlyFired reads each patient once and skips fired rules', () => {
  let reads = 0;
  const read = () => { reads += 1; return data([set('s2', 9)]); };
  const mk = (pid) => makeRule({ patientId: pid, k: 'K', op: 'sube', v: 5 }, [], [], 1);
  const list = [{ id: 'a', body: mk('p1') }, { id: 'b', body: mk('p1') }, { id: 'c', body: { ...mk('p2'), fired: { day: '', value: 1, at: 1 } } }];
  assert.deepEqual(newlyFired(list, read, 3).map((x) => x.id), ['a', 'b']);
  assert.equal(reads, 1);
});

test('texts and door state', () => {
  assert.equal(firedText({ k: 'K' }, { value: 5.9 }, '312'), 'Cto. 312: K 5.9');
  assert.equal(firedText({ ev: 'Labs nuevos' }, { value: null }, '312'), 'Cto. 312: labs nuevos');
  assert.equal(ruleText({ k: 'K', op: 'sube', v: 5.5 }), 'K sube de 5.5');
  assert.deepEqual(doorState([]), { attr: '', text: 'Avísame si…' });
  assert.deepEqual(doorState([{}, {}]), { attr: 'on', text: 'Avisos 2' });
  assert.deepEqual(doorState([{}, { fired: {} }]), { attr: 'fired', text: 'Aviso cumplido' });
});

test('dot only for unseen fired rules; orphans', () => {
  const b = [{ patientId: 'p1', fired: {}, seen: false }, { patientId: 'p2', fired: {}, seen: true }, { patientId: 'p3', fired: null }];
  assert.deepEqual([...dotPatients(b)], ['p1']);
  assert.deepEqual(orphanIds([{ id: 'x', body: { patientId: 'gone' } }, { id: 'y', body: { patientId: 'p1' } }], ['p1']), ['x']);
  assert.equal(alreadyPast(6, 'sube', 5.5), true);
  assert.equal(alreadyPast(5, 'sube', 5.5), false);
  assert.equal(alreadyPast(null, 'sube', 5.5), false);
});

test('labs from before the rule that load later do not fire', () => {
  const now = new Date(2026, 11, 28, 12).getTime();
  const rule = makeRule({ patientId: 'p1', k: 'K', op: 'sube', v: 5.5 }, [], [], now);
  const at = (day) => ({ sets: [{ id: 'n', day }], cultures: [], value: () => 6, dayOf: (x) => x.day });
  assert.equal(evaluate(rule, at('2026-12-20')), null);
  assert.equal(evaluate(rule, at('2026-12-28')).value, 6);
  assert.equal(evaluate(rule, at(null)).value, 6);
});

test('a recent rule stays when its patient is missing from the list', () => {
  const now = Date.now();
  assert.deepEqual(orphanIds([{ id: 'x', body: { patientId: 'gone', createdAt: now } }], ['p1'], now), []);
});
