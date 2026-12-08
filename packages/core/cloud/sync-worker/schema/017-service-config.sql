-- Ward list from Ajustes › Servicio (one JSON row). Read by sala-allowlist.js;
-- written by PUT /api/v1/admin/service-config. No row → the code seed list.

CREATE TABLE IF NOT EXISTS service_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  config TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
