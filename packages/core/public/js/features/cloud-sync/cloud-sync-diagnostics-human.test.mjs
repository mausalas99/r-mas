import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildCloudDiagnosticsHumanView } from './cloud-sync-diagnostics-human.mjs';

describe('cloud-sync-diagnostics-human', () => {
  it('buildCloudDiagnosticsHumanView hides stale WS 1006 issue when sync is healthy on poll, but still flags the channel as down', () => {
    const view = buildCloudDiagnosticsHumanView({
      status: 'idle',
      online: true,
      tokenPresent: true,
      roomId: 'room-1',
      revision: 42,
      transport: 'poll',
      lastWsClose: '{"code":1006,"reason":""}',
      lastCycleOk: true,
      outbox: { count: 0, byKind: {} },
    });
    // A live room always wants a WS — sitting on poll means the channel is
    // down/reconnecting, so the overall verdict must not read as green.
    assert.equal(view.verdict.level, 'warn');
    assert.match(view.verdict.headline, /sin canal en vivo/i);
    const wsIssue = view.issues.find(function (item) {
      return item.title.includes('interrumpido');
    });
    assert.equal(wsIssue, undefined);
  });

  it('keeps the problem on screen while a retry runs after a failed cycle', () => {
    const view = buildCloudDiagnosticsHumanView({
      status: 'syncing',
      online: true,
      tokenPresent: true,
      roomId: 'room-1',
      transport: 'poll',
      lastCycleOk: false,
      lastErrors: [{ at: new Date().toISOString(), op: 'pull', message: 'net::ERR_CONNECTION_REFUSED' }],
      outbox: { count: 0, byKind: {} },
    });
    // A retry must not blink back to «Sincronizando…»: the fix steps would vanish.
    assert.equal(view.verdict.level, 'error');
  });

  /** A retry cycle on HTTP poll (status 'syncing'), with what the runtime knows about the WS. */
  const syncingView = (extra) => buildCloudDiagnosticsHumanView({
    status: 'syncing',
    online: true,
    tokenPresent: true,
    roomId: 'room-1',
    transport: 'poll',
    outbox: { count: 0, byKind: {} },
    ...extra,
  });

  it('keeps the live-channel warn on screen while a retry runs after the WS closed', () => {
    const view = syncingView({ lastWsClose: '{"code":1006,"reason":""}' });
    // Same warn as between cycles: «Reintentar ahora» and the steps stay, no blink to «Sincronizando…».
    assert.equal(view.verdict.level, 'warn');
    assert.match(view.verdict.headline, /sin canal en vivo/i);
  });

  it('a first sync with no problem (WS not open yet, never closed) is info', () => {
    assert.equal(syncingView({}).verdict.level, 'info');
  });

  it('a recorded error during a retry stays an error, even with the WS closed', () => {
    const view = syncingView({
      lastWsClose: '{"code":1006,"reason":""}',
      lastCycleOk: false,
      lastErrors: [{ at: new Date().toISOString(), op: 'pull', message: 'net::ERR_CONNECTION_REFUSED' }],
    });
    assert.equal(view.verdict.level, 'error');
  });

  it('a channel back on WS clears the warn: syncing is info', () => {
    const view = syncingView({ transport: 'ws', lastWsClose: '{"code":1006,"reason":""}' });
    assert.equal(view.verdict.level, 'info');
  });
});
