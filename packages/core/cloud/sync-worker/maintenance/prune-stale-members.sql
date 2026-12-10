-- One-time cleanup, NOT a migration (kept out of schema/ so db:migrate:remote skips it).
-- Each user keeps one room: their active room if they belong to it, else the
-- most recently updated room they belong to. Plain-member rows elsewhere go.
-- Owner rows stay (precreate-month-rooms picks next month's owner from them).
--
-- Run after the sync Worker deploy, from cloud/sync-worker:
--    npx wrangler d1 execute rplus-sync --remote --file=./maintenance/prune-stale-members.sql

DELETE FROM room_members AS rm
WHERE rm.role = 'member'
  AND rm.room_id != COALESCE(
    (SELECT u.active_room_id FROM users u
       JOIN room_members m ON m.room_id = u.active_room_id AND m.user_id = u.id
      WHERE u.id = rm.user_id),
    (SELECT m2.room_id FROM room_members m2
       JOIN rooms r2 ON r2.id = m2.room_id
      WHERE m2.user_id = rm.user_id
      ORDER BY r2.updated_at DESC LIMIT 1)
  );
