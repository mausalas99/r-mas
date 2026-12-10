import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { turnRolloverDue, rolloverBackoffMs, runTurnRolloverCheck, roomTurnKeyOf } from './turn-rollover.mjs';

// 2026-12-01 06:30 UTC = 00:30 in Mexico City: already December there.
const DEC1_MX = new Date('2026-12-01T06:30:00Z');
// 2026-12-01 05:30 UTC = 23:30 on Nov 30 in Mexico City: still November.
const NOV30_MX = new Date('2026-12-01T05:30:00Z');

describe('turnRolloverDue', () => {
  it('uses the Mexico City month, not UTC', () => {
    assert.equal(turnRolloverDue('2026-11', NOV30_MX), false);
    assert.equal(turnRolloverDue('2026-11', DEC1_MX), true);
  });
  it('never moves manual or unknown rooms, nor a room from the future', () => {
    assert.equal(turnRolloverDue('', DEC1_MX), false);
    assert.equal(turnRolloverDue(undefined, DEC1_MX), false);
    assert.equal(turnRolloverDue('2027-01', DEC1_MX), false);
  });
  it('reads the month from old snapshots without turnKey', () => {
    assert.equal(roomTurnKeyOf({ name: 'Sala 1 2026-11' }), '2026-11');
    assert.equal(roomTurnKeyOf({ turnKey: '2026-10', name: 'Sala 1 2026-11' }), '2026-10');
    assert.equal(roomTurnKeyOf({ name: 'Turno Sala 1' }), '');
  });
});

describe('rolloverBackoffMs', () => {
  it('doubles from 30 s up to 15 min', () => {
    assert.equal(rolloverBackoffMs(0), 0);
    assert.equal(rolloverBackoffMs(1), 30_000);
    assert.equal(rolloverBackoffMs(2), 60_000);
    assert.equal(rolloverBackoffMs(20), 15 * 60_000);
  });
});

function harness({ roomKey = '2026-11', ensureResult = 'move', now = DEC1_MX } = {}) {
  const calls = { ensure: 0, slept: [] };
  const box = { key: roomKey, now };
  const deps = {
    now: () => box.now,
    getRoomTurnKey: () => box.key,
    ensure: async () => {
      calls.ensure += 1;
      if (ensureResult === 'throw') throw new Error('503');
      if (ensureResult === 'null') return null;
      if (ensureResult === 'move') box.key = '2026-12';
      return { id: 'r' };
    },
    state: { inFlight: false, failures: 0, nextAt: 0 },
    random: () => 0.5,
    sleep: async (ms) => calls.slept.push(ms),
  };
  return { deps, calls, box };
}

describe('runTurnRolloverCheck', () => {
  it('does nothing while the room is this month', async () => {
    const { deps, calls } = harness({ roomKey: '2026-12' });
    assert.equal(await runTurnRolloverCheck(deps), 'not-due');
    assert.equal(calls.ensure, 0);
  });

  it('moves a Mac left open overnight, after a random delay', async () => {
    const { deps, calls } = harness();
    assert.equal(await runTurnRolloverCheck(deps), 'moved');
    assert.equal(calls.ensure, 1);
    assert.deepEqual(calls.slept, [45_000]);
  });

  it('backs off after a failure instead of retrying every minute', async () => {
    const { deps, calls, box } = harness({ ensureResult: 'throw' });
    assert.equal(await runTurnRolloverCheck(deps), 'failed');
    assert.equal(deps.state.failures, 1);
    box.now = new Date(DEC1_MX.getTime() + 10_000);
    assert.equal(await runTurnRolloverCheck(deps), 'waiting');
    assert.equal(calls.ensure, 1);
    box.now = new Date(DEC1_MX.getTime() + 31_000);
    assert.equal(await runTurnRolloverCheck(deps), 'failed');
    assert.equal(calls.ensure, 2);
    assert.equal(deps.state.nextAt, box.now.getTime() + 60_000);
  });

  it('a clock ahead of the server (same room back) backs off too', async () => {
    const { deps } = harness({ ensureResult: 'same' });
    assert.equal(await runTurnRolloverCheck(deps), 'same');
    assert.ok(deps.state.nextAt > DEC1_MX.getTime());
  });

  it('only one check runs at a time', async () => {
    const { deps } = harness();
    deps.state.inFlight = true;
    assert.equal(await runTurnRolloverCheck(deps), 'busy');
  });
});

describe('turnRoomBannerText', () => {
  it('names the month, sala and new code, and mentions the QR', async () => {
    const { turnRoomBannerText } = await import('./turn-rollover.mjs');
    const t = turnRoomBannerText({ code: 'ABC123', turnKey: '2027-01', sala: 'Sala 1' });
    assert.equal(t.title, 'Sala nube de enero 2027 · Sala 1: código ABC123');
    assert.match(t.body, /QR internos/);
    assert.equal(turnRoomBannerText({ turnKey: '2027-01' }), null);
  });
});

describe('followServerMovedHint', () => {
  it('asks ensure-turn once per target room, and again after a failure', async () => {
    const { followServerMovedHint } = await import('./turn-rollover.mjs');
    let n = 0;
    const ok = { ensure: async () => (++n, { id: 'r-new' }) };
    await followServerMovedHint('r-old', { roomId: 'r-new-1' }, ok);
    await followServerMovedHint('r-old', { roomId: 'r-new-1' }, ok);
    assert.equal(n, 1);
    const fail = { ensure: async () => (++n, null) };
    await followServerMovedHint('r-old', { roomId: 'r-new-2' }, fail);
    await followServerMovedHint('r-old', { roomId: 'r-new-2' }, fail);
    assert.equal(n, 3);
    assert.equal(await followServerMovedHint('r-old', null, ok), null);
  });
});

describe('syncCloudRuntimeNow', () => {
  it('is false with no runtime and never throws', async () => {
    const { syncCloudRuntimeNow } = await import('./sync-runtime.mjs');
    assert.equal(await syncCloudRuntimeNow(50), false);
  });
});

describe('finalSyncOnOldRoom', () => {
  it('blocks the move while the last sync on the old room failed', async () => {
    const { finalSyncOnOldRoom } = await import('./turn-rollover.mjs');
    await assert.rejects(finalSyncOnOldRoom({ hasCloudSyncRuntime: () => true, syncCloudRuntimeNow: async () => false }));
  });
  it('moves after a good sync, and with no runtime at all', async () => {
    const { finalSyncOnOldRoom } = await import('./turn-rollover.mjs');
    await finalSyncOnOldRoom({ hasCloudSyncRuntime: () => true, syncCloudRuntimeNow: async () => true });
    let called = false;
    await finalSyncOnOldRoom({ hasCloudSyncRuntime: () => false, syncCloudRuntimeNow: async () => (called = true) });
    assert.equal(called, false);
  });
  it('a failed final sync backs the rollover off, so it tries again later', async () => {
    const { finalSyncOnOldRoom } = await import('./turn-rollover.mjs');
    const state = { inFlight: false, failures: 0, nextAt: 0 };
    let ensured = 0;
    const out = await runTurnRolloverCheck({
      now: () => DEC1_MX,
      getRoomTurnKey: () => '2026-11',
      jitter: false,
      state,
      ensure: () =>
        finalSyncOnOldRoom({ hasCloudSyncRuntime: () => true, syncCloudRuntimeNow: async () => false }).then(() => (++ensured, { id: 'r' })),
    });
    assert.equal(out, 'failed');
    assert.equal(ensured, 0);
    assert.equal(state.failures, 1);
  });
});
