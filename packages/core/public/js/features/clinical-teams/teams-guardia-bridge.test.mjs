import { test } from 'node:test';
import assert from 'node:assert/strict';

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), clear: () => m.clear() };
}
globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();
sessionStorage.setItem('rpc-cloud-sync-token', 'tok-synthetic');
sessionStorage.setItem('rpc-cloud-sync-room-id', 'room-synthetic');
globalThis.requestAnimationFrame ??= (cb) => setTimeout(cb, 0);
globalThis.document ??= {
  readyState: 'complete',
  dispatchEvent: () => true,
  addEventListener() {},
  removeEventListener() {},
  querySelector: () => null,
  querySelectorAll: () => [],
  getElementById: () => null,
};

const { currentTurnKey } = await import('../cloud-sync/ensure-turn-room.mjs');
const { publishClinicalTeamsToSync, publishClinicalTeamsAfterChange } = await import('./teams-guardia-bridge.mjs');

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Keyless desktop, a team in Sala 1; the Worker refuses the plain team list (sealed room). */
function keylessRefusedRoom() {
  globalThis.window = {
    rplusDb: {
      dbClinicalOpsExport: async () => ({ ok: true, snapshot: { teams: [{ team_id: 't-synth-1', sala: 'Sala 1' }] } }),
      dbClinicalOpsMerge: async () => ({ ok: true }),
    },
    dispatchEvent() {},
  };
  const posts = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.endsWith('/rooms/ensure-turn')) {
      return json({ room: { id: 'room-Sala 1', code: 'ABC123', sala: 'Sala 1', turnKey: currentTurnKey() } });
    }
    if (u.endsWith('/dek')) return json({ dek: null });
    if ((init.method || 'GET') === 'GET') return json({ revision: 3, scope: 'clinicalOps', state: { clinicalOps: { teams: [] } } });
    if (u.includes('/mutations')) {
      posts.push(u);
      return json({ error: 'room_key_required', message: 'La sala ahora está protegida.' }, 409);
    }
    return json({ ok: true });
  };
  return posts;
}

test('a refused team push resolves to not-published, never an uncaught rejection', async () => {
  const posts = keylessRefusedRoom();
  const res = await publishClinicalTeamsToSync();
  assert.ok(posts.length >= 1, 'the push was tried');
  assert.equal(res?.ok, false);
});

test('publishClinicalTeamsAfterChange: same refusal, the caller gets a result to show', async () => {
  keylessRefusedRoom();
  const res = await publishClinicalTeamsAfterChange({ sala: 'Sala 1' });
  assert.equal(res?.ok, false);
});
