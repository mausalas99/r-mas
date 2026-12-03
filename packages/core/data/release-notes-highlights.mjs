/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_860 = [
  {
    title: 'Cloro en orina',
    body: 'Si el SOME reporta el cloro urinario como comentario de muestra, R+ lo pone en <strong>EU</strong>. Ya no aparece como Cl sérico en ESC.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_860;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.0': RELEASE_NOTES_860,
};
