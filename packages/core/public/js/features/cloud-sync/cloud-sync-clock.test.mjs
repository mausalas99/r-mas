/**
 * The app rewrites every op clock to toISOString form before a push, because the Worker
 * refuses any other shape (invalid_clock). A parseable clock keeps its instant; an
 * unparseable one is left alone (the Worker then reports it instead of it being guessed).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeOpClocks, toCanonicalOpClock } from './cloud-sync-clock.mjs';
import { createCloudSyncApi } from './api-client.mjs';
import { isCanonicalIsoClock } from '../../../../cloud/sync-worker/src/op-clock.js';

describe('toCanonicalOpClock', () => {
  it('keeps the same instant and produces what the Worker accepts', () => {
    const cases = [
      ['2026-08-05T12:00:00.000Z', '2026-08-05T12:00:00.000Z'],
      ['2026-08-05T12:00:00Z', '2026-08-05T12:00:00.000Z'],
      ['2026-08-05T14:00:00.000+02:00', '2026-08-05T12:00:00.000Z'],
      ['2026-08-05T06:30:00-05:00', '2026-08-05T11:30:00.000Z'],
      ['2026-08-05 12:00:00', '2026-08-05T12:00:00.000Z'], // SQLite datetime(): UTC without a zone
      [' 2026-08-05T12:00:00.001Z ', '2026-08-05T12:00:00.001Z'],
    ];
    for (const [input, want] of cases) {
      const got = toCanonicalOpClock(input);
      assert.equal(got, want, input);
      assert.equal(isCanonicalIsoClock(got), true, input);
    }
  });

  it('leaves unparseable or non-string values unchanged', () => {
    for (const v of ['t1', 'mañana', '', undefined, null, 5]) assert.equal(toCanonicalOpClock(v), v);
  });
});

describe('push canonicalizes clocks', () => {
  it('updatedAt on every op and deletedAt on tombstones are rewritten; other fields are not', () => {
    const ops = canonicalizeOpClocks([
      { path: 'entries/p1/note', value: { at: '2026-08-05T12:00:00Z' }, updatedAt: '2026-08-05T12:00:00Z', actorId: 'a' },
      { path: 'tombstones/p2', value: { deletedAt: '2026-08-05 13:00:00', registro: 'r' }, updatedAt: '2026-08-05 13:00:00', actorId: 'a' },
    ]);
    assert.deepEqual(ops, [
      { path: 'entries/p1/note', value: { at: '2026-08-05T12:00:00Z' }, updatedAt: '2026-08-05T12:00:00.000Z', actorId: 'a' },
      { path: 'tombstones/p2', value: { deletedAt: '2026-08-05T13:00:00.000Z', registro: 'r' }, updatedAt: '2026-08-05T13:00:00.000Z', actorId: 'a' },
    ]);
  });

  it('the request the api client sends carries canonical clocks', async () => {
    const prev = globalThis.fetch;
    let sent = null;
    globalThis.fetch = async (_url, init) => {
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ ok: true, applied: [], rejected: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    try {
      const api = createCloudSyncApi({ getBaseUrl: () => 'https://nube.test', getToken: () => '', getRoomDek: () => null });
      await api.push('room-x', { clientMutationId: 'm1', baseRevision: 0, ops: [{ path: 'entries/p1/note', value: {}, updatedAt: '2026-08-05T12:00:00Z', actorId: 'a' }] });
    } finally {
      globalThis.fetch = prev;
    }
    assert.equal(sent.ops[0].updatedAt, '2026-08-05T12:00:00.000Z');
  });
});
