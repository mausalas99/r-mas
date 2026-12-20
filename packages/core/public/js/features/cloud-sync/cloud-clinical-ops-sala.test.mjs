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

describe('a ward this account is not approved for', () => {
  it('is skipped: no room, no push, no throw', async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      const method = init.method || 'GET';
      calls.push(`${method} ${String(url)}`);
      if (String(url).endsWith('/rooms/ensure-turn')) {
        return new Response(JSON.stringify({ error: 'sala_not_approved', message: 'no' }), {
          status: 403,
          headers: { 'content-type': 'application/json' },
        });
      }
      return json({ ok: true, revision: 1 });
    };

    const res = await syncClinicalOpsForSala('UCI');

    assert.deepEqual(res, { ok: false, reason: 'no_room' });
    assert.deepEqual(calls.filter((c) => !c.endsWith('/rooms/ensure-turn')), []);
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

  it('a team edit whose sync fails is sent again by itself, and only until it lands', async () => {
    localSnapshot = { teams: [{ ...ECO, sala: 'Sala E' }] };
    mock.timers.enable({ apis: ['setTimeout'] });
    const settle = async () => {
      for (let i = 0; i < 50; i += 1) await new Promise((done) => setImmediate(done));
    };
    try {
      serve({ pullOk: false });
      assert.equal((await syncClinicalOpsForSala('Sala E')).reason, 'pull_failed');
      mock.timers.tick(15_000); // still down: the next try waits 30 s
      await settle();
      serve({ pullOk: true });
      mock.timers.tick(29_000);
      await settle();
      assert.equal(opsPosts().length, 0);
      mock.timers.tick(1_000);
      await settle();
      // Let that try end: it waits a frame, and a frame is a (mocked) timer here.
      for (let i = 0; i < 5; i += 1) {
        mock.timers.tick(20);
        await settle();
      }
      const sent = opsPosts().length;
      assert.ok(sent > 0);
      // Nothing left to repush (this fake room never keeps the push): only a retry could send now.
      localSnapshot = { teams: [] };
      mock.timers.tick(600_000);
      await settle();
      assert.equal(opsPosts().length, sent);
    } finally {
      mock.timers.reset();
    }
  });
});

/** Worker stale-copy guard (docs/core/29): a refused push pulls, merges, and pushes once more. */
describe('pushLocalClinicalOpsToSala: stale_clinicalOps', () => {
  // The pull's team hydrate waits a frame.
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
  const STALE = { revision: 9, applied: [], rejected: [{ op: { path: 'clinicalOps' }, reason: 'stale_clinicalOps' }], needPull: true, noop: true };
  /** @param {{ pullOk?: boolean, rejects: number }} o */
  function serve({ pullOk = true, rejects, reason = 'stale_clinicalOps' }) {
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
      if (left-- > 0) return json({ ...STALE, rejected: [{ ...STALE.rejected[0], reason }] });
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

  // A peer's newer stamp got there first: the edit was dropped with ok:true (2026-12-16).
  it('a push that lost the clock race pulls, merges and goes out once more', async () => {
    localSnapshot = { teams: [] };
    const log = serve({ rejects: 1, reason: 'stale' });
    const res = await syncClinicalOpsForSala('Sala 2');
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

/** Fake Worker for the sealed-room tests: answers ensure-turn, hands the rest to `handle`. */
function fakeSalaWorker(handle) {
  globalThis.fetch = async (url, init = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.endsWith('/rooms/ensure-turn')) {
      const sala = JSON.parse(String(init.body || '{}')).sala;
      return json({ room: { id: `room-${sala}`, code: 'ABC123', sala, turnKey: currentTurnKey() } });
    }
    return handle(init.method || 'GET', u, init);
  };
}
const keyRequired = () =>
  new Response(JSON.stringify({ error: 'room_key_required', message: 'La sala ahora está protegida.' }), {
    status: 409,
    headers: { 'content-type': 'application/json' },
  });

/**
 * A keyless device (open since before the keying) and a sealed sala room. The
 * Worker refuses its plain team list (409 room_key_required). The device must
 * load the key, PULL the sealed doc and merge it, and only then push sealed:
 * a blind sealed resend of its own old list would erase the peer's rows.
 */
describe('pushLocalClinicalOpsToSala: room_key_required (sealed room, keyless device)', () => {
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
  const PEER = { team_id: 'team-peer-synth', name: 'EQUIPO DEMO PAR' };
  const MINE = { team_id: 'team-mine-synth', name: 'EQUIPO DEMO MIO' };
  const SALA_K = 'Sala 1';
  const ROOM_K = `room-${SALA_K}`;

  /** @param {{ rotated?: boolean }} [o] rotated: the doc is sealed with a key the room code no longer opens */
  async function sealedRoom(o = {}) {
    const { deriveInternoSubkey, encryptValue, generateDek } = await import('./crypto.mjs');
    const { ensureRoomDek, clearRoomDekCache } = await import('./room-dek.mjs');
    let wrapped = null;
    const dek = await ensureRoomDek({ setRoomDek: async (_id, body) => { wrapped = body; return { ok: true }; } }, ROOM_K, 'ABC123');
    clearRoomDekCache(); // this device never loaded the key
    const teamKey = await deriveInternoSubkey(o.rotated ? await generateDek() : dek); // clinicalOps uses the Interno subkey
    const server = { revision: 20, coRev: 20, stored: await encryptValue(teamKey, { teams: [PEER] }), refused: 0, posts: 0 };
    fakeSalaWorker(async (method, u, init) => {
      if (u.endsWith(`/rooms/${ROOM_K}/dek`)) return json({ dek: wrapped });
      if (method === 'GET') return json({ revision: server.revision, scope: 'clinicalOps', state: { clinicalOps: server.stored } });
      if (!u.includes('/mutations')) return json({ ok: true });
      server.posts += 1;
      const body = JSON.parse(String(init.body));
      const value = body.ops[0].value;
      if (!value?.enc) {
        server.refused += 1;
        return keyRequired();
      }
      if (body.baseRevision < server.coRev) {
        return json({ revision: server.revision, applied: [], rejected: [{ op: { path: 'clinicalOps' }, reason: 'stale_clinicalOps' }], needPull: true, noop: true });
      }
      server.stored = value;
      server.revision += 1;
      server.coRev = server.revision;
      return json({ revision: server.revision, applied: [{ path: 'clinicalOps' }], rejected: [], needPull: false });
    });
    return { teamKey, server };
  }

  /**
   * Keyless device with MINE only syncs the sala. `mergeOk` false: the local
   * SQLCipher merge fails. Returns the server, the result and the stored teams.
   * @param {{ rotated?: boolean, mergeOk?: boolean }} [o]
   */
  async function syncKeyless(o = {}) {
    const prevDb = globalThis.window.rplusDb;
    globalThis.window.rplusDb = {
      dbClinicalOpsExport: async () => ({ ok: true, snapshot: localSnapshot }),
      // Local SQLCipher merge: a sealed envelope this device cannot open changes nothing.
      dbClinicalOpsMerge: async ({ snapshot }) => {
        if (o.mergeOk === false) return { ok: false };
        if (snapshot && !snapshot.enc) {
          const byId = new Map([...localSnapshot.teams, ...(snapshot.teams || [])].map((t) => [t.team_id, t]));
          localSnapshot = { ...localSnapshot, teams: [...byId.values()] };
        }
        return { ok: true };
      },
    };
    sessionStorage.setItem('rpc-cloud-sync-room-meta', JSON.stringify({ id: ROOM_K, code: 'ABC123', sala: SALA_K }));
    try {
      localSnapshot = { teams: [MINE] };
      const { teamKey, server } = await sealedRoom(o);
      const res = await syncClinicalOpsForSala(SALA_K);
      const { decryptValue } = await import('./crypto.mjs');
      const stored = await decryptValue(teamKey, server.stored);
      return { server, res, ids: (stored?.teams || []).map((t) => t.team_id).sort() };
    } finally {
      globalThis.window.rplusDb = prevDb;
      sessionStorage.removeItem('rpc-cloud-sync-room-meta');
      const { clearRoomDekCache } = await import('./room-dek.mjs');
      clearRoomDekCache();
    }
  }

  it('loads the key, pulls and merges the sealed doc, then pushes: the peer row survives', async () => {
    const { server, res, ids } = await syncKeyless();
    assert.deepEqual(ids, [MINE.team_id, PEER.team_id].sort(), 'peer row kept, own row added');
    assert.equal(server.refused, 1, 'one plain push refused');
    assert.equal(res.ok, true);
  });

  it('the local merge fails after the key loads: nothing is pushed', async () => {
    const { server, res, ids } = await syncKeyless({ mergeOk: false });
    assert.equal(server.posts, 1, 'only the refused plain push');
    assert.equal(res.ok, false);
    assert.deepEqual(ids, [PEER.team_id]);
  });

  it('the loaded key cannot open the doc (rotated): nothing is pushed', async () => {
    const { server, res, ids } = await syncKeyless({ rotated: true });
    assert.equal(server.posts, 1, 'only the refused plain push');
    assert.equal(res.ok, false);
    assert.deepEqual(ids, [PEER.team_id]);
  });
});

describe('pushClinicalOpsForSalas: one sala refused, the next still pushes', () => {
  globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
  it('a 409 on the first sala does not stop the second; the first error is thrown at the end', async () => {
    const { pushClinicalOpsForSalas } = await import('./cloud-clinical-ops-sala.mjs');
    localSnapshot = { teams: [] };
    const pushedRooms = [];
    fakeSalaWorker(async (method, u, init) => {
      if (u.endsWith('/dek')) return json({ dek: null });
      if (method === 'GET') return json({ revision: 3, scope: 'clinicalOps', state: { clinicalOps: { teams: [] } } });
      if (!u.includes('/mutations')) return json({ ok: true });
      const room = /\/rooms\/([^/]+)\/mutations/.exec(u)[1];
      pushedRooms.push(room);
      if (room === 'room-Torre HU') {
        return keyRequired();
      }
      return json({ revision: 4, applied: [{ path: 'clinicalOps' }], rejected: [], needPull: false });
    });
    await assert.rejects(pushClinicalOpsForSalas(['Torre HU', 'UX']), (err) => err?.data?.error === 'room_key_required');
    assert.deepEqual(pushedRooms, ['room-Torre HU', 'room-UX']);
  });
});
