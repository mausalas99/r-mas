-- Archive of patients who left (R+ desktop, Servicio > Memoria), shared by the whole service.
-- The Worker never reads it: `summary` and `chart` are gzip + AES-GCM text made on the device.
-- One row per stay. A deleted row stays as an empty mark, so every device drops its copy.
CREATE TABLE IF NOT EXISTS ward_archive (
  id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  key_id TEXT NOT NULL,
  left_at INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  summary TEXT,
  chart TEXT,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ward_archive_seq ON ward_archive(seq);

-- Archive keys, each locked with the key of a room. A device that can open the room opens the
-- archive; it then locks the same keys for its next month room.
CREATE TABLE IF NOT EXISTS ward_archive_keys (
  key_id TEXT NOT NULL,
  room_id TEXT NOT NULL,
  ct TEXT NOT NULL,
  iv TEXT NOT NULL,
  PRIMARY KEY (key_id, room_id)
);

-- An admin downloaded the backup of every stay before `before` with a number up to `seq`:
-- only those may be erased, from `purge_at` on.
CREATE TABLE IF NOT EXISTS ward_archive_backups (
  before INTEGER PRIMARY KEY,
  seq INTEGER NOT NULL,
  purge_at INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  at TEXT NOT NULL
);
