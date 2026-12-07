import { describe, it, beforeEach } from 'node:test';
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

const { ensureTurnRoom, currentTurnKey } = await import('./ensure-turn-room.mjs');
const { handleLeaveRoom, joinRoomByCode } = await import('./panel-conexion-handlers.mjs');
const { getLeftTurnRoom, setLeftTurnRoom } = await import('./settings.mjs');

const SALA = 'Sala 1';

function turnDeps(calls, extra = {}) {
  return {
    api: {
      ensureTurn: async (body) => {
        calls.push(body.sala);
        return { room: { id: 'room-synthetic', code: 'ABC123', sala: SALA, turnKey: currentTurnKey() } };
      },
    },
    getSala: () => SALA,
    getToken: () => 'tok-synthetic',
    setCloudSyncRoomId: () => {},
    setCloudSyncRevision: () => {},
    ...extra,
  };
}

function leaveDeps() {
  return {
    getCloudSyncRoomId: () => 'room-synthetic',
    getCloudSyncRoomSnapshot: () => ({ id: 'room-synthetic', sala: SALA, turnKey: currentTurnKey() }),
    getApi: () => ({ leaveRoom: async () => ({ ok: true }) }),
    stopRuntime: () => {},
    toast: () => {},
    setCloudSyncRoomSnapshot: () => {},
    renderDisconnected: () => {},
  };
}

describe('«Salir de la sala» sticks', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('after leave, an automatic ensure-turn does not call the server', async () => {
    await handleLeaveRoom(leaveDeps());
    const left = getLeftTurnRoom();
    assert.equal(left.sala, SALA);
    assert.equal(left.turnKey, currentTurnKey());
    assert.equal(typeof left.leftAt, 'number');
    const calls = [];
    const room = await ensureTurnRoom(turnDeps(calls));
    assert.equal(room, null);
    assert.deepEqual(calls, []);
  });

  it('an explicit join by code clears the marker, then ensure-turn runs', async () => {
    await handleLeaveRoom(leaveDeps());
    await joinRoomByCode(
      {
        getApi: () => ({
          joinRoom: async () => ({ room: { id: 'room-synthetic', code: 'ABC123', sala: SALA } }),
          getRoomDek: async () => null,
        }),
        setCloudSyncRoomSnapshot: () => {},
        renderConnected: () => {},
        toast: () => {},
      },
      'ABC123'
    );
    assert.equal(getLeftTurnRoom(), null);
    const calls = [];
    await ensureTurnRoom(turnDeps(calls));
    assert.deepEqual(calls, [SALA]);
  });

  it('an explicit ensure-turn runs and clears the marker', async () => {
    await handleLeaveRoom(leaveDeps());
    const calls = [];
    await ensureTurnRoom(turnDeps(calls, { explicit: true }));
    assert.deepEqual(calls, [SALA]);
    assert.equal(getLeftTurnRoom(), null);
  });

  it('a different profile sala or a new month is not skipped, and drops the stale marker', async () => {
    setLeftTurnRoom({ sala: 'Sala 2', turnKey: currentTurnKey() });
    const calls = [];
    await ensureTurnRoom(turnDeps(calls));
    assert.deepEqual(calls, [SALA]);
    assert.equal(getLeftTurnRoom(), null);

    setLeftTurnRoom({ sala: SALA, turnKey: '2000-01', leftAt: Date.now() - 4 * 24 * 60 * 60 * 1000 });
    await ensureTurnRoom(turnDeps(calls));
    assert.deepEqual(calls, [SALA, SALA]);
    assert.equal(getLeftTurnRoom(), null);
  });

  it('a leave just before day 1 still holds for a few days into the new month', async () => {
    setLeftTurnRoom({ sala: SALA, turnKey: '2000-01', leftAt: Date.now() - 60 * 60 * 1000 });
    const calls = [];
    const room = await ensureTurnRoom(turnDeps(calls));
    assert.equal(room, null);
    assert.deepEqual(calls, []);
    assert.equal(getLeftTurnRoom().sala, SALA);
  });
});

describe('cachedTurnRoomSalas', () => {
  it('lists only rooms cached for the current turn', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const { cachedTurnRoomSalas, rememberSalaRoom } = await import('./cloud-clinical-ops-sala.mjs');
    const { setCloudSyncRoomSnapshot } = await import('./settings.mjs');
    setCloudSyncRoomSnapshot({ id: 'room-home', code: 'ABC123', sala: 'Sala 1', turnKey: '2026-10' });
    rememberSalaRoom('Sala 2', { id: 'room-s2', turnKey: '2026-10' });
    rememberSalaRoom('Torre HU', { id: 'room-old', turnKey: '2026-09' });
    assert.deepEqual(cachedTurnRoomSalas(), ['Sala 2']);
  });
});

describe('rejoin after not_member', () => {
  it('asks the server once per dead room id, then moves to the room it returns', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const settings = await import('./settings.mjs');
    const { clinicalSessionContext } = await import('../../clinical-access-runtime.mjs');
    clinicalSessionContext.user = { sala: SALA };
    settings.setCloudSyncUrl('https://sync.invalid');
    settings.setCloudSyncToken('tok-synthetic');
    settings.setCloudSyncRoomId('room-deleted');
    const urls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      urls.push(String(url));
      const room = { id: 'room-new', code: 'NEW123', sala: SALA, turnKey: currentTurnKey() };
      return new Response(JSON.stringify(String(url).includes('ensure-turn') ? { room } : {}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    try {
      const { rejoinTurnRoomAfterNotMember } = await import('./ensure-turn-room.mjs');
      const room = await rejoinTurnRoomAfterNotMember('room-deleted', () => {});
      assert.equal(room?.id, 'room-new');
      assert.equal(settings.getCloudSyncRoomId(), 'room-new');
      assert.equal(await rejoinTurnRoomAfterNotMember('room-deleted', () => {}), null);
      assert.equal(urls.filter((u) => u.includes('ensure-turn')).length, 1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('sala directory pull: dead cached room', () => {
  it('forgets a sala room that answers not_member and pulls this month\'s room', async () => {
    localStorage.clear();
    sessionStorage.clear();
    const settings = await import('./settings.mjs');
    settings.setCloudSyncUrl('https://sync.invalid');
    settings.setCloudSyncToken('tok-synthetic');
    settings.setCloudSyncRoomSnapshot({ id: 'room-home', code: 'ABC123', sala: SALA, turnKey: currentTurnKey() });
    const { rememberSalaRoom, getSalaRoomCache, pullClinicalOpsForSala } = await import('./cloud-clinical-ops-sala.mjs');
    rememberSalaRoom('Sala 2', { id: 'room-dead', turnKey: currentTurnKey() });
    // The pull hydrates teams and fires DOM events after it returns.
    globalThis.document ??= { dispatchEvent: () => true, getElementById: () => null, querySelector: () => null, querySelectorAll: () => [] };
    globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
    globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
    const urls = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      urls.push(u);
      const json = (body, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (u.includes('/rooms/room-dead/')) return json({ error: 'not_member' }, 403);
      if (u.includes('ensure-turn')) return json({ room: { id: 'room-s2', sala: 'Sala 2', turnKey: currentTurnKey() } });
      return json({ revision: 5, ops: [] });
    };
    try {
      const res = await pullClinicalOpsForSala('Sala 2', { since: 0 });
      assert.equal(res.ok, true);
      assert.equal(getSalaRoomCache('Sala 2').roomId, 'room-s2');
      assert.ok(urls.some((u) => u.includes('/rooms/room-s2/pull')));
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
