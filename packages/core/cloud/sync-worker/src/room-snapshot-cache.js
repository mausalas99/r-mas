/**
 * One full-room snapshot shared by every pull that needs one, held in the
 * room's Durable Object (one instance per room, so concurrent misses coalesce
 * into ONE D1 read). Several devices pulling `since=0` at once — old desktop
 * builds refreshing the team directory, fresh joins — each read and decrypted
 * every patient row and lab set; together they tripped D1's 10-second resource
 * limit and the writes in that window failed (2026-12-01).
 *
 * A slightly old snapshot is still correct: the response carries the revision
 * it was read at, and the client pulls the ops after it incrementally. So a
 * cached one is served while it is young and not too far behind.
 */

/** Serve a cached snapshot for at most this long. */
export const SNAPSHOT_CACHE_TTL_MS = 30_000;
/** ...and only while the room is at most this many revisions past it (well under PULL_REVISION_GAP). */
export const SNAPSHOT_CACHE_MAX_LAG = 40;

export class SnapshotCoalescer {
  /**
   * @param {{ load: (roomId: string) => Promise<{ revision: number, state: object }>, now?: () => number }} deps
   *   `load` must read the revision BEFORE the state, so the state is at least that new.
   */
  constructor({ load, now = Date.now }) {
    this.load = load;
    this.now = now;
    /** @type {{ revision: number, state: object, at: number } | null} */
    this.cached = null;
    /** @type {Promise<{ revision: number, state: object, at: number }> | null} */
    this.inflight = null;
  }

  /** @param {{ revision: number, at: number } | null} c @param {number} roomRevision */
  fresh(c, roomRevision) {
    if (!c) return false;
    // A snapshot newer than the caller's auth read is fine: its revision is real.
    return (
      roomRevision - c.revision <= SNAPSHOT_CACHE_MAX_LAG &&
      this.now() - c.at < SNAPSHOT_CACHE_TTL_MS
    );
  }

  /**
   * @param {string} roomId
   * @param {number} roomRevision the revision the caller's auth read saw
   * @returns {Promise<{ revision: number, state: object, hit: boolean }>}
   */
  async get(roomId, roomRevision) {
    if (this.fresh(this.cached, roomRevision)) {
      return { revision: this.cached.revision, state: this.cached.state, hit: true };
    }
    if (!this.inflight) {
      this.inflight = (async () => {
        try {
          const { revision, state } = await this.load(roomId);
          const entry = { revision: Number(revision) || 0, state, at: this.now() };
          this.cached = entry;
          return entry;
        } finally {
          this.inflight = null;
        }
      })();
    }
    // Joining a load that began a moment ago: still a valid snapshot at its own revision.
    const entry = await this.inflight;
    return { revision: entry.revision, state: entry.state, hit: false };
  }
}
