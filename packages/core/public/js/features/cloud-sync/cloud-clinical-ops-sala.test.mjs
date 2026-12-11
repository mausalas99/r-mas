import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}

globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();
sessionStorage.setItem('rpc-cloud-sync-token', 'tok-synthetic');
sessionStorage.setItem('rpc-cloud-sync-room-id', 'room-synthetic');

const { syncClinicalOpsForSala, repushClinicalOpsIfRoomLacksLocal, flushHeldClinicalOpsRepush } = await import('./cloud-clinical-ops-sala.mjs');
const { currentTurnKey } = await import('./ensure-turn-room.mjs');
let localSnapshot = { teams: [] };
// Local SQLCipher export, set after imports (modules check window at load). Without it the push stops at no_snapshot before any POST.
globalThis.window = {
  rplusDb: { dbClinicalOpsExport: async () => ({ ok: true, snapshot: localSnapshot }) },
};

const SALA = 'Sala 1';

function json(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('syncClinicalOpsForSala', () => {
  it('does not push when the pull fails', async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      const u = String(url);
      calls.push(`${method} ${u}`);
      if (u.endsWith('/rooms/ensure-turn')) {
        return json({ room: { id: 'room-synthetic', code: 'ABC123', sala: SALA, turnKey: currentTurnKey() } });
      }
      // Pull fails. Any later POST would be the push that replaces the team list.
      if (method === 'GET') throw new TypeError('synthetic pull failure');
      return json({ ok: true, revision: 1 });
    };

    const res = await syncClinicalOpsForSala(SALA);

    assert.equal(res.ok, false);
    const pushes = calls.filter((c) => c.startsWith('POST') && !c.endsWith('/rooms/ensure-turn'));
    assert.deepEqual(pushes, []);
  });
});

/**
 * Room copy by WebSocket while HTTP pulls fail (admin pick A, 2026-12-08):
 * a copy after a missed revision (gap) may lack a peer's change, so the repush waits
 * for a good pull; a contiguous copy is the room's latest and may push.
 */
describe('repushClinicalOpsIfRoomLacksLocal: WebSocket copy while pulls fail', () => {
  const ECO = { team_id: 'team-eco', name: 'EQUIPO DEMO ECO' };
  /** @type {string[]} */
  let posts = [];
  /** @param {{ pullOk: boolean }} o */
  function serve({ pullOk }) {
    posts = [];
    globalThis.fetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      const u = String(url);
      if (u.endsWith('/rooms/ensure-turn')) {
        const sala = JSON.parse(String(init.body || '{}')).sala || SALA;
        return json({ room: { id: `room-${sala}`, code: 'ABC123', sala, turnKey: currentTurnKey() } });
      }
      if (method === 'GET') {
        if (!pullOk) throw new TypeError('synthetic pull failure');
        return json({ revision: 7, ops: [], state: { clinicalOps: { teams: [] } } });
      }
      posts.push(`${method} ${u} ${String(init.body || '')}`);
      return json({ ok: true, revision: 8 });
    };
  }
  const opsPosts = () => posts.filter((p) => p.includes('/mutations') && p.includes('clinicalOps'));

  it('holds the push when the copy came after a missed revision', async () => {
    localSnapshot = { teams: [ECO] };
    serve({ pullOk: false });
    const pushed = await repushClinicalOpsIfRoomLacksLocal(SALA, { teams: [] }, { gap: true });
    assert.equal(pushed, false);
    assert.deepEqual(opsPosts(), []);
  });

  it('a contiguous copy still pushes, even while HTTP pulls fail', async () => {
    localSnapshot = { teams: [{ ...ECO, sala: 'Sala 2' }] };
    serve({ pullOk: false });
    const pushed = await repushClinicalOpsIfRoomLacksLocal('Sala 2', { teams: [] });
    assert.equal(pushed, true);
    assert.equal(opsPosts().length, 1);
  });

  it('the next good pull sends the held push once', async () => {
    // The pull applies the copy and fires the teams-changed events: a bare document is enough.
    globalThis.document ??= {
      dispatchEvent: () => true,
      addEventListener() {},
      removeEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      getElementById: () => null,
    };
    localSnapshot = { teams: [ECO] };
    serve({ pullOk: true });
    await flushHeldClinicalOpsRepush();
    assert.equal(opsPosts().length, 1);
    assert.ok(opsPosts()[0].includes('team-eco'));
    await flushHeldClinicalOpsRepush();
    assert.equal(opsPosts().length, 1);
  });
});

/** Worker stale-copy guard (docs/core/29): a refused push pulls, merges, and pushes once more. */
describe('pushLocalClinicalOpsToSala: stale_clinicalOps', () => {
  // The pull's team hydrate waits a frame.
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
  const STALE = { revision: 9, applied: [], rejected: [{ op: { path: 'clinicalOps' }, reason: 'stale_clinicalOps' }], needPull: true, noop: true };
  /** @param {{ pullOk?: boolean, rejects: number }} o */
  function serve({ pullOk = true, rejects }) {
    const log = [];
    let left = rejects;
    globalThis.fetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      const u = String(url);
      if (u.endsWith('/rooms/ensure-turn')) {
        const sala = JSON.parse(String(init.body || '{}')).sala;
        return json({ room: { id: `room-${sala}`, code: 'ABC123', sala, turnKey: currentTurnKey() } });
      }
      if (method === 'GET') {
        log.push('pull');
        if (!pullOk) throw new TypeError('synthetic pull failure');
        return json({ revision: 9, scope: 'clinicalOps', state: { clinicalOps: { teams: [] } } });
      }
      if (!u.includes('/mutations')) return json({ ok: true });
      log.push(`push base=${JSON.parse(String(init.body)).baseRevision}`);
      if (left-- > 0) return json(STALE);
      return json({ revision: 10, applied: [{ path: 'clinicalOps' }], rejected: [], needPull: false });
    };
    return log;
  }

  it('pulls the room copy, then pushes once more on the new base', async () => {
    localSnapshot = { teams: [] };
    const log = serve({ rejects: 1 });
    const res = await syncClinicalOpsForSala('Sala E');
    assert.equal(res.ok, true);
    assert.deepEqual(log, ['pull', 'push base=9', 'pull', 'push base=9']);
  });

  it('a second refusal stops: no push loop', async () => {
    localSnapshot = { teams: [] };
    const log = serve({ rejects: 5 });
    const res = await syncClinicalOpsForSala('Torre HU');
    assert.deepEqual(res, { ok: false, reason: 'stale_clinicalOps' });
    assert.equal(log.filter((l) => l.startsWith('push')).length, 2);
  });

  // Root cause of the old flake: the echo guard skips an op whose path + updatedAt it
  // already sent. Two clinicalOps pushes stamped in the same millisecond made the second
  // one vanish (no POST) while the push still answered ok:true.
  it('a second push in the same millisecond still goes out', async () => {
    localSnapshot = { teams: [] };
    const log = serve({ rejects: 0 });
    const { pushLocalClinicalOpsToSala } = await import('./cloud-clinical-ops-sala.mjs');
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-11T15:00:00.000Z') });
    try {
      await pushLocalClinicalOpsToSala('UCI');
      await pushLocalClinicalOpsToSala('UCI');
    } finally {
      mock.timers.reset();
    }
    assert.equal(log.filter((l) => l.startsWith('push')).length, 2);
  });

  it('never pushes over a failed pull', async () => {
    localSnapshot = { teams: [] };
    const log = serve({ pullOk: false, rejects: 1 });
    const { pushLocalClinicalOpsToSala } = await import('./cloud-clinical-ops-sala.mjs');
    const res = await pushLocalClinicalOpsToSala('UX');
    assert.deepEqual(res, { ok: false, reason: 'stale_clinicalOps' });
    assert.deepEqual(log, ['push base=0', 'pull']);
  });
});
