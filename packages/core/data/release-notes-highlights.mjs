/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_862 = [
  {
    title: 'Filtro de Equipo estable',
    body: 'Con Nube sincronizando, la lista de Equipo ya <strong>no pierde tu elección</strong>. Solo cambia cuando cambian los equipos.',
  },
  {
    title: 'Nube se recupera sola',
    body: 'Si tu sala guardada se borró o la dejaste en otro equipo, R+ <strong>entra a la sala de este mes</strong> en vez de quedarse sin cambios.',
  },
  {
    title: 'Mi perfil sin sesión',
    body: 'Sin sesión de Nube, la tarjeta lo dice y ofrece <strong>Entrar a Nube</strong>.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_862;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.2': RELEASE_NOTES_862,
};
