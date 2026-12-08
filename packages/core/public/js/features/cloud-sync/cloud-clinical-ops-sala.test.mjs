import { describe, it } from 'node:test';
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

const { syncClinicalOpsForSala } = await import('./cloud-clinical-ops-sala.mjs');
const { currentTurnKey } = await import('./ensure-turn-room.mjs');
// Local SQLCipher export, set after imports (modules check window at load). Without it the push stops at no_snapshot before any POST.
globalThis.window = {
  rplusDb: { dbClinicalOpsExport: async () => ({ ok: true, snapshot: { teams: [] } }) },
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
