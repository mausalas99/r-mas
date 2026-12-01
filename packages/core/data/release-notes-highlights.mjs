/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_859 = [
  {
    title: 'Torre HU por equipo',
    body: 'La barra lateral agrupa a los pacientes <strong>por equipo</strong>. Entrega en un toque los pacientes del equipo postguardia.',
  },
  {
    title: 'Nube se recupera sola',
    body: 'Si la sala se borra o sales de ella en otro equipo, R+ <strong>vuelve a entrar</strong> a la sala del mes. Ya no se queda en «Reconectando». Si la nube está saturada, reintenta y te avisa en español.',
  },
  {
    title: 'Medicamentos más limpios',
    body: 'El campo de medicamentos <strong>se vacía al cambiar de paciente</strong>. Mejoras al pegar y al formato de la receta.',
  },
  {
    title: 'Historial de labs',
    body: 'En la vista por día, <strong>quitar una línea</strong> la quita de todos los sets del día.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_859;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.5.9': RELEASE_NOTES_859,
};
