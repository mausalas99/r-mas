/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_866 = [
  {
    title: 'Equipos al día para todos',
    body: 'Un equipo ya no se queda en <strong>«Próxima rotación»</strong> en una computadora cuando ya está activo en otra.',
  },
  {
    title: 'Actualizar labs del equipo',
    body: 'El aviso final dice <strong>cuántos pacientes</strong> quedaron por revisar. Si falla uno, los demás continúan.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_866;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.6': RELEASE_NOTES_866,
};
