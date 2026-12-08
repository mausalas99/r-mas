-- Ward list from R+ Ajustes › Servicio (PUT /api/equipos/v1/admin/rotaciones).
-- Seeded with the code list so validation does not change until R+ sends one.

CREATE TABLE IF NOT EXISTS equipos_rotaciones (
  name TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  position INTEGER NOT NULL
);

INSERT OR IGNORE INTO equipos_rotaciones (name, label, position) VALUES
  ('Sala 1', 'Sala 1', 0),
  ('Sala 2', 'Sala 2', 1),
  ('Sala E', 'Sala E', 2),
  ('Torre HU', 'Torre HU', 3),
  ('Área A/Pensionistas', 'Área A/Pensionistas', 4),
  ('Interconsultas', 'Interconsultas', 5),
  ('UX', 'UX', 6),
  ('Eme', 'Eme', 7);
