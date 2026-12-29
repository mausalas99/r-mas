import { mutationPruneCeiling } from './pull-strategy.js';
import { QUOTAS } from './quotas.js';
import { purgeWardArchive } from './ward-archive.js';

/**
 * Daily maintenance — expired sessions, stale D1 tombstones, old mutation tails,
 * admin PIN events over 30 days, rate-limiter failures over a day, archived stays an admin backed up.
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database }} env
 */
export async function runScheduledPurge(env) {
  const db = env.DB;
  if (!db) return { ok: false, reason: 'no_db' };

  const now = new Date().toISOString();
  const tombstoneCutoff = new Date(
    Date.now() - QUOTAS.tombstoneMaxAgeDays * 864e5
  ).toISOString();

  const sessionsResult = await db
    .prepare('DELETE FROM sessions WHERE expires_at <= ?')
    .bind(now)
    .run();

  const tombstonesResult = await db
    .prepare('DELETE FROM tombstones WHERE deleted_at < ?')
    .bind(tombstoneCutoff)
    .run();

  const adminPinEventsResult = await db
    .prepare('DELETE FROM admin_pin_events WHERE at < ?')
    .bind(new Date(Date.now() - 30 * 864e5).toISOString())
    .run();

  const authFailuresResult = await db
    .prepare('DELETE FROM auth_failures WHERE at < ?')
    .bind(new Date(Date.now() - 864e5).toISOString())
    .run();

  const { results: rooms } = await db.prepare('SELECT id, revision FROM rooms').all();
  let mutationsDeleted = 0;
  for (const row of rooms ?? []) {
    const ceiling = mutationPruneCeiling(Number(row.revision));
    if (ceiling <= 0) continue;
    const pruned = await db
      .prepare('DELETE FROM mutations WHERE room_id = ? AND revision <= ?')
      .bind(String(row.id), ceiling)
      .run();
    mutationsDeleted += Number(pruned.meta?.changes ?? 0);
  }

  // Last, and never fatal: the table may not exist yet (schema 020).
  const archiveEmptied = await purgeWardArchive(db).catch((err) => {
    console.error('[archive] purge', String(err?.message || err));
    return 0;
  });

  return {
    ok: true,
    archiveEmptied,
    sessionsDeleted: Number(sessionsResult.meta?.changes ?? 0),
    tombstonesDeleted: Number(tombstonesResult.meta?.changes ?? 0),
    mutationsDeleted,
    adminPinEventsDeleted: Number(adminPinEventsResult.meta?.changes ?? 0),
    authFailuresDeleted: Number(authFailuresResult.meta?.changes ?? 0),
  };
}
