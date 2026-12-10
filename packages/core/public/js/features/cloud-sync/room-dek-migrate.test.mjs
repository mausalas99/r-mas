import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpTimestamp,
  foldOpsToLatestByPath,
  sweepRoomForPlaintextContent,
  backfillRoomEncryption,
  ensureOwnerRoomKey,
  resetOwnerRoomKeyAttempts,
} from './room-dek-migrate.mjs';
import { clearRoomDekCache, getCachedRoomDek, notePulledPlaintext, isRoomPlaintextSeen } from './room-dek.mjs';
import { __resetEchoGuardForTests } from './cloud-sync-echo-guard.mjs';
// Real (unmodified) Worker merge logic — proves the bumped-clock echo the sweep
// builds is actually accepted server-side, not just "different from the input".
import { emptyState, applyOps } from '../../../../cloud/sync-worker/src/lww.js';

// Several tests below reuse the same (path, bumped-updatedAt) pair across
// cases — without this the echo guard (a module-level singleton) would
// remember a push from an earlier test and silently drop it here too.
beforeEach(() => {
  __resetEchoGuardForTests();
});

describe('bumpTimestamp', () => {
  it('adds exactly 1ms to a valid ISO timestamp, same format', () => {
    assert.equal(bumpTimestamp('2026-08-17T10:00:00.000Z'), '2026-08-17T10:00:00.001Z');
  });

  it('rolls over seconds/minutes correctly', () => {
    assert.equal(bumpTimestamp('2026-08-17T10:00:00.999Z'), '2026-08-17T10:00:01.000Z');
  });

  it('returns the input unchanged for an unparseable clock', () => {
    assert.equal(bumpTimestamp('not-a-date'), 'not-a-date');
    assert.equal(bumpTimestamp(''), '');
  });
});

describe('foldOpsToLatestByPath', () => {
  it('keeps only the last op per path, in array order', () => {
    const ops = [
      { path: 'entries/p1/note', value: 'v1', updatedAt: 'a', actorId: 'x' },
      { path: 'entries/p1/note', value: 'v2', updatedAt: 'b', actorId: 'y' },
      { path: 'todos/t1', value: { id: 't1' }, updatedAt: 'c', actorId: 'x' },
    ];
    const folded = foldOpsToLatestByPath(ops);
    assert.deepEqual(folded, {
      'entries/p1/note': { value: 'v2', updatedAt: 'b', actorId: 'y' },
      'todos/t1': { value: { id: 't1' }, updatedAt: 'c', actorId: 'x' },
    });
  });

  it('ignores malformed entries instead of throwing', () => {
    assert.deepEqual(foldOpsToLatestByPath([null, {}, { path: '' }]), {});
    assert.deepEqual(foldOpsToLatestByPath(undefined), {});
  });
});

/**
 * Fake api mimicking pull/push shape used by room-dek-migrate.mjs.
 * `pullSequence`, when given, returns one entry per call (last entry repeats
 * once exhausted) — lets a test simulate the sweep's re-verification pull
 * seeing a different (or unchanged) state than the initial one.
 */
function makeFakeApi({ pullResponse, pullSequence, pushImpl } = {}) {
  const pushedBatches = [];
  const pullOpts = [];
  const pulls = pullSequence ? [...pullSequence] : null;
  return {
    pushedBatches,
    pullOpts,
    async pull(roomId, since, opts) {
      pullOpts.push(opts);
      if (!pulls) return pullResponse;
      return pulls.length > 1 ? pulls.shift() : pulls[0];
    },
    async push(roomId, body) {
      pushedBatches.push(body);
      if (pushImpl) return pushImpl(roomId, body);
      return { revision: (pullResponse?.revision || 0) + pushedBatches.length };
    },
  };
}

describe('sweepRoomForPlaintextContent — full-state pull (large room)', () => {
  it('re-pushes plaintext content fields with a bumped clock; skips already-encrypted and non-content paths', async () => {
    const state = {
      revision: 500,
      entries: [
        { id: 'p1', note: 'plano', fields: { nombre: 'Juan' } },
        { id: 'p2', note: { enc: 1, iv: 'x', ct: 'y' } },
      ],
      entityVersions: {
        'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
        'entries/p2/note': { updatedAt: '2026-08-02T00:00:00.000Z', actorId: 'device-b' },
        'entries/p1/fields': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
      },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });

    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.swept, 1);
    assert.equal(api.pushedBatches.length, 1);
    const pushedOp = api.pushedBatches[0].ops[0];
    assert.equal(pushedOp.path, 'entries/p1/note');
    assert.equal(pushedOp.value, 'plano');
    assert.equal(pushedOp.updatedAt, '2026-08-01T00:00:00.001Z');
    assert.equal(pushedOp.actorId, 'device-owner');
  });

  it('does nothing when every content field is already encrypted', async () => {
    const state = {
      revision: 500,
      entries: [{ id: 'p1', note: { enc: 1, iv: 'x', ct: 'y' } }],
      entityVersions: { 'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' } },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });
    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.swept, 0);
    assert.equal(api.pushedBatches.length, 0);
  });

  it('the bumped-clock op is actually accepted by the real Worker LWW merge (not rejected as stale)', async () => {
    // Simulate the server already holding this exact plaintext version.
    let serverState = emptyState();
    ({ state: serverState } = applyOps(serverState, [
      { path: 'entries/p1/note', value: 'plano', updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
    ]));

    const state = {
      revision: 500,
      entries: [{ id: 'p1', note: 'plano' }],
      entityVersions: serverState.entityVersions,
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });
    await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    const migrationOp = api.pushedBatches[0].ops[0];

    // Feed the exact op the sweep built back into the real server merge.
    const { applied, rejected } = applyOps(serverState, [migrationOp]);
    assert.equal(rejected.length, 0);
    assert.equal(applied.length, 1);

    // Sanity check: echoing the *original* (unbumped) clock would have been rejected.
    const { rejected: rejectedEcho } = applyOps(serverState, [
      { path: 'entries/p1/note', value: 'plano', updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
    ]);
    assert.equal(rejectedEcho.length, 1);
  });

  it('a genuinely newer concurrent edit still wins over the migration echo', async () => {
    let serverState = emptyState();
    ({ state: serverState } = applyOps(serverState, [
      { path: 'entries/p1/note', value: 'plano viejo', updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
    ]));

    const state = {
      revision: 500,
      entries: [{ id: 'p1', note: 'plano viejo' }],
      entityVersions: serverState.entityVersions,
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });
    await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    const migrationOp = api.pushedBatches[0].ops[0];

    // A teammate's real edit lands with "now" — far later than the migration's
    // old-clock+1ms — either before or after the migration op arrives server-side.
    const realEdit = {
      path: 'entries/p1/note',
      value: 'nota actualizada por otro médico',
      updatedAt: '2026-08-17T12:00:00.000Z',
      actorId: 'device-b',
    };

    // Migration first, then the real edit: real edit still wins.
    let s1 = serverState;
    ({ state: s1 } = applyOps(s1, [migrationOp]));
    ({ state: s1 } = applyOps(s1, [realEdit]));
    assert.equal(s1.entries.find((e) => e.id === 'p1').note, realEdit.value);

    // Real edit first, then migration arrives late: migration is rejected as stale.
    let s2 = serverState;
    ({ state: s2 } = applyOps(s2, [realEdit]));
    const { rejected } = applyOps(s2, [migrationOp]);
    assert.equal(rejected.length, 1);
  });
});

describe('sweepRoomForPlaintextContent — registro/diagnosis backfill', () => {
  it('re-pushes a plaintext root registro and a fields blob with a locked key, skips a fields blob with none', async () => {
    const state = {
      revision: 500,
      entries: [
        {
          id: 'p1',
          registro: '2026-001234', // root-stub admit merge — plaintext, old room
          fields: { cama: '12', registro: '2026-001234', diagnosticosList: ['NEUMONIA'] },
        },
        { id: 'p2', fields: { cama: '4', nombre: 'Ana' } }, // no locked key — nothing to sweep
      ],
      entityVersions: {
        'entries/p1': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
        'entries/p1/fields': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
        'entries/p2/fields': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'device-a' },
      },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });

    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.swept, 2); // entries/p1 root + entries/p1/fields, p2 skipped
    const pushedOps = api.pushedBatches.flatMap((b) => b.ops);
    const rootOp = pushedOps.find((op) => op.path === 'entries/p1');
    const fieldsOp = pushedOps.find((op) => op.path === 'entries/p1/fields');
    assert.deepEqual(rootOp.value, { registro: '2026-001234' });
    assert.deepEqual(fieldsOp.value, { cama: '12', registro: '2026-001234', diagnosticosList: ['NEUMONIA'] });
    assert.ok(!pushedOps.some((op) => op.path === 'entries/p2/fields'));
  });

  it('does nothing once registro/diagnosis are already encrypted envelopes', async () => {
    const state = {
      revision: 500,
      entries: [
        {
          id: 'p1',
          registro: { enc: 1, iv: 'x', ct: 'y' },
          fields: { cama: '12', registro: { enc: 1, iv: 'x', ct: 'y' } },
        },
      ],
      entityVersions: {
        'entries/p1': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
        'entries/p1/fields': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
      },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });
    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.swept, 0);
    assert.equal(api.pushedBatches.length, 0);
  });
});

describe('sweepRoomForPlaintextContent — ops fold (small/new room)', () => {
  it('folds the ops list and sweeps plaintext content the same way', async () => {
    const ops = [
      { path: 'entries/p1/note', value: 'plano', updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
      { path: 'entries/p1/fields', value: { nombre: 'Juan' }, updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
      { path: 'todos/t1', value: { id: 't1', enc: 1, iv: 'x', ct: 'y' }, updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
    ];
    const api = makeFakeApi({ pullResponse: { revision: 3, ops } });
    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.swept, 1);
    assert.equal(api.pushedBatches[0].ops[0].path, 'entries/p1/note');
  });
});

describe('sweepRoomForPlaintextContent — per-entity (small-piece) pushes', () => {
  it('pushes each patient as its own batch, not one giant batch', async () => {
    const state = {
      revision: 500,
      entries: [
        { id: 'p1', note: 'plano p1' },
        { id: 'p2', note: 'plano p2' },
      ],
      entityVersions: {
        'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
        'entries/p2/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
      },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });
    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.swept, 2);
    assert.equal(result.failed, 0);
    assert.equal(api.pushedBatches.length, 2, 'one push per patient, not one combined push');
  });

  it('a failure on one patient does not block sweeping the others', async () => {
    const state = {
      revision: 500,
      entries: [
        { id: 'p1', note: 'plano p1 — enorme historial que excede el cap de D1' },
        { id: 'p2', note: 'plano p2' },
      ],
      entityVersions: {
        'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
        'entries/p2/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
      },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({
      pullResponse: { revision: 500, state },
      pushImpl: (roomId, body) => {
        if (body.ops.some((op) => op.path === 'entries/p1/note')) {
          throw new Error('payload_too_large');
        }
        return { revision: 501 };
      },
    });
    const result = await sweepRoomForPlaintextContent(api, 'room-1', 'device-owner');
    assert.equal(result.failed, 1);
    assert.equal(result.swept, 1, 'p2 still got swept despite p1 failing');
  });

  it('stops the whole sweep on a 403 instead of pushing every patient', async () => {
    const state = {
      revision: 500,
      entries: [
        { id: 'p1', note: 'plano p1' },
        { id: 'p2', note: 'plano p2' },
      ],
      entityVersions: {
        'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
        'entries/p2/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' },
      },
      labSidecars: {},
      todos: {},
    };
    let pushes = 0;
    const api = makeFakeApi({
      pullResponse: { revision: 500, state },
      pushImpl: () => {
        pushes += 1;
        throw Object.assign(new Error('No eres miembro de esta sala.'), { status: 403 });
      },
    });
    await assert.rejects(sweepRoomForPlaintextContent(api, 'room-1', 'device-owner'), { status: 403 });
    assert.equal(pushes, 1);
  });
});

describe('backfillRoomEncryption', () => {
  beforeEach(() => {
    clearRoomDekCache();
  });

  it('is a no-op for a non-owner room (no ensureRoomDek / no sweep attempted)', async () => {
    const api = makeFakeApi({ pullResponse: { revision: 0, state: emptyState() } });
    api.getRoomDek = async () => {
      throw new Error('should not be called for a non-owner');
    };
    const result = await backfillRoomEncryption(api, { id: 'room-1', role: 'member' }, 'device-owner');
    assert.equal(result, null);
    assert.equal(api.pushedBatches.length, 0);
  });

  it('generates a DEK and sweeps when the owner has no DEK yet', async () => {
    const state = {
      revision: 500,
      entries: [{ id: 'p1', note: 'plano' }],
      entityVersions: { 'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' } },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullResponse: { revision: 500, state } });
    api.setRoomDek = async () => ({ ok: true });
    api.getRoomDek = async () => ({ dek: null });

    const result = await backfillRoomEncryption(api, { id: 'room-1', role: 'owner', code: 'ABCD-1234' }, 'device-owner');
    assert.ok(result);
    assert.equal(result.swept, 1);
    assert.ok(getCachedRoomDek('room-1'));
  });

  it('does not throw when another device already set the DEK (setRoomDek 409)', async () => {
    const api = makeFakeApi({ pullResponse: { revision: 0, state: emptyState() } });
    api.getRoomDek = async () => ({ dek: null }); // loadRoomDek finds nothing either
    api.setRoomDek = async () => {
      const err = new Error('409 Esta sala ya tiene una llave configurada.');
      throw err;
    };
    await assert.doesNotReject(() =>
      backfillRoomEncryption(api, { id: 'room-1', role: 'owner', code: 'ABCD-1234' }, 'device-owner')
    );
    assert.equal(getCachedRoomDek('room-1'), null);
  });

  it('re-sweeps (idempotently, finding nothing) when a DEK already exists', async () => {
    const dekState = { revision: 10, entries: [], entityVersions: {}, labSidecars: {}, todos: {} };
    const api = makeFakeApi({ pullResponse: { revision: 10, state: dekState } });
    api.setRoomDek = async () => ({ ok: true });
    api.getRoomDek = async () => ({ dek: null });

    await backfillRoomEncryption(api, { id: 'room-1', role: 'owner', code: 'ABCD-1234' }, 'device-owner');
    const firstPushCount = api.pushedBatches.length;

    const result = await backfillRoomEncryption(api, { id: 'room-1', role: 'owner', code: 'ABCD-1234' }, 'device-owner');
    assert.equal(result.swept, 0);
    assert.equal(api.pushedBatches.length, firstPushCount);
  });

  it('re-pulls after the sweep and reports remaining plaintext when the push silently did not stick', async () => {
    const state = {
      revision: 500,
      entries: [{ id: 'p1', note: 'plano' }],
      entityVersions: { 'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' } },
      labSidecars: {},
      todos: {},
    };
    // Verification pull sees the exact same plaintext state again — nothing changed server-side.
    const api = makeFakeApi({ pullSequence: [{ revision: 500, state }] });
    api.setRoomDek = async () => ({ ok: true });
    api.getRoomDek = async () => ({ dek: null });

    const result = await backfillRoomEncryption(api, { id: 'room-1', role: 'owner', code: 'ABCD-1234' }, 'device-owner');
    assert.equal(result.remaining, 1);
  });

  it('reports remaining: 0 once the verification pull shows everything encrypted', async () => {
    const plaintextState = {
      revision: 500,
      entries: [{ id: 'p1', note: 'plano' }],
      entityVersions: { 'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.000Z', actorId: 'a' } },
      labSidecars: {},
      todos: {},
    };
    const encryptedState = {
      revision: 501,
      entries: [{ id: 'p1', note: { enc: 1, iv: 'x', ct: 'y' } }],
      entityVersions: { 'entries/p1/note': { updatedAt: '2026-08-01T00:00:00.001Z', actorId: 'device-owner' } },
      labSidecars: {},
      todos: {},
    };
    const api = makeFakeApi({ pullSequence: [{ revision: 500, state: plaintextState }, { revision: 501, state: encryptedState }] });
    api.setRoomDek = async () => ({ ok: true });
    api.getRoomDek = async () => ({ dek: null });

    const result = await backfillRoomEncryption(api, { id: 'room-1', role: 'owner', code: 'ABCD-1234' }, 'device-owner');
    assert.equal(result.remaining, 0);
  });
});

describe('ensureOwnerRoomKey — any online moment of the owner keys the sala', () => {
  const room = { id: 'room-k', code: 'KEY234', role: 'owner' };
  function keyApi() {
    const stored = new Map();
    const api = makeFakeApi({ pullResponse: { revision: 1, state: { revision: 1, entries: [], entityVersions: {}, labSidecars: {}, todos: {} } } });
    api.stored = stored;
    api.getRoomDek = async (id) => ({ dek: stored.get(id) || null });
    api.setRoomDek = async (id, w) => {
      stored.set(id, w);
      return { ok: true };
    };
    return api;
  }
  beforeEach(() => {
    clearRoomDekCache();
    resetOwnerRoomKeyAttempts();
  });

  it('creates the key for an owner whose sala has none', async () => {
    const api = keyApi();
    const res = await ensureOwnerRoomKey(api, room, 'dev-owner', 1000);
    assert.ok(res, 'ran');
    assert.ok(api.stored.has('room-k'));
    assert.ok(getCachedRoomDek('room-k'));
  });

  it('a member of a keyless sala creates the key (no sweep), at most every 10 minutes', async () => {
    const api = keyApi();
    const member = { ...room, role: 'member' };
    const res = await ensureOwnerRoomKey(api, member, 'dev', 1000);
    assert.ok(res, 'ran');
    assert.ok(api.stored.has('room-k'));
    assert.ok(getCachedRoomDek('room-k'));
    assert.equal(api.pushedBatches.length, 0, 'member does not sweep');
    clearRoomDekCache();
    api.stored.clear();
    assert.equal(await ensureOwnerRoomKey(api, member, 'dev', 2000), null, 'gated for 10 min');
    assert.equal(api.stored.size, 0);
  });

  it('a member that the Worker refuses (room too young) leaves no key', async () => {
    const api = keyApi();
    api.setRoomDek = async () => {
      const e = new Error('forbidden');
      e.data = { error: 'forbidden' };
      throw e;
    };
    assert.equal(await ensureOwnerRoomKey(api, { ...room, role: 'member' }, 'dev', 1000), null);
    assert.equal(getCachedRoomDek('room-k'), null);
  });

  it('does nothing once the device holds the key', async () => {
    const api = keyApi();
    await ensureOwnerRoomKey(api, room, 'dev', 1000);
    const pulls = api.pushedBatches.length;
    assert.equal(await ensureOwnerRoomKey(api, room, 'dev', 999999999), null, 'key held: no second run');
    assert.equal(api.pushedBatches.length, pulls);
  });

  it('after a failure it waits 10 minutes before trying again', async () => {
    const api = keyApi();
    api.setRoomDek = async () => {
      throw new Error('offline');
    };
    await ensureOwnerRoomKey(api, room, 'dev', 0);
    let calls = 0;
    api.setRoomDek = async (id, w) => {
      calls += 1;
      api.stored.set(id, w);
      return { ok: true };
    };
    assert.equal(await ensureOwnerRoomKey(api, room, 'dev', 5 * 60 * 1000), null, 'too soon');
    assert.equal(calls, 0);
    await ensureOwnerRoomKey(api, room, 'dev', 11 * 60 * 1000);
    assert.equal(calls, 1);
  });

  it('with the key held, a pull that showed a teammate\'s plaintext triggers one sweep of the stored (raw) state', async () => {
    const api = keyApi();
    await ensureOwnerRoomKey(api, room, 'dev', 1000);
    api.pullOpts.length = 0;
    const plain = { revision: 2, ops: [{ path: 'entries/p9', value: { id: 'p9', registro: '7000419-0' }, updatedAt: '2026-09-24T10:00:00.000Z', actorId: 'peer' }] };
    const done = { revision: 3, ops: [] };
    api.pull = async (id, since, opts) => {
      api.pullOpts.push(opts);
      return api.pullOpts.length === 1 ? plain : done;
    };
    notePulledPlaintext('room-k', getCachedRoomDek('room-k'), plain);
    assert.equal(isRoomPlaintextSeen('room-k'), true, 'a keyed pull with plaintext flags the room');
    const res = await ensureOwnerRoomKey(api, room, 'dev', 2000);
    assert.deepEqual(res, { swept: 1, failed: 0, remaining: 0 });
    assert.ok(api.pullOpts.every((o) => o?.raw === true), 'judges stored values, not decrypted ones');
    assert.equal(isRoomPlaintextSeen('room-k'), false, 'cleared once nothing is left');
    assert.equal(await ensureOwnerRoomKey(api, room, 'dev', 3000), null, 'no flag: no second sweep');
  });

  it('a cached (older) snapshot does not hide newer plaintext ops: the sweep pulls past it', async () => {
    const api = keyApi();
    await ensureOwnerRoomKey(api, room, 'dev', 1000);
    // since=0 answers with a snapshot at revision 5 (the Worker's 30 s cache);
    // the teammate's plaintext landed at revision 6, after it.
    const snapshot = { revision: 5, state: { revision: 5, entries: [], entityVersions: {}, labSidecars: {}, todos: {} } };
    const newer = { revision: 6, ops: [{ path: 'entries/p9', value: { id: 'p9', registro: '7000419-0' }, updatedAt: '2026-09-24T10:00:00.000Z', actorId: 'peer' }] };
    let swept = false;
    api.pull = async (id, since) => {
      if (since === 0) return swept ? { revision: 7, ops: [] } : snapshot;
      if (since === 5) return newer;
      return { revision: since, ops: [] };
    };
    const push = api.push;
    api.push = async (...args) => {
      swept = true;
      return push(...args);
    };
    notePulledPlaintext('room-k', getCachedRoomDek('room-k'), newer);
    const res = await ensureOwnerRoomKey(api, room, 'dev', 2000);
    assert.equal(res?.swept, 1, 'the op after the snapshot is re-encrypted');
  });
});
