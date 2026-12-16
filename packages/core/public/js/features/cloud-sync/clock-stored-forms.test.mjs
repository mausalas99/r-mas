/**
 * Row 1q clock risk: times COPIED from stored data (lab set, eventualidades, monitoreo,
 * Neumo studies, lanUpdatedAt, todo, tombstone) go through the real op builders and the
 * real api.push. The request body that leaves must carry only canonical clocks.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudSyncApi } from './api-client.mjs';
import {
  buildLabSidecarOpsForPatient,
  pushCloudLiveClinicalOps,
  pushCensusFieldsOp,
  mapBundleEnvelopeToOps,
} from './mutate-bridge-ops.mjs';
import { buildCloudTombstoneOp } from './outbox-tombstones.mjs';
import { applyOps, emptyState, isCanonicalIsoClock } from '../../../../cloud/sync-worker/src/lww.js';

const CANON = '2026-12-15T14:30:00.123Z';
/** Every shape a stored time can have: [label, value]. */
const FORMS = [
  ['canonical', CANON],
  ['no milliseconds', '2026-12-15T14:30:00Z'],
  ['one ms digit', '2026-12-15T14:30:00.1Z'],
  ['six ms digits', '2026-12-15T14:30:00.123456Z'],
  ['offset', '2026-12-15T08:30:00-06:00'],
  ['no seconds, with Z', '2026-12-15T14:30Z'],
  ['local, no zone', '2026-12-15T14:30:00'],
  ['SQLite datetime', '2026-12-15 14:30:00'],
  ['date only', '2026-12-15'],
  ['lowercase z', '2026-12-15T14:30:00.123z'],
  ['padded', `  ${CANON} `],
  ['Date#toString', new Date(CANON).toString()],
  ['epoch ms string', String(Date.parse(CANON))],
  ['epoch ms number', Date.parse(CANON)],
  ['DD/MM/YYYY (lab fecha)', '15/12/2026'],
  ['DD-MM-YYYY', '15-12-2026'],
];
const EMPTY_FORMS = [['empty', ''], ['spaces', '   '], ['undefined', undefined], ['null', null]];
const GARBAGE = [['text', 'ayer'], ['NaN string', 'NaN'], ['boolean', true]];

/** Send ops through the real client; return the ops the Worker would receive. */
async function send(ops) {
  const prev = globalThis.fetch;
  let sent = null;
  globalThis.fetch = async (_u, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ ok: true, applied: [], rejected: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const api = createCloudSyncApi({ getBaseUrl: () => 'https://nube.test', getToken: () => '', getRoomDek: () => null });
    await api.push('room-x', { clientMutationId: 'm1', baseRevision: 0, ops });
  } finally {
    globalThis.fetch = prev;
  }
  return sent.ops;
}

const SOURCES = {
  'lab set updatedAt': (v) => buildLabSidecarOpsForPatient('p1', [{ id: 's1', fecha: '15/12/2026', updatedAt: v }], { actorId: 'a', updatedAt: CANON }),
  'lab set, no updatedAt, fecha': (v) => buildLabSidecarOpsForPatient('p1', [{ id: 's1', fecha: v }], { actorId: 'a', updatedAt: CANON }),
  'lab set, id = epoch ms': (v) => buildLabSidecarOpsForPatient('p1', [{ id: String(v), fecha: '' }], { actorId: 'a', updatedAt: CANON }),
  'eventualidades updatedAt': (v) => { const o = []; pushCloudLiveClinicalOps(o, 'p1', { eventualidades: { entries: [], updatedAt: v } }, 'a'); return o; },
  'monitoreo estadoClinicoUpdatedAt': (v) => { const o = []; pushCloudLiveClinicalOps(o, 'p1', { monitoreo: { estadoClinicoUpdatedAt: v } }, 'a'); return o; },
  'monitoreo textoGuardado.savedAt': (v) => { const o = []; pushCloudLiveClinicalOps(o, 'p1', { monitoreo: { textoGuardado: { savedAt: v } } }, 'a'); return o; },
  'monitoreo historial.savedAt': (v) => { const o = []; pushCloudLiveClinicalOps(o, 'p1', { monitoreo: { historial: [{ savedAt: v }] } }, 'a'); return o; },
  'neumo study updatedAt': (v) => { const o = []; pushCloudLiveClinicalOps(o, 'p1', { neumoStudies: { espirometrias: [{ id: 'e1', updatedAt: v }] } }, 'a'); return o; },
  'patient lanUpdatedAt (fields)': (v) => { const o = []; pushCensusFieldsOp(o, 'p1', { id: 'p1', cuarto: '3', lanUpdatedAt: v }, 'a'); return o; },
  'patient lanUpdatedAt (live ops floor)': (v) => { const o = []; pushCloudLiveClinicalOps(o, 'p1', { lanUpdatedAt: v, eventualidades: { entries: [] } }, 'a'); return o; },
  'todo updatedAt': (v) => mapBundleEnvelopeToOps({ entries: [], todos: { p1: [{ id: 't1', text: 'x', updatedAt: v }] } }, { actorId: 'a', updatedAt: CANON }),
  'tombstone deletedAt/updatedAt': (v) => [buildCloudTombstoneOp('p1', { actorId: 'a', updatedAt: v })],
};

function opsCarryOnlyCanonical(ops) {
  for (const op of ops) {
    assert.equal(isCanonicalIsoClock(op.updatedAt), true, `${op.path} updatedAt=${JSON.stringify(op.updatedAt)}`);
    if (/^tombstones\//.test(op.path) && op.value?.deletedAt !== undefined) {
      assert.equal(isCanonicalIsoClock(op.value.deletedAt), true, `${op.path} deletedAt=${JSON.stringify(op.value.deletedAt)}`);
    }
  }
}

describe('stored time forms leave canonical (client send path)', () => {
  for (const [source, build] of Object.entries(SOURCES)) {
    describe(source, () => {
      for (const [label, value] of [...FORMS, ...EMPTY_FORMS]) {
        it(label, async () => {
          const ops = build(value);
          if (!ops.length) return; // the builder skips this form: nothing leaves, nothing refused
          opsCarryOnlyCanonical(await send(ops));
        });
      }
    });
  }
});

describe('what the Worker does with each form (after the client repair)', () => {
  it('every FORMS value that repairs is accepted; the rest are rejected as invalid_clock', async () => {
    for (const [label, value] of [...FORMS, ...EMPTY_FORMS, ...GARBAGE]) {
      const [op] = await send([{ path: 'entries/p1/note', value: { t: 1 }, updatedAt: value, actorId: 'a' }]);
      const out = applyOps(emptyState(), [op]);
      const ok = out.applied.length === 1;
      assert.equal(ok, isCanonicalIsoClock(op.updatedAt), label);
      if (!ok) assert.equal(out.rejected[0].reason, 'invalid_clock', label);
    }
  });
});
