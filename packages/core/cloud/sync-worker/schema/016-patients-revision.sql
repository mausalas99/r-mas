-- Room revision that last wrote each patient row (schema 013). Lets a catch-up
-- snapshot pull (client more than PULL_REVISION_GAP behind) send only the
-- patients written after the client's `since`, plus those it lacks, instead
-- of reading and decrypting every patient of the room. Same pattern as 014.
-- Backfill = the room's revision now: a client behind today gets every
-- existing patient once, never misses one. Rows the old code writes between
-- this migration and the deploy keep 0, which the pull always sends.
ALTER TABLE room_state_patients ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
UPDATE room_state_patients
  SET revision = (SELECT revision FROM rooms WHERE rooms.id = room_state_patients.room_id);
CREATE INDEX idx_room_state_patients_revision ON room_state_patients (room_id, revision);
