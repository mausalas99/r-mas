// Pain-point scan 2026-12-07, claim 10.1: a change is marked synced only when its
// mutation sits in the persistent outbox. Synthetic data only, IPC stubbed.
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { drainClinicalSyncProjector } from './clinical-repo-sync-drain.mjs';
import { configureCloudMutateBridge } from './features/cloud-sync/mutate-bridge.mjs';

const MUTATION = {
  clientMutationId: 'chg-scan-1',
  ops: [{ path: 'entries/sc-drain/note', value: { evolucion: 'DEMO' }, updatedAt: '2026-12-01T10:00:00.000Z' }],
};

/** Stub the IPC pair; `onProject` runs while the projector is awaited. */
function stubIpc(onProject) {
  const marked = [];
  globalThis.window = {
    electronAPI: {
      async dbClinicalProjectUnsynced() {
        onProject?.();
        return { ok: true, mutations: [MUTATION], skipIds: [] };
      },
      async dbClinicalMarkSynced({ changeIds }) {
        marked.push(...changeIds);
        return { ok: true, marked: changeIds.length };
      },
    },
  };
  return marked;
}

describe('scan 2026-12-07: clinical sync drain (10.1)', () => {
  afterEach(() => {
    configureCloudMutateBridge(null);
    delete globalThis.window;
  });

  it('10.1 a mutation is in the outbox before its change is marked synced', async () => {
    const saved = [];
    const marked = stubIpc();
    configureCloudMutateBridge({
      outbox: { enqueue: (row) => saved.push({ id: row.clientMutationId, markedBefore: marked.length }) },
      getRevision: () => 1,
      flush: async () => {},
    });
    const res = await drainClinicalSyncProjector();
    assert.equal(res.ok, true);
    assert.deepEqual(marked, ['chg-scan-1']);
    assert.deepEqual(saved, [{ id: 'chg-scan-1', markedBefore: 0 }]);
  });

  it('10.1 outbox gone during the drain: the change is not marked synced', { todo: '10.1 claim true only on this race: enqueue returns silently, mark still runs' }, async () => {
    const marked = stubIpc(() => configureCloudMutateBridge({ getRevision: () => 1 }));
    configureCloudMutateBridge({ outbox: { enqueue() {} }, getRevision: () => 1, flush: async () => {} });
    await drainClinicalSyncProjector();
    assert.deepEqual(marked, []);
  });
});
