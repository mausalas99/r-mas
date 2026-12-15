// Meds grid marks through Nube (contract: R+-ios/docs/meds-sync-desktop-prompt.md). Synthetic data.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeMedAdmin, medAdminToLocal, medAdminToWire, stampMedAdmin, applyMedAdminToPatient, medAdminOpClock } from './features/cloud-sync/cloud-sync-clock.mjs';
import { generateDek } from './features/cloud-sync/crypto.mjs';
import { encryptOpsForPush, decryptOpsFromPull, isEncryptedContentPath } from './features/cloud-sync/cloud-sync-crypto-wire.mjs';
import { opsToLanEntries } from './features/cloud-sync/pull-apply-state.mjs';
import { mapPatientEntryToCloudBundleOps, pickCensusFields } from './features/cloud-sync/mutate-bridge-ops.mjs';
import { pickCensusFields as pickCensusFieldsLib } from '../../lib/clinical-repo/sync/op-encoder-shared.mjs';
import { rebuildMonitoreoOps } from './features/cloud-sync/sync-runtime-pull-push.mjs';
import { applyLanPatientEntries, configurePatientEntries } from './features/sync-apply/patient-entries.mjs';
import { getPatients } from './app-state.mjs';

const DAY = '2026-12-15';
const at = (hhmm) => `${DAY}T${hhmm}:00-06:00`;
const dose = (s, hhmm, by = 'desktop') => ({ s, at: at(hhmm), by });
const blob = (over = {}) => ({ day: DAY, doses: {}, prn: {}, hidden: {}, ...over });
/** The doc's example, with real times in place of "ISO". */
const PHONE = {
  day: DAY,
  doses: { 'a1|06:00': dose('given', '06:12', 'ios-demo'), 'a1|14:00': dose('notGiven', '14:40') },
  prn: { a2: [{ t: '09:30', at: at('09:31') }] },
  hidden: { a3: { v: true, at: at('09:00') } },
  updatedAt: '2026-12-15T20:40:00.000Z',
};
const NOW = '2026-12-15T21:00:00.000Z';
const op = (value, updatedAt = NOW) => ({ path: 'entries/p1/medAdmin', value, updatedAt, actorId: 'demo' });
/** Merge must not depend on which side runs it. */
const both = (a, b) => {
  const ab = mergeMedAdmin(a, b);
  assert.deepEqual(mergeMedAdmin(b, a), ab);
  return ab;
};

describe('mergeMedAdmin', () => {
  const K = 'a1|06:00';
  it('the newer mark wins, by instant and not by text', () => {
    const older = blob({ doses: { [K]: { s: 'given', at: '2026-12-15T13:00:00Z', by: 'x' } } }); // 07:00 -06:00
    assert.equal(both(older, blob({ doses: { [K]: dose('notGiven', '08:00') } })).doses[K].s, 'notGiven');
  });
  it('same time: notGiven wins', () => {
    assert.equal(both(blob({ doses: { [K]: dose('given', '08:00') } }), blob({ doses: { [K]: dose('notGiven', '08:00') } })).doses[K].s, 'notGiven');
  });
  it('an undo (newer given) wins over notGiven and stays a real entry', () => {
    assert.equal(both(blob({ doses: { [K]: dose('notGiven', '08:00') } }), blob({ doses: { [K]: dose('given', '08:01') } })).doses[K].s, 'given');
  });
  it('keeps doses only one side has, and unions PRN by time', () => {
    const m = both(
      blob({ doses: { x: dose('notGiven', '08:00') }, prn: { a2: [{ t: '09:30', at: at('09:31') }] } }),
      blob({ doses: { y: dose('given', '08:00') }, prn: { a2: [{ t: '09:30', at: at('09:40') }, { t: '12:00', at: at('12:01') }] } }),
    );
    assert.deepEqual(Object.keys(m.doses).sort(), ['x', 'y']);
    assert.deepEqual(m.prn.a2, [{ t: '09:30', at: at('09:40') }, { t: '12:00', at: at('12:01') }]);
  });
  it('a removed PRN dose stays removed on both, a later one comes back, a tie keeps the dose', () => {
    const given = blob({ prn: { a2: [{ t: '09:30', at: at('09:31') }] } });
    const gone = (hhmm) => blob({ prn: { a2: [{ t: '09:30', at: at(hhmm), x: true }] } });
    const removed = both(given, gone('09:45'));
    assert.equal(removed.prn.a2[0].x, true); // the tombstone travels on
    assert.deepEqual(medAdminToLocal(removed).prnLog, {});
    assert.deepEqual(medAdminToLocal(both(removed, blob({ prn: { a2: [{ t: '09:30', at: at('09:50') }] } }))).prnLog, { a2: ['09:30'] });
    assert.deepEqual(medAdminToLocal(both(given, gone('09:31'))).prnLog, { a2: ['09:30'] });
  });
  it('hidden, same time: stays hidden, as on the phone', () => {
    const h = (v) => blob({ hidden: { a3: { v, at: at('09:00') } } });
    assert.equal(both(h(true), h(false)).hidden.a3.v, true);
  });
  it('a newer day replaces doses and PRN but keeps merged hidden', () => {
    const next = { day: '2026-12-16', doses: {}, prn: {}, hidden: { a4: { v: true, at: '2026-12-16T07:00:00-06:00' } } };
    const m = both(PHONE, next);
    assert.deepEqual([m.day, m.doses, m.prn], ['2026-12-16', {}, {}]);
    assert.deepEqual(Object.keys(m.hidden).sort(), ['a3', 'a4']);
  });
  it('a missing or broken side changes nothing', () => {
    for (const bad of [null, undefined, {}, 'x', { enc: 1, iv: 'a', ct: 'b' }, { day: '2099-01-01', notAdmin: {} }]) {
      assert.deepEqual(both(PHONE, bad), PHONE);
    }
  });
});

describe('local shape', () => {
  it('the doc blob becomes the shape the panel reads', () => {
    assert.deepEqual(medAdminToLocal(PHONE), { day: DAY, notAdmin: { 'a1|14:00': true }, hidden: { a3: true }, prnLog: { a2: ['09:30'] } });
  });
  it('old local marks with no stamps still read, and lose to any real mark', () => {
    const patient = { medAdmin: { day: DAY, notAdmin: { 'a1|06:00': true, 'a1|22:00': true }, hidden: { a9: true }, prnLog: { a2: ['08:00'] } } };
    applyMedAdminToPatient(patient, PHONE, null, NOW);
    assert.deepEqual(patient.medAdmin, {
      day: DAY, notAdmin: { 'a1|14:00': true, 'a1|22:00': true }, hidden: { a3: true, a9: true }, prnLog: { a2: ['08:00', '09:30'] },
    });
  });
  it('desktop marks produce the doc shape', () => {
    const patient = {};
    stampMedAdmin(patient, DAY, NOW, 'dose', 'a1|14:00', 'notGiven');
    stampMedAdmin(patient, DAY, NOW, 'prn', 'a2', '09:30');
    stampMedAdmin(patient, DAY, NOW, 'hidden', 'a3', true);
    const wire = medAdminToWire(patient);
    const stamp = wire.doses['a1|14:00'].at;
    assert.match(stamp, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
    assert.equal(Date.parse(stamp), Date.parse(NOW));
    assert.deepEqual(wire, {
      day: DAY,
      doses: { 'a1|14:00': { s: 'notGiven', at: stamp, by: 'desktop' } },
      prn: { a2: [{ t: '09:30', at: stamp }] },
      hidden: { a3: { v: true, at: stamp } },
      updatedAt: wire.updatedAt,
    });
    assert.ok(wire.updatedAt >= NOW);
    assert.deepEqual(patient.medAdmin, { day: DAY, notAdmin: { 'a1|14:00': true }, hidden: { a3: true }, prnLog: { a2: ['09:30'] } });
  });
  it('an undo in the same second, or over a phone with a fast clock, still wins', () => {
    const patient = {};
    stampMedAdmin(patient, DAY, NOW, 'dose', 'k|06:00', 'notGiven');
    const before = medAdminToWire(patient);
    stampMedAdmin(patient, DAY, NOW, 'dose', 'k|06:00', 'given');
    assert.equal(mergeMedAdmin(before, medAdminToWire(patient)).doses['k|06:00'].s, 'given');
    assert.deepEqual(patient.medAdmin.notAdmin, {});
  });
  it('removing a PRN dose here leaves a tombstone the room copy cannot undo', () => {
    const patient = {};
    applyMedAdminToPatient(patient, PHONE, null, NOW);
    stampMedAdmin(patient, DAY, NOW, 'prnRemove', 'a2', '09:30');
    assert.deepEqual(patient.medAdmin.prnLog, {});
    assert.deepEqual(applyMedAdminToPatient(patient, PHONE, null, NOW), { changed: false, repush: true });
    assert.deepEqual(patient.medAdmin.prnLog, {});
    stampMedAdmin(patient, DAY, NOW, 'prn', 'a2', '09:30');
    assert.deepEqual(patient.medAdmin.prnLog, { a2: ['09:30'] });
  });
  it('the push clock beats a room copy stamped by a fast phone', () => {
    const patient = {};
    applyMedAdminToPatient(patient, { ...PHONE, updatedAt: '2026-12-15T22:00:00.000Z' }, null, NOW);
    stampMedAdmin(patient, DAY, NOW, 'dose', 'a1|22:00', 'notGiven');
    assert.ok(medAdminOpClock(patient.medAdminSync) > '2026-12-15T22:00:00.000Z');
  });
  it('the first mark of a new day drops yesterday and keeps hidden', () => {
    const patient = {};
    applyMedAdminToPatient(patient, PHONE, null, NOW);
    stampMedAdmin(patient, '2026-12-16', '2026-12-16T13:00:00.000Z', 'dose', 'a1|06:00', 'notGiven');
    const wire = medAdminToWire(patient);
    assert.deepEqual([wire.day, Object.keys(wire.doses), wire.prn, Object.keys(wire.hidden)], ['2026-12-16', ['a1|06:00'], {}, ['a3']]);
  });
});

describe('wire', () => {
  it('medAdmin is sealed, and the doc blob opens into the grid marks', async () => {
    assert.equal(isEncryptedContentPath('entries/p1/medAdmin'), true);
    const dek = await generateDek();
    const sealed = await encryptOpsForPush(dek, [op(PHONE)]);
    assert.equal(sealed[0].value.enc, 1);
    const [entry] = opsToLanEntries(await decryptOpsFromPull(dek, sealed));
    const patient = { id: 'p1' };
    applyMedAdminToPatient(patient, entry.patient.medAdmin, null, NOW);
    assert.deepEqual(patient.medAdmin.notAdmin, { 'a1|14:00': true });
  });
  it('the marks go out only on their own path, never in plain `fields`', () => {
    const patient = { id: 'p1', nombre: 'DEMO', lanUpdatedAt: '2026-12-15T10:00:00.000Z' };
    stampMedAdmin(patient, DAY, NOW, 'dose', 'a1|14:00', 'notGiven');
    for (const pick of [pickCensusFields, pickCensusFieldsLib]) {
      assert.deepEqual(Object.keys(pick(patient)).filter((k) => k.startsWith('medAdmin')), []);
    }
    const sent = mapPatientEntryToCloudBundleOps({ patient }, { actorId: 'a', updatedAt: NOW }).find((o) => o.path === 'entries/p1/medAdmin');
    assert.deepEqual(sent.value, medAdminToWire(patient));
    assert.ok(sent.updatedAt >= NOW);
    assert.equal(new Date(sent.updatedAt).toISOString(), sent.updatedAt);
  });
  it('a patient with no synced marks sends no medAdmin op', () => {
    const ops = mapPatientEntryToCloudBundleOps({ patient: { id: 'p1', medAdmin: { day: DAY, notAdmin: {}, hidden: {}, prnLog: {} } } }, { actorId: 'a', updatedAt: NOW });
    assert.equal(ops.some((o) => o.path.endsWith('/medAdmin')), false);
  });
  it('plain medAdmin inside `fields` (an older desktop) is ignored', () => {
    const [entry] = opsToLanEntries([{ path: 'entries/p1/fields', value: { nombre: 'DEMO', medAdmin: { day: DAY, notAdmin: {} } }, updatedAt: NOW, actorId: 'old' }]);
    assert.equal('medAdmin' in entry.patient, false);
  });
  it('a queued op is rebuilt from the merged local marks just before the push', () => {
    const patient = {};
    stampMedAdmin(patient, DAY, NOW, 'dose', 'a1|22:00', 'notGiven');
    const rows = [{ clientMutationId: 'm', ops: [op(medAdminToWire(patient))] }];
    applyMedAdminToPatient(patient, PHONE, null, '2026-12-15T21:05:00.000Z');
    const out = rebuildMonitoreoOps(rows, (pid, field) => (field === 'medAdmin' ? patient.medAdminSync : null))[0].ops[0];
    assert.deepEqual(Object.keys(out.value).sort(), ['day', 'doses', 'hidden', 'prn', 'updatedAt']);
    assert.deepEqual(Object.keys(out.value.doses).sort(), ['a1|06:00', 'a1|14:00', 'a1|22:00']);
    assert.ok(out.updatedAt >= '2026-12-15T21:05:00.000Z');
  });
});

describe('pull into the local patient', () => {
  const OPTS = { skipTeamScopeFilter: true };
  const withPatient = (patient, fn) => {
    const before = getPatients().slice();
    getPatients().length = 0;
    getPatients().push(patient);
    configurePatientEntries({ ensureUniquePatientName: (n) => String(n || 'X'), applyImportEntry: () => 'x', findPatientByRegistro: () => null });
    try { fn(patient); } finally { getPatients().length = 0; getPatients().push(...before); }
  };
  const marked = () => {
    const p = { id: 'p1', nombre: 'DEMO' };
    stampMedAdmin(p, DAY, NOW, 'dose', 'a1|22:00', 'notGiven');
    return p;
  };
  it('a pull with no medAdmin, null, or a sealed one never clears local marks', () => {
    for (const ops of [
      [{ path: 'entries/p1/fields', value: { nombre: 'DEMO', cama: '3' }, updatedAt: NOW, actorId: 'b' }],
      [op(null)],
      [op({ enc: 1, iv: 'a', ct: 'b' })],
    ]) {
      withPatient(marked(), (p) => {
        const before = structuredClone([p.medAdmin, p.medAdminSync]);
        applyLanPatientEntries(opsToLanEntries(ops), OPTS);
        assert.deepEqual([p.medAdmin, p.medAdminSync], before);
      });
    }
  });
  it('merges the room marks, and asks for a fresh push when we hold more', () => {
    withPatient(marked(), (p) => {
      const clock = medAdminOpClock(p.medAdminSync);
      applyLanPatientEntries(opsToLanEntries([op(PHONE)]), OPTS);
      assert.deepEqual(p.medAdmin.notAdmin, { 'a1|14:00': true, 'a1|22:00': true });
      assert.ok(medAdminOpClock(p.medAdminSync) >= clock);
    });
  });
  it('two blobs in one pull: marks only the first one had are kept and pushed again', () => {
    withPatient({ id: 'p1', nombre: 'DEMO' }, (p) => {
      const second = blob({ doses: { 'b|06:00': dose('notGiven', '07:00') } });
      applyLanPatientEntries(opsToLanEntries([op(PHONE), op(second)]), OPTS);
      assert.deepEqual(p.medAdmin.notAdmin, { 'a1|14:00': true, 'b|06:00': true });
      assert.ok(p.medAdminSync.updatedAt > NOW);
    });
  });
  it('a patient new to this device gets the room marks', () => {
    withPatient({ id: 'other', nombre: 'X' }, () => {
      applyLanPatientEntries(opsToLanEntries([{ path: 'entries/p1/fields', value: { nombre: 'DEMO' }, updatedAt: NOW, actorId: 'b' }, op(PHONE)]), OPTS);
      assert.deepEqual(getPatients().find((p) => p.id === 'p1').medAdmin.notAdmin, { 'a1|14:00': true });
    });
  });
  it('the room holds all we hold: no new push', () => {
    const p = {};
    assert.deepEqual(applyMedAdminToPatient(p, PHONE, null, NOW), { changed: true, repush: false });
    assert.deepEqual(applyMedAdminToPatient(p, PHONE, null, NOW), { changed: false, repush: false });
  });
});

// One test per case of the phone's RPlusTests/MedMarksSyncTests.swift: same inputs, same result.
describe('same cases as the phone (MedMarksSyncTests.swift)', () => {
  const clock = (h, m = 0) => new Date(2026, 11, 15, h, m).toISOString();
  /** Marks made one by one through the panel's own stamp: [kind, key, value, time]. */
  const marks = (rows, day = DAY, patient = {}) => {
    for (const [kind, key, value, when] of rows) stampMedAdmin(patient, day, when, kind, key, value);
    return medAdminToWire(patient);
  };
  const local = (a, b) => medAdminToLocal(both(a, b));
  const K = 'a1|08:00';

  it('testNewerMarkWins', () => {
    const m = both(marks([['dose', K, 'notGiven', clock(9)]]), marks([['dose', K, 'given', clock(10)]]));
    assert.deepEqual(medAdminToLocal(m).notAdmin, {});
    assert.equal(m.doses[K].s, 'given');
  });
  it('testTieGoesToNotGiven', () => {
    assert.deepEqual(local(marks([['dose', K, 'notGiven', clock(9)]]), marks([['dose', K, 'given', clock(9)]])).notAdmin, { [K]: true });
  });
  it('testDifferentDosesBothKept', () => {
    assert.deepEqual(local(marks([['dose', K, 'notGiven', clock(9)]]), marks([['dose', 'a2|12:00', 'notGiven', clock(9)]])).notAdmin, { [K]: true, 'a2|12:00': true });
  });
  it('testPrnUnionAndRemovalSyncs', () => {
    const add = ['prn', 'p1', '09:30', clock(9, 31)];
    const ab = both(marks([add]), marks([['prn', 'p1', '14:00', clock(14, 1)]]));
    assert.deepEqual(medAdminToLocal(ab).prnLog, { p1: ['09:30', '14:00'] });
    assert.deepEqual(local(marks([add, ['prnRemove', 'p1', '09:30', clock(10)]]), ab).prnLog, { p1: ['14:00'] });
  });
  it('testNewerDayReplacesDosesButKeepsHidden', () => {
    const old = marks([['dose', K, 'notGiven', clock(9)], ['hidden', 'a9', true, clock(9)]], '2026-12-14');
    assert.deepEqual(local(old, marks([['prn', 'p1', '09:30', clock(9)]])), { day: DAY, notAdmin: {}, hidden: { a9: true }, prnLog: { p1: ['09:30'] } });
  });
  it('testHiddenNewerWinsTieStaysHidden', () => {
    const a = marks([['hidden', 'a1', true, clock(9)]]);
    assert.deepEqual(local(a, marks([['hidden', 'a1', false, clock(10)]])).hidden, {});
    assert.deepEqual(local(a, marks([['hidden', 'a1', false, clock(9)]])).hidden, { a1: true });
  });
  it('testMergeIsIdempotentAndCommutative', () => {
    const a = marks([['dose', K, 'notGiven', clock(9)], ['prn', 'p1', '09:30', clock(9)]]);
    const ab = both(a, marks([['dose', K, 'given', clock(11)], ['hidden', 'a2', true, clock(8)]]));
    assert.deepEqual(both(ab, a), ab);
    assert.deepEqual(both(ab, ab), ab);
  });
  it('testNewMarkIsLaterThanTheOneItReplaces', () => {
    const row = marks([['dose', 'k', 'notGiven', clock(9)], ['dose', 'k', 'given', clock(9)]]).doses.k;
    assert.ok(Date.parse(row.at) > Date.parse(clock(9)));
    assert.equal(row.s, 'given');
  });
  it('testWireRoundTrip', () => {
    const a = marks([
      ['dose', K, 'notGiven', clock(9)], ['dose', 'a1|12:00', 'given', clock(9)],
      ['prn', 'p1', '09:30', clock(9)], ['prnRemove', 'p1', '09:30', clock(10)], ['hidden', 'a2', true, clock(9)],
    ]);
    const patient = {};
    applyMedAdminToPatient(patient, JSON.parse(JSON.stringify(a)), null, NOW);
    assert.deepEqual(medAdminToWire(patient), a);
    assert.equal(a.prn.p1[0].x, true);
    assert.deepEqual([a.doses[K].s, a.doses[K].by], ['notGiven', 'desktop']);
  });
  it('testWireReadsDesktopShapeAndIgnoresJunk', () => {
    const iso = '2026-12-15T15:30:00.000Z';
    const patient = {};
    applyMedAdminToPatient(patient, {
      day: DAY, extra: 1, hidden: { a3: { v: true, at: iso } }, prn: { p1: [{ t: '09:30', at: iso }] },
      doses: { 'a1|06:00': { s: 'notGiven', at: '2026-12-15T14:40:00-06:00', by: 'desktop' }, bad: { s: 'maybe', at: 'x' } },
    }, null, NOW);
    assert.deepEqual(patient.medAdmin, { day: DAY, notAdmin: { 'a1|06:00': true }, hidden: { a3: true }, prnLog: { p1: ['09:30'] } });
    for (const junk of [{ doses: {} }, null]) assert.equal(applyMedAdminToPatient({}, junk, null, NOW).changed, false);
  });
  it('testOldLocalShapeIsKept (the desktop old shape)', () => {
    const old = { day: DAY, notAdmin: { [K]: true }, prnLog: { p1: ['09:30'] }, hidden: { a2: true } };
    const wire = medAdminToWire({ medAdmin: old });
    assert.deepEqual(medAdminToLocal(wire), old);
    assert.deepEqual(local(wire, marks([['dose', K, 'given', clock(10)]])).notAdmin, {});
  });
  it('testFreshDropsOldDayKeepsHidden (the desktop drops the old day on its first new mark)', () => {
    const patient = {};
    marks([['dose', K, 'notGiven', clock(9)], ['hidden', 'a2', true, clock(9)]], '2026-12-14', patient);
    const m = medAdminToLocal(marks([['dose', 'b|12:00', 'given', clock(12)]], DAY, patient));
    assert.deepEqual([m.day, m.notAdmin, m.hidden], [DAY, {}, { a2: true }]);
  });
  it('testPhoneAndDesktopMarksMeetInTheRoom', () => {
    const phone = marks([['dose', K, 'notGiven', clock(9)]]);
    const room = both(marks([['dose', 'a2|12:00', 'notGiven', clock(12)]]), phone);
    assert.deepEqual(medAdminToLocal(room).notAdmin, { [K]: true, 'a2|12:00': true });
    assert.deepEqual(local(phone, room).notAdmin, medAdminToLocal(room).notAdmin);
  });
});
