-- Admin PIN of the service, checked by the Worker (docs/core/33-server-admin-pin.md).
-- One row (id = 1). Hash: PBKDF2-SHA256 hex, iterations stored per row.
CREATE TABLE IF NOT EXISTS admin_pin (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  version INTEGER NOT NULL,
  set_by TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Audit log and wrong-try counter. ok: 1 good, 0 wrong PIN (counted), 2 refused or blocked.
-- Never holds the PIN. Purged after 30 days (src/cron-purge.mjs).
CREATE TABLE IF NOT EXISTS admin_pin_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  user_id TEXT NOT NULL,
  action TEXT NOT NULL,
  ok INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_pin_events_user_at ON admin_pin_events (user_id, at);
