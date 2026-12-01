import { DurableObject } from 'cloudflare:workers';
import { buildRevisionBroadcastMessage } from './room-sync-hub-message.js';
import { SnapshotCoalescer } from './room-snapshot-cache.js';
import { loadRoomState } from './sync.js';

/**
 * Per-room WebSocket hub — fans out revision hints (now optionally carrying the
 * applied ops themselves, see room-sync-hub-message.js) after HTTP push.
 */
export class RoomSyncHub extends DurableObject {
  /** @type {number} */
  lastRevision = 0;

  /** @type {SnapshotCoalescer | null} */
  snapshots = null;

  /**
   * RPC: full room snapshot, shared by concurrent / back-to-back pulls (see room-snapshot-cache.js).
   * @param {string} roomId @param {number} roomRevision
   */
  async fullSnapshot(roomId, roomRevision) {
    if (!this.snapshots) {
      const env = this.env;
      this.snapshots = new SnapshotCoalescer({
        load: async (id) => {
          // Revision first: the state read after it is at least that new.
          const row = await env.DB.prepare('SELECT revision FROM rooms WHERE id = ?').bind(id).first();
          const { state } = await loadRoomState(env, env.DB, id);
          return { revision: Number(row?.revision) || 0, state };
        },
      });
    }
    return this.snapshots.get(String(roomId), Number(roomRevision) || 0);
  }

  /**
   * @param {{ revision: number, at?: string, ops?: unknown[] }} payload
   */
  broadcastRevision(payload) {
    const msg = buildRevisionBroadcastMessage(payload);
    if (!msg) return;
    this.lastRevision = Math.max(this.lastRevision, msg.revision);
    const text = JSON.stringify(msg);
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(text);
      } catch {
        /* closed */
      }
    }
  }

  /** @param {Request} request */
  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/notify' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      this.broadcastRevision(body);
      return Response.json({ ok: true });
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const hinted = Number(
      request.headers.get('X-Room-Revision') || url.searchParams.get('revision') || 0
    );
    if (Number.isFinite(hinted) && hinted > 0) {
      this.lastRevision = Math.max(this.lastRevision, hinted);
    }

    server.send(
      JSON.stringify({
        type: 'hello',
        revision: this.lastRevision,
      })
    );

    return new Response(null, { status: 101, webSocket: client });
  }

  /** @param {WebSocket} _ws @param {string | ArrayBuffer} message */
  async webSocketMessage(_ws, message) {
    const text =
      typeof message === 'string' ? message : new TextDecoder().decode(message);
    try {
      const data = JSON.parse(text);
      if (data?.type === 'ping') {
        _ws.send(JSON.stringify({ type: 'pong' }));
      }
    } catch {
      /* ignore */
    }
  }
}
