/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_861 = [
  {
    title: 'Pegar labs con filtro de Equipo',
    body: 'Si la barra lateral está filtrada a un Equipo, el paciente nuevo que sale de un pegado de labs entra a <strong>ese Equipo</strong>. Ya no desaparece de la lista.',
  },
  {
    title: 'Varios equipos por usuario',
    body: 'Ya no hay límite de equipos por grado. Asignar a alguien a otro equipo <strong>no lo saca</strong> de los demás.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_861;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.1': RELEASE_NOTES_861,
};
