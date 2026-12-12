-- Failed auth attempts for the rate limiter (src/rate-limit.mjs). One row per failure per key.
-- Lives in D1, not isolate memory, so every Worker instance sees the same counts.
-- Purged after a day (src/cron-purge.mjs). Never holds a password, code or key.
CREATE TABLE IF NOT EXISTS auth_failures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_failures_key_at ON auth_failures (key, at);
