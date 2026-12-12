-- Per-phone key: the phone that joined a queue spot or took a device is the only one
-- (besides the admin) that may leave/skip that spot or return that device.
-- Only a SHA-256 of the key is stored. A separate table so the board's SELECT * of
-- equipos_device / equipos_waitlist never carries it, and so this file can run twice.
-- kind 'waitlist': ref = equipos_waitlist.id; kind 'holder': ref = device_type.
CREATE TABLE IF NOT EXISTS equipos_device_keys (
  kind TEXT NOT NULL CHECK(kind IN ('waitlist', 'holder')),
  ref TEXT NOT NULL,
  key_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref)
);
