import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox } from './outbox.mjs';
import { createPullPush } from './sync-runtime-pull-push.mjs';
import { cloudPullProgress } from '../../clinical-session-context.mjs';
import { ensureRoomDek, clearRoomDekCache, markRoomUnprotected, getCachedRoomDek } from './room-dek.mjs';

// Node's navigator has no onLine; the flush skips while offline.
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true });

/**
 * Device at revision 5 pushes one op. `pushResult` is what the Worker answers;
 * the pull answers with whatever other devices wrote meanwhile.
 */
let seq = 0;
function setup(pushResult) {
  seq += 1; // distinct op per test: the echo guard drops an op it already sent
  const mem = [];
  const outbox = createOutbox({ load: () => mem.slice(), save: (rows) => mem.splice(0, mem.length, ...rows) });
  outbox.enqueue({ clientMutationId: 'm1', ops: [{ path: `entries/p${seq}/note`, value: { texto: 'b' }, updatedAt: '2026-09-27T08:00:00.000Z', actorId: 'b' }] });
  let revision = 5;
  const pulls = [];
  const applied = [];
  const api = {
    push: async () => pushResult,
    pull: async (_roomId, since) => {
      pulls.push(since);
      return { revision: 9, ops: [{ path: 'entries/p2/fields', value: { nombre: 'DEMO' } }] };
    },
  };
  const { flushOutbox } = createPullPush(
    {
      api,
      outbox,
      getRoomId: () => 'room-1',
      getRevision: () => revision,
      setRevision: (r) => { revision = r; },
      applyPullResult: async (res) => { applied.push(...(res?.ops || [])); },
    },
    () => {},
    { pendingCount: () => outbox.list().length, refreshIdleStatus() {} },
    { markLocalWrite() {} },
  );
  return { flushOutbox, pulls, applied, getRevision: () => revision };
}

test('push answered with needPull: the pull starts from the old revision, so other devices\' ops arrive', async () => {
  const s = setup({ revision: 9, applied: [], rejected: [], needPull: true });
  await s.flushOutbox();
  assert.deepEqual(s.pulls, [5]);
  assert.deepEqual(s.applied.map((o) => o.path), ['entries/p2/fields']);
  assert.equal(s.getRevision(), 9);
});

test('push with nothing new on the server: jump to the post-push revision, no extra pull', async () => {
  const s = setup({ revision: 6, applied: [], rejected: [], needPull: false });
  await s.flushOutbox();
  assert.deepEqual(s.pulls, []);
  assert.equal(s.getRevision(), 6);
});

/** Outbox rows pushed through flushOutbox against `push`; returns the POSTed op paths and what is left. */
async function flushRows(rows, push) {
  const mem = [];
  const outbox = createOutbox({ load: () => mem.slice(), save: (next) => mem.splice(0, mem.length, ...next) });
  for (const row of rows) outbox.enqueue(row);
  const pushed = [];
  const { flushOutbox } = createPullPush(
    {
      api: {
        push: async (roomId, body) => {
          const paths = body.ops.map((op) => op.path);
          pushed.push(paths);
          return push(paths);
        },
        pull: async () => ({ revision: 1, ops: [] }),
      },
      outbox,
      getRoomId: () => 'room-1',
      getRevision: () => 0,
      setRevision() {},
      applyPullResult: async () => {},
    },
    () => {},
    { pendingCount: () => outbox.list().length, refreshIdleStatus() {} },
    { markLocalWrite() {} },
  );
  // A row still stuck after the retries is reported by throwing (the cycle turns it into status).
  const error = await flushOutbox().then(() => null, (err) => err);
  return { pushed, left: outbox.list().map((r) => r.clientMutationId), error };
}

test('small outbox rows go out together in one POST', async () => {
  seq += 1;
  const { pushed, left } = await flushRows(
    [
      { clientMutationId: 'm1', ops: [{ path: `a${seq}`, value: 1, updatedAt: '2026-09-27T08:00:01.000Z' }] },
      { clientMutationId: 'm2', ops: [{ path: `b${seq}`, value: 2, updatedAt: '2026-09-27T08:00:02.000Z' }] },
    ],
    async () => ({ revision: 1 }),
  );
  assert.deepEqual(pushed, [[`a${seq}`, `b${seq}`]]);
  assert.deepEqual(left, []);
});

test('a failed grouped POST retries rows one by one, so the good row still goes out', async () => {
  seq += 1;
  const bad = `x${seq}`;
  const good = `y${seq}`;
  const { pushed, left, error } = await flushRows(
    [
      { clientMutationId: 'bad', ops: [{ path: bad, value: 1, updatedAt: '2026-09-27T08:00:01.000Z' }] },
      { clientMutationId: 'good', ops: [{ path: good, value: 2, updatedAt: '2026-09-27T08:00:02.000Z' }] },
    ],
    async (paths) => {
      if (paths.includes(bad)) throw Object.assign(new Error('bad request'), { status: 400 });
      return { revision: 1 };
    },
  );
  assert.deepEqual(pushed, [[bad, good], [bad], [good]]);
  assert.deepEqual(left, ['bad']);
  assert.equal(error?.status, 400);
});

/**
 * Device with no team sala and no room sala (team list goes by the outbox).
 * Local DB: MINE. Room's sealed list (as the keyed client decrypts it): PEER.
 * `push`/`pull` override the fake Worker; both get the shared `server`.
 */
async function teamOutboxHarness({ push, pull } = {}) {
  seq += 1;
  clearRoomDekCache();
  const MINE = { team_id: `t-synth-mine-${seq}` };
  const PEER = { team_id: `t-synth-peer-${seq}` };
  const note = { path: `entries/p${seq}/note`, value: { texto: 'demo' }, updatedAt: '2026-12-11T12:00:01.000Z' };
  const h = { MINE, PEER, note, local: { teams: [MINE] } };
  const prevWindow = globalThis.window;
  const prevSession = globalThis.sessionStorage;
  globalThis.window = {
    rplusDb: {
      dbClinicalOpsExport: async () => ({ snapshot: structuredClone(h.local) }),
      dbClinicalOpsMerge: async ({ snapshot }) => {
        const ids = new Set(h.local.teams.map((t) => t.team_id));
        h.local = { teams: [...h.local.teams, ...(snapshot?.teams || []).filter((t) => !ids.has(t.team_id))] };
        return { ok: true, changed: true };
      },
    },
    dispatchEvent() {},
  };
  // The re-export and the monitoreo rebuild load UI modules that touch a bare
  // document, also after the test ends: the stub stays for the whole file.
  globalThis.document ??= {
    readyState: 'complete',
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
  };
  const store = new Map();
  globalThis.sessionStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const server = { teams: [PEER], refused: 0, scopedPulls: 0, pulls: 0, pushedPaths: [] };
  h.server = server;
  const mem = [];
  const outbox = createOutbox({ load: () => mem.slice(), save: (next) => mem.splice(0, mem.length, ...next) });
  h.outbox = outbox;
  outbox.enqueue({ clientMutationId: 'm-team', ops: [{ path: 'clinicalOps', value: { teams: [MINE] }, updatedAt: '2026-12-11T12:00:00.000Z' }, note] });
  const api = {
    push: async (roomId, body) => {
      server.pushedPaths.push(...body.ops.map((op) => op.path));
      const answer = push && (await push(roomId, body, server));
      if (answer) return answer;
      for (const op of body.ops) if (op.path === 'clinicalOps') server.teams = op.value.teams;
      return { revision: 2 };
    },
    pull: async (roomId, since, opts) => {
      if (opts?.scope === 'clinicalOps') {
        server.scopedPulls += 1;
        return (
          (pull && (await pull(roomId, since, opts, server))) ||
          { revision: 1, scope: 'clinicalOps', state: { clinicalOps: { teams: structuredClone(server.teams) } } }
        );
      }
      server.pulls += 1;
      return (pull && (await pull(roomId, since, opts, server))) || { revision: 1, ops: [] };
    },
  };
  h.api = api;
  const { configureCloudMutateBridge } = await import('./mutate-bridge.mjs');
  const { setCloudRoomConnected } = await import('./nube-sync-policy.mjs');
  configureCloudMutateBridge({ outbox, getRevision: () => 1, flush() {}, getActorId: () => 'actor-synth' });
  setCloudRoomConnected(true);
  Object.assign(h, createPullPush(
    { api, outbox, getRoomId: () => 'room-1', getRevision: () => 1, setRevision() {}, applyPullResult: async () => {} },
    () => {},
    { pendingCount: () => outbox.list().length, refreshIdleStatus() {} },
    { markLocalWrite() {} },
  ));
  h.cleanup = () => {
    setCloudRoomConnected(false);
    configureCloudMutateBridge(null);
    globalThis.window = prevWindow;
    globalThis.sessionStorage = prevSession;
    clearRoomDekCache();
  };
  h.teamIds = (teams) => teams.map((t) => t.team_id).sort();
  h.assertAllSentWithPeer = () => {
    assert.equal(outbox.list().length, 0);
    assert.deepEqual(h.teamIds(server.teams), h.teamIds([MINE, PEER]), 'the peer row survives');
  };
  h.queuedTeamOps = () => outbox.list().flatMap((r) => r.ops).filter((op) => op.path === 'clinicalOps');
  return h;
}

const keyRequiredErr = () => Object.assign(new Error('La sala ahora está protegida.'), { status: 409, data: { error: 'room_key_required' } });

test('room_key_required on a queued team list: the team op leaves the queue, patient ops stay; once keyed, the merged list goes out', async () => {
  const h = await teamOutboxHarness({
    push: async (_roomId, body, server) => {
      if (!body.ops.some((op) => op.path === 'clinicalOps') || getCachedRoomDek('room-1')) return null;
      server.refused += 1;
      // Like api-client: load the room key on this answer, then rethrow.
      await ensureRoomDek({ setRoomDek: async () => ({ ok: true }) }, 'room-1', 'CODE23');
      throw keyRequiredErr();
    },
  });
  try {
    const err = await h.flushOutbox().then(() => null, (e) => e);
    assert.equal(err?.data?.error, 'room_key_required');
    assert.equal(h.server.refused, 1);
    assert.equal(h.server.scopedPulls, 1, 'the key loaded: the sealed list was pulled and merged');
    assert.deepEqual(h.teamIds(h.local.teams), h.teamIds([h.MINE, h.PEER]));
    const paths = h.outbox.list().flatMap((row) => row.ops.map((op) => op.path));
    assert.ok(paths.includes(h.note.path), 'the patient op stays queued');
    assert.equal(h.outbox.list().find((r) => r.clientMutationId === 'm-team')?.ops.some((op) => op.path === 'clinicalOps'), false, 'the refused team op left the queue');
    assert.equal(h.queuedTeamOps().length, 1, 'a fresh export of the merged list is queued');
    await h.flushOutbox();
    h.assertAllSentWithPeer();
  } finally {
    h.cleanup();
  }
});

test('a team list queued keyless, then a locked pull loads the key: the flush merges first, the peer row survives, no scoped-pull loop', async () => {
  let wrapped = null;
  await ensureRoomDek({ setRoomDek: async (_id, body) => { wrapped = body; return { ok: true }; } }, 'room-1', 'CODE23');
  let teamPushRefused = true;
  const h = await teamOutboxHarness({
    // The normal pull comes back locked once: pullWithKeyRetry loads the key and pulls again.
    pull: async (_roomId, _since, opts, server) => (opts?.scope ? null : server.pulls === 1 ? { revision: 1, ops: [], locked: true } : { revision: 5, ops: [] }),
    // The fresh export is refused during the first flush: it stays queued for the next one.
    // (400, not 503: a 503 would shrink the shared push pacer for later tests.)
    push: async (_roomId, body) => {
      if (teamPushRefused && body.ops.some((op) => op.path === 'clinicalOps')) {
        throw Object.assign(new Error('rechazado'), { status: 400 });
      }
      return null;
    },
  });
  h.api.getRoomDek = async () => ({ dek: wrapped });
  sessionStorage.setItem('rpc-cloud-sync-room-meta', JSON.stringify({ id: 'room-1', code: 'CODE23' }));
  try {
    await h.pullLatest();
    assert.ok(getCachedRoomDek('room-1'), 'the locked pull loaded the key');
    await h.flushOutbox().catch(() => {});
    assert.equal(h.server.scopedPulls, 1);
    assert.deepEqual(h.teamIds(h.local.teams), h.teamIds([h.MINE, h.PEER]));
    assert.equal(h.queuedTeamOps().length, 1, 'only the fresh export is queued (the refusal kept it)');
    teamPushRefused = false;
    await h.flushOutbox();
    assert.equal(h.server.scopedPulls, 1, 'the fresh export does not start another scoped pull');
    h.assertAllSentWithPeer();
  } finally {
    h.cleanup();
  }
});

test('a queued monitoreo op makes the flush pull first; that locked pull loads the key: the team list still merges before it goes out', async () => {
  let wrapped = null;
  await ensureRoomDek({ setRoomDek: async (_id, body) => { wrapped = body; return { ok: true }; } }, 'room-1', 'CODE23');
  const h = await teamOutboxHarness({
    // Only the flush's own pull (pullThenRebuildMonitoreoOps) runs: locked once, then open.
    pull: async (_roomId, _since, opts, server) => (opts?.scope ? null : server.pulls === 1 ? { revision: 1, ops: [], locked: true } : { revision: 5, ops: [] }),
  });
  h.api.getRoomDek = async () => ({ dek: wrapped });
  sessionStorage.setItem('rpc-cloud-sync-room-meta', JSON.stringify({ id: 'room-1', code: 'CODE23' }));
  h.outbox.enqueue({ clientMutationId: 'm-mon', ops: [{ path: `entries/pm${seq}/monitoreo`, value: { historial: [] }, updatedAt: '2026-12-11T12:00:02.000Z' }] });
  try {
    await h.flushOutbox().catch(() => {});
    assert.ok(getCachedRoomDek('room-1'), 'the flush pull loaded the key');
    assert.equal(h.server.scopedPulls, 1);
    assert.deepEqual(h.teamIds(h.server.teams), h.teamIds([h.MINE, h.PEER]), 'the peer row survives');
  } finally {
    h.cleanup();
  }
});

test('keyed, but the team-list pull fails: the queued team op is held (not dropped, not pushed); patient ops still go', async () => {
  const h = await teamOutboxHarness({
    pull: async (_roomId, _since, opts) => {
      if (opts?.scope) throw Object.assign(new Error('busy'), { status: 503 });
      return null;
    },
  });
  await ensureRoomDek({ setRoomDek: async () => ({ ok: true }) }, 'room-1', 'CODE23');
  try {
    await h.flushOutbox().catch(() => {});
    assert.equal(h.server.scopedPulls, 1);
    assert.ok(h.server.pushedPaths.includes(h.note.path), 'the patient op went out');
    assert.ok(!h.server.pushedPaths.includes('clinicalOps'), 'the team op was not pushed');
    assert.deepEqual(h.queuedTeamOps().map((op) => op.value), [{ teams: [h.MINE] }], 'the team op is still queued');
  } finally {
    h.cleanup();
  }
});

/** Pull-only harness: no outbox, revision from the caller. */
function pullPushHarness(api, getRevision, setRevision = () => {}) {
  return createPullPush(
    {
      api,
      outbox: {},
      getRoomId: () => 'room1',
      getRevision,
      setRevision,
      applyPullResult: async () => {},
      pollMobile: false,
    },
    () => {},
    { pendingCount: () => 0, refreshIdleStatus: () => {} },
    { markLocalWrite: () => {} }
  );
}

describe('one full re-pull per keyed sala (recovers the 8.4.1 onboarding drop)', () => {
  function memStorage() {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  }
  async function keyRoom1() {
    await ensureRoomDek({ setRoomDek: async () => ({ ok: true }) }, 'room1', 'CODE23');
  }

  it('with the key: pulls from 0 once, then incremental; remembered across runs', async () => {
    const prev = globalThis.localStorage;
    globalThis.localStorage = memStorage();
    clearRoomDekCache();
    try {
      await keyRoom1();
      const seen = [];
      const api = { pull: async (_id, since) => { seen.push(since); return { revision: 9, ops: [] }; } };
      await pullPushHarness(api, () => 7).pullLatest();
      await pullPushHarness(api, () => 7).pullLatest();
      assert.deepEqual(seen, [0, 7]);
    } finally {
      clearRoomDekCache();
      globalThis.localStorage = prev;
    }
  });

  it('without the key: nothing locked to recover, plain incremental pull', async () => {
    const prev = globalThis.localStorage;
    globalThis.localStorage = memStorage();
    clearRoomDekCache();
    try {
      const seen = [];
      const api = { pull: async (_id, since) => { seen.push(since); return { revision: 9, ops: [] }; } };
      await pullPushHarness(api, () => 7).pullLatest();
      assert.deepEqual(seen, [7]);
    } finally {
      globalThis.localStorage = prev;
    }
  });

  it('a pull that comes back locked is not marked done, and retries only after the wait', async () => {
    const prev = globalThis.localStorage;
    const realNow = Date.now;
    globalThis.localStorage = memStorage();
    clearRoomDekCache();
    try {
      await keyRoom1();
      let now = realNow();
      Date.now = () => now;
      const seen = [];
      let locked = true;
      const api = { pull: async (_id, since) => { seen.push(since); return { revision: 9, ops: [], locked }; } };
      await pullPushHarness(api, () => 7).pullLatest();
      // Still locked, inside the wait: plain incremental pulls, not whole-room ones.
      await pullPushHarness(api, () => 7).pullLatest();
      await pullPushHarness(api, () => 7).pullLatest();
      now += 10 * 60_000;
      locked = false;
      await pullPushHarness(api, () => 7).pullLatest();
      await pullPushHarness(api, () => 7).pullLatest();
      assert.deepEqual(seen, [0, 7, 7, 0, 7]);
    } finally {
      Date.now = realNow;
      clearRoomDekCache();
      globalThis.localStorage = prev;
    }
  });
});

describe('runPullLatest fresh-join progress flag', () => {
  it('sets cloudPullProgress.freshInFlight during a since=0 pull, clears it after', async () => {
    let flagDuringFetch;
    const { pullLatest } = pullPushHarness(
      {
        pull: async () => {
          flagDuringFetch = cloudPullProgress.freshInFlight;
          return { revision: 1, ops: [] };
        },
      },
      () => 0
    );
    assert.equal(cloudPullProgress.freshInFlight, false);
    await pullLatest();
    assert.equal(flagDuringFetch, true, 'flag is up while the fresh pull is in flight');
    assert.equal(cloudPullProgress.freshInFlight, false, 'flag clears once the pull settles');
  });

  it('leaves the flag alone for an incremental pull (since > 0)', async () => {
    let flagDuringFetch;
    const { pullLatest } = pullPushHarness(
      {
        pull: async () => {
          flagDuringFetch = cloudPullProgress.freshInFlight;
          return { revision: 6, ops: [] };
        },
      },
      () => 5
    );
    await pullLatest();
    assert.equal(flagDuringFetch, false);
    assert.equal(cloudPullProgress.freshInFlight, false);
  });

  it('clears the flag even when the pull rejects', async () => {
    const { pullLatest } = pullPushHarness(
      { pull: async () => { throw new Error('boom'); } },
      () => 0
    );
    await assert.rejects(pullLatest);
    assert.equal(cloudPullProgress.freshInFlight, false);
  });
});

describe('pull never overwrites a newer unsent write', () => {
  // Device B processed a new receta at 10:05; its push is still in the outbox.
  // A pull lands first, carrying device A's 10:00 receta for the same patient,
  // plus unrelated changes that must still apply.
  const pendingRow = {
    clientMutationId: 'batch',
    ops: [{ path: 'entries/p1/medReceta', value: { items: ['nuevo'] }, updatedAt: '2026-09-26T10:05:00.000Z' }],
  };

  function harness(pullResult) {
    const applied = [];
    const pp = createPullPush(
      {
        api: { pull: async () => structuredClone(pullResult) },
        outbox: { list: () => [pendingRow] },
        getRoomId: () => 'room1',
        getRevision: () => 5,
        setRevision: () => {},
        applyPullResult: async (r) => applied.push(r),
        pollMobile: false,
      },
      () => {},
      { pendingCount: () => 1, refreshIdleStatus: () => {} },
      { markLocalWrite: () => {} }
    );
    return { pullLatest: pp.pullLatest, applied };
  }

  it('drops the older op for the pending path and keeps the rest (incremental pull)', async () => {
    const { pullLatest, applied } = harness({
      revision: 9,
      ops: [
        { path: 'entries/p1/medReceta', value: { items: ['viejo'] }, updatedAt: '2026-09-26T10:00:00.000Z' },
        { path: 'entries/p2/medReceta', value: { items: ['otro'] }, updatedAt: '2026-09-26T10:00:00.000Z' },
        { path: 'entries/p1/fields', value: { cama: '12' }, updatedAt: '2026-09-26T09:00:00.000Z' },
      ],
    });
    await pullLatest();
    assert.deepEqual(applied[0].ops.map((op) => op.path), ['entries/p2/medReceta', 'entries/p1/fields']);
  });

  it('applies a room value newer than the pending write (our push will lose)', async () => {
    const { pullLatest, applied } = harness({
      revision: 9,
      ops: [{ path: 'entries/p1/medReceta', value: { items: ['más nuevo'] }, updatedAt: '2026-09-26T10:06:00.000Z' }],
    });
    await pullLatest();
    assert.equal(applied[0].ops.length, 1);
  });

  it('strips the older field from a snapshot so pull-apply leaves local alone', async () => {
    const { pullLatest, applied } = harness({
      revision: 40,
      needSnapshot: true,
      state: {
        entries: [
          { id: 'p1', medReceta: { items: ['viejo'] }, fields: { cama: '12' } },
          { id: 'p2', medReceta: { items: ['otro'] } },
        ],
        entityVersions: {
          'entries/p1/medReceta': { updatedAt: '2026-09-26T10:00:00.000Z' },
          'entries/p2/medReceta': { updatedAt: '2026-09-26T10:00:00.000Z' },
        },
      },
    });
    await pullLatest();
    const [p1, p2] = applied[0].state.entries;
    assert.equal(Object.hasOwn(p1, 'medReceta'), false);
    assert.deepEqual(p1.fields, { cama: '12' });
    assert.deepEqual(p2.medReceta, { items: ['otro'] });
  });
});

describe('runPullLatest revision gate on a locked pull', () => {
  it('advances the revision for a readable pull', async () => {
    const seen = [];
    const { pullLatest } = pullPushHarness(
      { pull: async () => ({ revision: 9, ops: [{ path: 'entries/p1/note', value: 'ok' }] }) },
      () => 5,
      (rev) => seen.push(rev)
    );
    await pullLatest();
    assert.deepEqual(seen, [9]);
  });

  it('holds the revision back when the result is flagged locked', async () => {
    const seen = [];
    const { pullLatest } = pullPushHarness(
      {
        pull: async () => ({
          revision: 9,
          locked: true,
          ops: [{ path: 'entries/p1/note', value: { enc: 1, iv: 'i', ct: 'c' } }],
        }),
      },
      () => 5,
      (rev) => seen.push(rev)
    );
    await pullLatest();
    assert.deepEqual(seen, [], 'a locked pull must leave `since` where it was');
  });
});

// Ways dropping the in-drain pulls can go wrong:
// 1. a pull still runs after every needPull chunk (the slow path stays);
// 2. no pull runs at all, so a peer's ops never arrive and the cursor
//    never moves past our own commits;
// 3. the cursor jumps to a needPull push revision and skips peer ops;
// 4. a revision_stale retry still pulls first (it cannot help: the
//    Worker re-reads the room itself and baseRevision only sets needPull);
// 5. a revision_stale retry stops retrying.
function drainSetup(pushImpl, opCount) {
  seq += 1;
  const mem = [];
  const outbox = createOutbox({ load: () => mem.slice(), save: (rows) => mem.splice(0, mem.length, ...rows) });
  outbox.enqueue({
    clientMutationId: 'm1',
    ops: Array.from({ length: opCount }, (_, i) => ({
      path: `entries/d${seq}x${i}/note`, value: { texto: 'b' }, updatedAt: '2026-09-27T08:00:00.000Z', actorId: 'b',
    })),
  });
  let revision = 5;
  const events = [];
  const api = {
    push: async (_roomId, body) => {
      events.push(`push:${body.ops.length}`);
      return pushImpl(events);
    },
    pull: async (_roomId, since) => {
      events.push(`pull:${since}`);
      return { revision: 12, ops: [] };
    },
  };
  const { flushOutbox } = createPullPush(
    {
      api,
      outbox,
      getRoomId: () => 'room-1',
      getRevision: () => revision,
      setRevision: (r) => { revision = r; },
      applyPullResult: async () => {},
    },
    () => {},
    { pendingCount: () => outbox.list().length, refreshIdleStatus() {} },
    { markLocalWrite() {} },
  );
  return { flushOutbox, events, outbox, getRevision: () => revision };
}

test('a drain whose chunks all need a pull pulls once, after the last chunk', async () => {
  let rev = 8;
  const s = drainSetup(() => ({ revision: (rev += 1), applied: [], rejected: [], needPull: true }), 100);
  await s.flushOutbox();
  assert.deepEqual(s.events, ['push:64', 'push:36', 'pull:5']);
  assert.equal(s.getRevision(), 12);
  assert.equal(s.outbox.list().length, 0);
});

test('a revision_stale push retries without a pull in between', async () => {
  let calls = 0;
  const s = drainSetup(() => {
    calls += 1;
    if (calls === 1) {
      throw Object.assign(new Error('stale'), { status: 409, data: { error: 'revision_stale' } });
    }
    return { revision: 6, applied: [], rejected: [], needPull: false };
  }, 2);
  await s.flushOutbox();
  assert.deepEqual(s.events, ['push:2', 'push:2']);
  assert.equal(s.getRevision(), 6);
});

test('monitoreo: queued desktop copy keeps the ios- row after pull merge', async () => {
  const { mergeMonitoreo } = await import('../estado-actual-data.mjs');
  const { rebuildMonitoreoOps } = await import('./sync-runtime-pull-push.mjs');
  const local = { historial: [{ id: 'm-desk', recordedAt: '2026-10-05T09:00', savedAt: '2026-10-05T09:05:00.000Z', vitals: { fc: 80 } }] };
  const remote = { historial: [{ id: 'ios-1', recordedAt: '2026-10-05T08:00', savedAt: '2026-10-05T08:30:00.000Z', vitals: { fc: 90 } }] };
  const rows = [{ clientMutationId: 'm1', enqueuedAt: 1, ops: [{ path: 'entries/p1/monitoreo', value: local, updatedAt: '2026-10-05T09:05:00.000Z', actorId: 'desk' }] }];
  const merged = mergeMonitoreo(local, remote); // what pull-apply leaves in local state
  const op = rebuildMonitoreoOps(rows, (pid) => (pid === 'p1' ? merged : null))[0].ops[0];
  assert.deepEqual(op.value.historial.map((r) => r.id).sort(), ['ios-1', 'm-desk']);
  const maxRow = op.value.historial.map((r) => r.savedAt).sort().at(-1);
  assert.ok(op.updatedAt >= maxRow);
});

test('monitoreo: no room key and a locked pull → monitoreo stays queued, the rest is pushed', async () => {
  clearRoomDekCache();
  markRoomUnprotected('room-g3');
  const mem = [];
  const outbox = createOutbox({ load: () => mem.slice(), save: (rows) => mem.splice(0, mem.length, ...rows) });
  outbox.enqueue({
    clientMutationId: 'g3',
    ops: [
      { path: 'entries/g3/note', value: { texto: 'DEMO' }, updatedAt: '2026-10-05T09:00:00.000Z', actorId: 'desk' },
      { path: 'entries/g3/monitoreo', value: { historial: [] }, updatedAt: '2026-10-05T09:00:00.000Z', actorId: 'desk' },
    ],
  });
  const pushed = [];
  const api = {
    push: async (_roomId, body) => {
      pushed.push(...body.ops.map((op) => op.path));
      return { revision: 6, applied: [], rejected: [], needPull: false };
    },
    pull: async () => ({ revision: 5, ops: [] }),
  };
  const { flushOutbox } = createPullPush(
    { api, outbox, getRoomId: () => 'room-g3', getRevision: () => 5, setRevision() {}, applyPullResult: async () => {} },
    () => {},
    { pendingCount: () => outbox.list().length, refreshIdleStatus() {} },
    { markLocalWrite() {} },
  );
  await flushOutbox();
  clearRoomDekCache();
  assert.deepEqual(pushed, ['entries/g3/note']);
  assert.deepEqual(outbox.list().flatMap((r) => r.ops.map((op) => op.path)), ['entries/g3/monitoreo']);
});
