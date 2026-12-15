import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, emptyState } from './lww.js';
import { QUOTAS } from './quotas.js';

describe('applyOps LWW', () => {
  it('newer updatedAt wins same path', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/note',
        value: { texto: 'old' },
        updatedAt: '2026-08-01T10:00:00.000Z',
        actorId: 'a',
      },
    ]));
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/note',
        value: { texto: 'new' },
        updatedAt: '2026-08-01T11:00:00.000Z',
        actorId: 'b',
      },
    ]));
    assert.equal(s.entries.find((e) => e.id === 'p1').note.texto, 'new');
  });

  it('todo delete with fresh clock wins; same clock as upsert is stale', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'todos/t1',
        value: { id: 't1', patientId: 'p1', text: 'lab' },
        updatedAt: '2026-08-07T10:00:00.000Z',
        actorId: 'a',
      },
    ]));
    const staleDelete = applyOps(s, [
      {
        path: 'todos/t1',
        value: { id: 't1', patientId: 'p1', _deleted: true, updatedAt: '2026-08-07T10:00:00.000Z' },
        updatedAt: '2026-08-07T10:00:00.000Z',
        actorId: 'a',
      },
    ]);
    assert.equal(staleDelete.rejected.length, 1);
    assert.equal(staleDelete.rejected[0].reason, 'stale');
    assert.equal(staleDelete.state.todos.t1._deleted, undefined);

    ({ state: s } = applyOps(s, [
      {
        path: 'todos/t1',
        value: {
          id: 't1',
          patientId: 'p1',
          _deleted: true,
          updatedAt: '2026-08-07T10:00:01.000Z',
        },
        updatedAt: '2026-08-07T10:00:01.000Z',
        actorId: 'b',
      },
    ]));
    assert.equal(s.todos.t1._deleted, true);
  });

  it('lab sidecar append is uncapped', () => {
    let s = emptyState();
    for (let i = 0; i < 25; i++) {
      ({ state: s } = applyOps(s, [
        {
          path: `labSidecars/p1/${i}`,
          value: {
            setAt: `2026-08-01T10:${String(i).padStart(2, '0')}:00.000Z`,
            resLabs: [],
          },
          updatedAt: `2026-08-01T10:${String(i).padStart(2, '0')}:00.000Z`,
          actorId: 'a',
        },
      ]));
    }
    assert.equal(Object.keys(s.labSidecars.p1 || {}).length, 25);
  });

  it('applies eventualidades entry path', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/eventualidades',
        value: {
          entries: [{ id: 'ev_b', text: 'KEEP' }],
          deletedIds: { ev_a: '2026-08-03T12:00:00.000Z' },
        },
        updatedAt: '2026-08-03T12:00:00.000Z',
        actorId: 'a',
      },
    ]));
    const row = s.entries.find((e) => e.id === 'p1');
    assert.equal(row.eventualidades.entries[0].id, 'ev_b');
    assert.ok(row.eventualidades.deletedIds.ev_a);
  });

  it('applies medReceta entry path, newer clock wins', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/medReceta',
        value: { items: [{ id: 'm1', texto: 'ENOXAPARINA' }] },
        updatedAt: '2026-09-02T10:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.deepEqual(s.entries.find((e) => e.id === 'p1').medReceta.items[0].id, 'm1');
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/medReceta',
        value: null,
        updatedAt: '2026-09-02T11:00:00.000Z',
        actorId: 'b',
      },
    ]));
    assert.equal(s.entries.find((e) => e.id === 'p1').medReceta, null);
  });

  it('accepts medAdmin as a whole value and still refuses an unknown entry field', () => {
    const op = (field, value, updatedAt) => ({ path: `entries/p1/${field}`, value, updatedAt, actorId: 'demo' });
    const sealed = { enc: 1, iv: 'demo', ct: 'demo' };
    let r = applyOps(emptyState(), [op('medAdmin', { day: '2026-12-14' }, '2026-12-14T10:00:00.000Z')]);
    r = applyOps(r.state, [op('medAdmin', sealed, '2026-12-15T10:00:00.000Z'), op('medAdminOtro', {}, '2026-12-15T10:00:00.000Z')]);
    assert.deepEqual(r.state.entries.find((e) => e.id === 'p1').medAdmin, sealed);
    assert.deepEqual(r.applied.map((o) => o.path), ['entries/p1/medAdmin']);
    assert.deepEqual(r.rejected.map((x) => x.reason), ['unsupported_path']);
  });

  it('applies monitoreo entry path independent of fields', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/fields',
        value: { nombre: 'PAC', cuarto: '412' },
        updatedAt: '2026-08-03T10:30:00.000Z',
        actorId: 'a',
      },
      {
        path: 'entries/p1/monitoreo',
        value: { estadoClinico: { four: '15' }, estadoClinicoUpdatedAt: '2026-08-03T11:00:00.000Z' },
        updatedAt: '2026-08-03T11:00:00.000Z',
        actorId: 'a',
      },
    ]));
    const staleFields = applyOps(s, [
      {
        path: 'entries/p1/fields',
        value: { nombre: 'PAC', cuarto: '100' },
        updatedAt: '2026-08-03T10:00:00.000Z',
        actorId: 'b',
      },
    ]);
    assert.equal(staleFields.rejected.length, 1);
    s = staleFields.state;
    const row = s.entries.find((e) => e.id === 'p1');
    assert.equal(row.fields.cuarto, '412');
    assert.equal(row.monitoreo.estadoClinico.four, '15');
  });

  it('rejects 51st distinct patient entry via rejected flag', () => {
    let s = emptyState();
    for (let i = 0; i < QUOTAS.maxLivePatients; i++) {
      ({ state: s } = applyOps(s, [
        {
          path: `entries/p${i}`,
          value: { id: `p${i}`, nombre: `Paciente ${i}` },
          updatedAt: '2026-08-01T10:00:00.000Z',
          actorId: 'a',
        },
      ]));
    }
    assert.equal(s.entries.length, QUOTAS.maxLivePatients);

    const result = applyOps(s, [
      {
        path: 'entries/p-overflow',
        value: { id: 'p-overflow', nombre: 'Overflow' },
        updatedAt: '2026-08-01T11:00:00.000Z',
        actorId: 'a',
      },
    ]);
    assert.equal(result.applied.length, 0);
    assert.equal(result.rejected.length, 1);
    assert.equal(result.rejected[0].reason, 'quota_exceeded');
    assert.equal(result.state.entries.length, QUOTAS.maxLivePatients);
  });

  it('tombstone wipes entry and blocks stale sidecar/todo sync', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/fields',
        value: { nombre: 'BORRAR', registro: '9000013-4' },
        updatedAt: '2026-08-05T10:00:00.000Z',
        actorId: 'a',
      },
      {
        path: 'labSidecars/p1/set1',
        value: { setAt: '2026-08-05T09:00:00.000Z', resLabs: [] },
        updatedAt: '2026-08-05T09:00:00.000Z',
        actorId: 'a',
      },
      {
        path: 'todos/t1',
        value: { id: 't1', patientId: 'p1', text: 'pendiente' },
        updatedAt: '2026-08-05T10:00:00.000Z',
        actorId: 'a',
      },
      {
        path: 'agenda/a1',
        value: { id: 'a1', patientId: 'p1', title: 'US' },
        updatedAt: '2026-08-05T10:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.entries.length, 1);
    assert.ok(s.labSidecars.p1);
    assert.ok(s.todos.t1);
    assert.equal(s.agenda.length, 1);

    ({ state: s } = applyOps(s, [
      {
        path: 'tombstones/p1',
        value: { registro: '9000013-4', deletedAt: '2026-08-05T12:00:00.000Z' },
        updatedAt: '2026-08-05T12:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.entries.length, 0);
    assert.equal(s.labSidecars.p1, undefined);
    assert.equal(s.todos.t1, undefined);
    assert.equal(s.agenda.length, 0);
    assert.equal(s.tombstones.p1.registroFp, '9000013-4');
    assert.equal(s.tombstones.p1.actorId, 'a');

    ({ state: s } = applyOps(s, [
      {
        path: 'labSidecars/p1/set2',
        value: { setAt: '2026-08-05T11:00:00.000Z' },
        updatedAt: '2026-08-05T11:00:00.000Z',
        actorId: 'a',
      },
      {
        path: 'todos/t2',
        value: { id: 't2', patientId: 'p1', text: 'no' },
        updatedAt: '2026-08-05T11:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.entries.length, 0);
    assert.equal(s.labSidecars.p1, undefined);
    assert.equal(s.todos.t2, undefined);
  });

  it('only an explicit re-admit revives a deleted patient; a newer old copy does not', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/fields',
        value: { nombre: 'BORRAR', registro: '9000013-4' },
        updatedAt: '2026-08-05T10:00:00.000Z',
        actorId: 'a',
      },
      {
        path: 'tombstones/p1',
        value: { registro: '9000013-4', deletedAt: '2026-08-05T12:00:00.000Z' },
        updatedAt: '2026-08-05T12:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.entries.length, 0);
    assert.ok(s.tombstones.p1);

    // A device that missed the delete re-sends its copy, stamped "now".
    const stale = {
      path: 'entries/p1/fields',
      value: { nombre: 'BORRAR', registro: '9000013-4' },
      updatedAt: '2026-08-05T12:30:00.000Z',
      actorId: 'b',
    };
    const out = applyOps(s, [stale]);
    assert.equal(out.state.entries.length, 0);
    assert.ok(out.state.tombstones.p1);
    assert.equal(out.rejected[0].reason, 'tombstoned');

    ({ state: s } = applyOps(out.state, [
      {
        path: 'entries/p1/fields',
        value: { nombre: 'REINGRESO', registro: '9000013-4' },
        updatedAt: '2026-08-05T13:00:00.000Z',
        actorId: 'a',
        readmit: true,
      },
    ]));
    assert.equal(s.entries.length, 1);
    assert.equal(s.entries[0].fields.nombre, 'REINGRESO');
    assert.equal(s.tombstones.p1, undefined);
  });

  it('late content op from an offline device does not reborn a tombstoned patient', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/fields',
        value: { nombre: 'BORRAR', registro: '9000013-4' },
        updatedAt: '2026-08-05T10:00:00.000Z',
        actorId: 'a',
      },
      {
        path: 'tombstones/p1',
        value: { registro: '9000013-4', deletedAt: '2026-08-05T12:00:00.000Z' },
        updatedAt: '2026-08-05T12:00:00.000Z',
        actorId: 'a',
      },
    ]));

    let applied;
    let rejected;
    ({ state: s, applied, rejected } = applyOps(s, [
      { path: 'entries/p1/note', value: { text: 'offline' }, updatedAt: '2026-08-05T12:05:00.000Z', actorId: 'b' },
      { path: 'entries/p1/monitoreo', value: { historial: [] }, updatedAt: '2026-08-05T12:05:00.000Z', actorId: 'b' },
      { path: 'labSidecars/p1/set-1', value: { enc: 1 }, updatedAt: '2026-08-05T12:05:00.000Z', actorId: 'b' },
    ]));
    assert.equal(s.entries.length, 0);
    assert.ok(s.tombstones.p1);
    // Not "applied": the Worker broadcasts applied ops, and a peer would recreate p1 from them.
    assert.deepEqual(applied, []);
    assert.deepEqual(rejected.map((r) => r.reason), ['tombstoned', 'tombstoned', 'tombstoned']);
    assert.equal(s.entityVersions['entries/p1/note'], undefined);
  });

  it('all-stale ops keep the same state object (no snapshot clone)', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'labSidecars/p1/s1',
        value: { id: 's1' },
        updatedAt: '2026-08-14T10:00:00.000Z',
        actorId: 'a',
      },
    ]));
    const stale = applyOps(s, [
      {
        path: 'labSidecars/p1/s1',
        value: { id: 's1', resLabs: ['ignored'] },
        updatedAt: '2026-08-14T09:00:00.000Z',
        actorId: 'b',
      },
    ]);
    assert.equal(stale.applied.length, 0);
    assert.equal(stale.rejected.length, 1);
    assert.equal(stale.rejected[0].reason, 'stale');
    assert.equal(stale.state, s);
  });

  it('clinicalOps join snapshot without assignments keeps peer patient_team_assignment', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'clinicalOps',
        value: {
          teams: [{ team_id: 't1', name: 'A', sala: 'Sala 1' }],
          team_membership: [{ team_id: 't1', user_id: 'u-a' }],
          patient_team_assignment: [
            {
              patient_id: 'p1',
              team_id: 't1',
              effective_at: '2026-08-13T10:00:00.000Z',
            },
          ],
        },
        updatedAt: '2026-08-13T10:00:00.000Z',
        actorId: 'u-a',
      },
    ]));
    ({ state: s } = applyOps(s, [
      {
        path: 'clinicalOps',
        value: {
          teams: [{ team_id: 't1', name: 'A', sala: 'Sala 1' }],
          team_membership: [{ team_id: 't1', user_id: 'u-b' }],
          patient_team_assignment: [],
        },
        updatedAt: '2026-08-13T18:00:00.000Z',
        actorId: 'u-b',
      },
    ]));
    const assignments = s.clinicalOps?.patient_team_assignment || [];
    assert.equal(assignments.length, 1);
    assert.equal(assignments[0].patient_id, 'p1');
    assert.equal(assignments[0].team_id, 't1');
    const members = s.clinicalOps?.team_membership || [];
    assert.equal(members.length, 2);
    assert.ok(members.some((row) => row.user_id === 'u-a'));
    assert.ok(members.some((row) => row.user_id === 'u-b'));
  });

  it('encrypted clinicalOps envelope stored as-is without merge', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'clinicalOps',
        value: { teams: [{ team_id: 't1' }], patient_team_assignment: [{ patient_id: 'p1', team_id: 't1' }] },
        updatedAt: '2026-08-13T10:00:00.000Z',
        actorId: 'u-a',
      },
    ]));
    const envelope = { enc: 1, alg: 'A256GCM', iv: 'aaaaaa', ct: 'ciphertext' };
    ({ state: s } = applyOps(s, [
      {
        path: 'clinicalOps',
        value: envelope,
        updatedAt: '2026-08-14T10:00:00.000Z',
        actorId: 'u-b',
      },
    ]));
    assert.deepEqual(s.clinicalOps, envelope);
  });

  it('encrypted clinicalOps LWW: newer timestamp wins', () => {
    let s = emptyState();
    const old = { enc: 1, alg: 'A256GCM', iv: 'old', ct: 'old-ct' };
    const fresh = { enc: 1, alg: 'A256GCM', iv: 'new', ct: 'new-ct' };
    ({ state: s } = applyOps(s, [
      { path: 'clinicalOps', value: old, updatedAt: '2026-08-14T08:00:00.000Z', actorId: 'u-a' },
    ]));
    ({ state: s } = applyOps(s, [
      { path: 'clinicalOps', value: fresh, updatedAt: '2026-08-14T09:00:00.000Z', actorId: 'u-b' },
    ]));
    assert.deepEqual(s.clinicalOps, fresh);
    // stale push must not overwrite
    ({ state: s } = applyOps(s, [
      { path: 'clinicalOps', value: old, updatedAt: '2026-08-14T08:00:00.000Z', actorId: 'u-a' },
    ]));
    assert.deepEqual(s.clinicalOps, fresh);
  });

  it('new patient id with same registro clears tombstone on re-admit', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'tombstones/p-old',
        value: { registro: '8888-1', deletedAt: '2026-08-05T12:00:00.000Z' },
        updatedAt: '2026-08-05T12:00:00.000Z',
        actorId: 'admin',
      },
    ]));
    assert.ok(s.tombstones['p-old']);

    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p-new/fields',
        value: { nombre: 'NUEVO', registro: '8888-1' },
        updatedAt: '2026-08-05T13:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.entries.length, 1);
    assert.equal(s.entries[0].id, 'p-new');
    assert.equal(s.tombstones['p-old'], undefined);
  });

  it('re-admit matches by registroFp (fingerprint) instead of the real chart number — E2EE room', () => {
    let s = emptyState();
    // Simulates what the client actually sends once a room has a DEK: registro
    // itself is an {enc:1,...} envelope (opaque to the Worker), registroFp is the
    // one-way fingerprint public/js/features/cloud-sync/crypto.mjs computed.
    ({ state: s } = applyOps(s, [
      {
        path: 'tombstones/p-old',
        value: { registroFp: 'fp-9a8b7c', deletedAt: '2026-09-18T12:00:00.000Z' },
        updatedAt: '2026-09-18T12:00:00.000Z',
        actorId: 'admin',
      },
    ]));
    assert.ok(s.tombstones['p-old']);
    assert.equal(s.tombstones['p-old'].registroFp, 'fp-9a8b7c');

    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p-new/fields',
        value: {
          nombre: 'NUEVO',
          cama: '4',
          registro: { enc: 1, iv: 'iv', ct: 'ct' }, // Worker never reads this
          registroFp: 'fp-9a8b7c',
        },
        updatedAt: '2026-09-18T13:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.entries.length, 1);
    assert.equal(s.entries[0].id, 'p-new');
    assert.equal(s.tombstones['p-old'], undefined); // cleared via fingerprint match, not plaintext
  });

  it('a different registroFp does not clear an unrelated tombstone', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'tombstones/p-old',
        value: { registroFp: 'fp-aaaa', deletedAt: '2026-09-18T12:00:00.000Z' },
        updatedAt: '2026-09-18T12:00:00.000Z',
        actorId: 'admin',
      },
    ]));
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p-new/fields',
        value: { nombre: 'NUEVO', registroFp: 'fp-bbbb' },
        updatedAt: '2026-09-18T13:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.ok(s.tombstones['p-old']); // untouched — different chart number
  });

  it('legacy tombstone row (pre-ship, plaintext under the old `registro` key) still matches on re-admit', () => {
    let s = emptyState();
    // Written before this shipped — applyTombstone no longer produces this shape,
    // but a room's already-stored state may still have it (see applyTombstone's
    // comment on the accepted edge case). registroMatchKeyFromValue's fallback
    // read must still recognize it.
    s.tombstones['p-old'] = { registro: '7777-2', deletedAt: '2026-09-01T00:00:00.000Z' };

    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p-new/fields',
        value: { nombre: 'NUEVO', registro: '7777-2' }, // non-E2EE room: no dek, no fingerprint
        updatedAt: '2026-09-18T13:00:00.000Z',
        actorId: 'a',
      },
    ]));
    assert.equal(s.tombstones['p-old'], undefined);
  });

  it('fields op merges an encrypted registro/diagnosis envelope alongside plaintext cama/servicio unchanged — regression', () => {
    let s = emptyState();
    const value = {
      nombre: 'Generico Casobl',
      cama: '12',
      servicio: 'UCI',
      registro: { enc: 1, iv: 'iv1', ct: 'ct1' },
      diagnosticosList: { enc: 1, iv: 'iv2', ct: 'ct2' },
      diagnosticosText: { enc: 1, iv: 'iv3', ct: 'ct3' },
      registroFp: 'fp-xyz',
    };
    ({ state: s } = applyOps(s, [
      { path: 'entries/p1/fields', value, updatedAt: '2026-09-18T10:00:00.000Z', actorId: 'a' },
    ]));
    assert.deepEqual(s.entries[0].fields, value); // whole-object LWW replace, untouched by the Worker
  });

  it('monitoreo merges historial by id instead of the newer push wiping the older one', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/monitoreo',
        value: {
          historial: [
            { id: 'm1', recordedAt: '2026-08-01T08:00:00.000Z', tas: 120 },
            { id: 'm2', recordedAt: '2026-08-01T09:00:00.000Z', tas: 122 },
          ],
        },
        updatedAt: '2026-08-01T09:00:00.000Z',
        actorId: 'desktop',
      },
    ]));
    // iPad pushes later with a newer clock but a shorter local history (only today's reading).
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/monitoreo',
        value: {
          historial: [{ id: 'm3', recordedAt: '2026-08-01T10:00:00.000Z', tas: 118 }],
        },
        updatedAt: '2026-08-01T10:00:00.000Z',
        actorId: 'ipad',
      },
    ]));
    const ids = s.entries
      .find((e) => e.id === 'p1')
      .monitoreo.historial.map((row) => row.id)
      .sort();
    assert.deepEqual(ids, ['m1', 'm2', 'm3']);
  });

  it('monitoreo keeps the newest row per id when both sides edited the same reading', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/monitoreo',
        value: { historial: [{ id: 'm1', recordedAt: '2026-08-01T08:00:00.000Z', tas: 120 }] },
        updatedAt: '2026-08-01T08:00:00.000Z',
        actorId: 'desktop',
      },
    ]));
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/monitoreo',
        value: { historial: [{ id: 'm1', recordedAt: '2026-08-01T08:05:00.000Z', tas: 130 }] },
        updatedAt: '2026-08-01T08:05:00.000Z',
        actorId: 'ipad',
      },
    ]));
    const hist = s.entries.find((e) => e.id === 'p1').monitoreo.historial;
    assert.equal(hist.length, 1);
    assert.equal(hist[0].tas, 130);
  });

  it('monitoreo resend with same id and recordedAt keeps the newer savedAt', () => {
    const row = (savedAt, fc) => ({ id: 'ios-1', recordedAt: '2026-08-02T06:00:00.000Z', savedAt, fc });
    const pushes = [row('2026-08-01T10:00:00.000Z', 80), row('2026-08-01T15:00:00.000Z', 92)];
    for (const order of [pushes, [...pushes].reverse()]) {
      let s = emptyState();
      order.forEach((r, i) => {
        ({ state: s } = applyOps(s, [
          { path: 'entries/p1/monitoreo', value: { historial: [r] }, updatedAt: `2026-08-01T16:0${i}:00.000Z`, actorId: `d${i}` },
        ]));
      });
      const hist = s.entries.find((e) => e.id === 'p1').monitoreo.historial;
      assert.equal(hist.length, 1);
      assert.equal(hist[0].fc, 92);
    }
  });

  it('a brand-new patient monitoreo push still lands with no prior entry to merge against', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p-new/monitoreo',
        value: { historial: [{ id: 'm1', recordedAt: '2026-08-01T08:00:00.000Z', tas: 120 }] },
        updatedAt: '2026-08-01T08:00:00.000Z',
        actorId: 'ipad',
      },
    ]));
    assert.equal(s.entries.find((e) => e.id === 'p-new').monitoreo.historial.length, 1);
  });

  it('encrypted monitoreo bypasses historial merge — Worker cannot read ciphertext, newest wins whole', () => {
    let s = emptyState();
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/monitoreo',
        value: { historial: [{ id: 'm1', recordedAt: '2026-08-01T08:00:00.000Z', tas: 120 }] },
        updatedAt: '2026-08-01T08:00:00.000Z',
        actorId: 'desktop',
      },
    ]));
    ({ state: s } = applyOps(s, [
      {
        path: 'entries/p1/monitoreo',
        value: { enc: 1, iv: 'AAAA', ct: 'BBBB' },
        updatedAt: '2026-08-01T09:00:00.000Z',
        actorId: 'ipad',
      },
    ]));
    const row = s.entries.find((e) => e.id === 'p1');
    assert.deepEqual(row.monitoreo, { enc: 1, iv: 'AAAA', ct: 'BBBB' });
  });

  describe('stale monitoreo op', () => {
    const NEW = '2026-08-01T10:00:00.000Z';
    const OLD = '2026-08-01T08:00:00.000Z';
    const row1 = { id: 'm1', recordedAt: '2026-08-01T08:00:00.000Z', tas: 120 };
    const row2 = { id: 'm2', recordedAt: '2026-08-01T09:00:00.000Z', tas: 122 };
    const seed = () =>
      applyOps(emptyState(), [
        { path: 'entries/p1/monitoreo', value: { historial: [row1] }, updatedAt: NEW, actorId: 'desktop' },
      ]).state;

    it('older clock with an extra historial row merges it in and keeps the newer version', () => {
      const op = {
        path: 'entries/p1/monitoreo',
        value: { historial: [row1, row2] },
        updatedAt: OLD,
        actorId: 'ipad',
      };
      const r = applyOps(seed(), [op]);
      assert.equal(r.applied.length, 1);
      assert.equal(r.rejected.length, 0);
      const ids = r.state.entries.find((e) => e.id === 'p1').monitoreo.historial.map((x) => x.id);
      assert.deepEqual(ids, ['m1', 'm2']);
      assert.deepEqual(r.state.entityVersions['entries/p1/monitoreo'], { updatedAt: NEW, actorId: 'desktop' });
    });

    it('older clock with nothing new is not applied (no revision bump)', () => {
      const op = {
        path: 'entries/p1/monitoreo',
        value: { historial: [row1] },
        updatedAt: OLD,
        actorId: 'ipad',
      };
      const r = applyOps(seed(), [op]);
      assert.equal(r.applied.length, 0);
      assert.deepEqual(r.rejected, [{ op, reason: 'stale' }]);
    });

    it('other paths still reject stale ops', () => {
      let s = applyOps(emptyState(), [
        { path: 'entries/p1/note', value: 'new', updatedAt: NEW, actorId: 'desktop' },
      ]).state;
      const r = applyOps(s, [{ path: 'entries/p1/note', value: 'old', updatedAt: OLD, actorId: 'ipad' }]);
      assert.equal(r.applied.length, 0);
      assert.equal(r.rejected[0].reason, 'stale');
      assert.equal(r.state.entries.find((e) => e.id === 'p1').note, 'new');
    });
  });

  describe('cardioSummary (R+ HF desktop-written summary)', () => {
    const T1 = '2026-10-07T08:00:00.000Z';
    const T2 = '2026-10-07T09:00:00.000Z';
    const path = 'entries/p1/cardioSummary';
    const stored = (s) => s.entries.find((e) => e.id === 'p1').cardioSummary;

    it('newer op replaces the whole value; older op is rejected stale', () => {
      let s = applyOps(emptyState(), [
        { path, value: { fenotipo: 'FEVIr', updatedAt: T1 }, updatedAt: T1, actorId: 'desktop' },
      ]).state;
      s = applyOps(s, [{ path, value: { etiologia: 'isquemica', updatedAt: T2 }, updatedAt: T2, actorId: 'desktop' }]).state;
      assert.deepEqual(stored(s), { etiologia: 'isquemica', updatedAt: T2 });
      const r = applyOps(s, [{ path, value: { fenotipo: 'old', updatedAt: T1 }, updatedAt: T1, actorId: 'desktop' }]);
      assert.equal(r.rejected[0].reason, 'stale');
      assert.equal(stored(r.state).updatedAt, T2);
    });
  });

  describe('cardioDaily (R+ HF daily bedside rows)', () => {
    const T1 = '2026-10-07T08:00:00.000Z';
    const T2 = '2026-10-07T09:00:00.000Z';
    const path = 'entries/p1/cardioDaily';
    const pocus = (date, updatedAt, vexus) => ({ date, updatedAt, vexus });
    const stored = (s) => s.entries.find((e) => e.id === 'p1').cardioDaily;

    it('two devices push different dates and both survive', () => {
      let s = applyOps(emptyState(), [
        { path, value: { pocusByDay: [pocus('2026-10-05', T1, 1)], rondasByDay: [] }, updatedAt: T1, actorId: 'desktop' },
      ]).state;
      s = applyOps(s, [
        { path, value: { pocusByDay: [pocus('2026-10-06', T2, 2)], rondasByDay: [{ date: '2026-10-06', updatedAt: T2, plan: 'x' }] }, updatedAt: T2, actorId: 'iphone' },
      ]).state;
      assert.deepEqual(stored(s).pocusByDay.map((r) => r.date), ['2026-10-05', '2026-10-06']);
      assert.deepEqual(stored(s).rondasByDay.map((r) => r.date), ['2026-10-06']);
    });

    it('same date: newer row updatedAt wins as a whole row; no updatedAt loses', () => {
      let s = applyOps(emptyState(), [
        { path, value: { pocusByDay: [pocus('2026-10-06', T2, 2), { date: '2026-10-07', vexus: 9 }] }, updatedAt: T2, actorId: 'desktop' },
      ]).state;
      s = applyOps(s, [
        {
          path,
          value: { pocusByDay: [pocus('2026-10-06', T1, 1), pocus('2026-10-07', T1, 3)] },
          updatedAt: '2026-10-07T10:00:00.000Z',
          actorId: 'iphone',
        },
      ]).state;
      assert.deepEqual(stored(s).pocusByDay, [pocus('2026-10-06', T2, 2), pocus('2026-10-07', T1, 3)]);
    });

    it('stale op still adds a missing date and keeps the newer version', () => {
      const s = applyOps(emptyState(), [
        { path, value: { pocusByDay: [pocus('2026-10-06', T2, 2)] }, updatedAt: T2, actorId: 'desktop' },
      ]).state;
      const r = applyOps(s, [
        { path, value: { pocusByDay: [pocus('2026-10-05', T1, 1)] }, updatedAt: T1, actorId: 'iphone' },
      ]);
      assert.equal(r.applied.length, 1);
      assert.deepEqual(stored(r.state).pocusByDay.map((x) => x.date), ['2026-10-05', '2026-10-06']);
      assert.deepEqual(r.state.entityVersions[path], { updatedAt: T2, actorId: 'desktop' });
      const again = applyOps(r.state, [
        { path, value: { pocusByDay: [pocus('2026-10-05', T1, 1)] }, updatedAt: T1, actorId: 'iphone' },
      ]);
      assert.equal(again.rejected[0].reason, 'stale');
    });

    it('encrypted envelope replaces the whole value with no merge attempt', () => {
      let s = applyOps(emptyState(), [
        { path, value: { pocusByDay: [pocus('2026-10-05', T1, 1)] }, updatedAt: T1, actorId: 'desktop' },
      ]).state;
      const env = { enc: 1, iv: 'AAAA', ct: 'BBBB' };
      s = applyOps(s, [{ path, value: env, updatedAt: T2, actorId: 'iphone' }]).state;
      assert.deepEqual(stored(s), env);
      const r = applyOps(s, [{ path, value: { enc: 1, iv: 'CCCC', ct: 'DDDD' }, updatedAt: T1, actorId: 'desktop' }]);
      assert.equal(r.rejected[0].reason, 'stale');
      assert.deepEqual(stored(r.state), env);
    });
  });

  describe('neumoStudies (R+ Neumo saved studies)', () => {
    const T1 = '2026-10-07T08:00:00.000Z';
    const T2 = '2026-10-07T09:00:00.000Z';
    const T3 = '2026-10-07T10:00:00.000Z';
    const path = 'entries/p1/neumoStudies';
    const study = (id, date, updatedAt, extra = {}) => ({ id, date, inputs: { fev1: 2 }, result: { pattern: 'normal' }, engine: 'abc', updatedAt, ...extra });
    const stored = (s) => s.entries.find((e) => e.id === 'p1').neumoStudies;

    it('two devices add different studies and both survive', () => {
      let s = applyOps(emptyState(), [
        { path, value: { spirometry: [study('a', '2026-10-05', T1)], pleural: [] }, updatedAt: T1, actorId: 'desktop' },
      ]).state;
      s = applyOps(s, [
        { path, value: { spirometry: [study('b', '2026-10-04', T2)], pleural: [study('c', '2026-10-06', T2)] }, updatedAt: T2, actorId: 'iphone' },
      ]).state;
      assert.deepEqual(stored(s).spirometry.map((x) => x.id), ['b', 'a']);
      assert.deepEqual(stored(s).pleural.map((x) => x.id), ['c']);
    });

    it('same id: newer updatedAt wins as a whole study; no updatedAt loses', () => {
      let s = applyOps(emptyState(), [
        { path, value: { spirometry: [study('a', '2026-10-05', T2, { result: { pattern: 'obstructive' } }), study('n', '2026-10-06', undefined)] }, updatedAt: T2, actorId: 'desktop' },
      ]).state;
      s = applyOps(s, [
        { path, value: { spirometry: [study('a', '2026-10-05', T1), study('n', '2026-10-06', T1)] }, updatedAt: T3, actorId: 'iphone' },
      ]).state;
      assert.deepEqual(stored(s).spirometry, [study('a', '2026-10-05', T2, { result: { pattern: 'obstructive' } }), study('n', '2026-10-06', T1)]);
    });

    it('tombstone wins over an older edit', () => {
      let s = applyOps(emptyState(), [
        { path, value: { pleural: [study('p', '2026-10-05', T3, { deleted: true })] }, updatedAt: T3, actorId: 'desktop' },
      ]).state;
      s = applyOps(s, [
        { path, value: { pleural: [study('p', '2026-10-05', T2, { result: { light: 'exudado' } })] }, updatedAt: T2, actorId: 'iphone' },
      ]).state;
      assert.equal(stored(s).pleural.length, 1);
      assert.equal(stored(s).pleural[0].deleted, true);
    });

    it('stale op still adds a missing study and keeps the newer version', () => {
      const s = applyOps(emptyState(), [
        { path, value: { spirometry: [study('a', '2026-10-06', T2)] }, updatedAt: T2, actorId: 'desktop' },
      ]).state;
      const r = applyOps(s, [{ path, value: { spirometry: [study('old', '2026-10-01', T1)] }, updatedAt: T1, actorId: 'iphone' }]);
      assert.equal(r.applied.length, 1);
      assert.deepEqual(stored(r.state).spirometry.map((x) => x.id), ['old', 'a']);
      assert.deepEqual(r.state.entityVersions[path], { updatedAt: T2, actorId: 'desktop' });
      const again = applyOps(r.state, [{ path, value: { spirometry: [study('old', '2026-10-01', T1)] }, updatedAt: T1, actorId: 'iphone' }]);
      assert.equal(again.rejected[0].reason, 'stale');
    });

    it('encrypted envelope replaces the whole value with no merge attempt', () => {
      let s = applyOps(emptyState(), [
        { path, value: { spirometry: [study('a', '2026-10-05', T1)] }, updatedAt: T1, actorId: 'desktop' },
      ]).state;
      const env = { enc: 1, iv: 'AAAA', ct: 'BBBB' };
      s = applyOps(s, [{ path, value: env, updatedAt: T2, actorId: 'iphone' }]).state;
      assert.deepEqual(stored(s), env);
      const r = applyOps(s, [{ path, value: { enc: 1, iv: 'CCCC', ct: 'DDDD' }, updatedAt: T1, actorId: 'desktop' }]);
      assert.equal(r.rejected[0].reason, 'stale');
      assert.deepEqual(stored(r.state), env);
    });
  });
});
