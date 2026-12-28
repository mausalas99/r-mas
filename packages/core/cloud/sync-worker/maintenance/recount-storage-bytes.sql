-- One-time repair, NOT a migration (kept out of schema/ so db:migrate:remote skips it).
-- Sets each room's storage_bytes to the real size of its stored rows. Deletes of
-- a patient never took the lab bytes off the total before 2026-12-28.
-- Safe to run again.
--
-- Run after the sync Worker deploy, from cloud/sync-worker:
--    npx wrangler d1 execute rplus-sync --remote --file=./maintenance/recount-storage-bytes.sql

UPDATE rooms SET storage_bytes =
    COALESCE((SELECT SUM(length(ciphertext)) FROM room_state WHERE room_id = rooms.id), 0)
  + COALESCE((SELECT SUM(length(ciphertext)) FROM room_state_patients WHERE room_id = rooms.id), 0)
  + COALESCE((SELECT SUM(length(ciphertext)) FROM room_state_labs WHERE room_id = rooms.id), 0)
  + COALESCE((SELECT SUM(length(ciphertext)) FROM room_state_lab_sets WHERE room_id = rooms.id), 0);
