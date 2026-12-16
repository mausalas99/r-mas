/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_864 = [
  {
    title: 'Equipos: guardar el perfil',
    body: 'Guardar <strong>«Mi perfil»</strong> ya no te saca de tus equipos. Solo se quita un equipo cuando <strong>cambias de sala</strong>.',
  },
  {
    title: 'Sin equipo',
    body: 'Si ya te quedaste sin equipo, entra a <strong>«Mi rotación»</strong> y pulsa <strong>«Unirme»</strong> una vez.',
  },
  {
    title: 'Cambios de equipo tardíos',
    body: 'Si la sala rechaza un cambio de equipo por llegar tarde, R+ lo <strong>vuelve a enviar solo</strong>.',
  },
  {
    title: 'Informe técnico siempre a la mano',
    body: '«Copiar informe técnico» está <strong>siempre visible</strong> en Herramientas de reparación.',
  },
  {
    title: 'Equipos: «Última» y «Editando ahora»',
    body: 'Cuenta las computadoras <strong>en línea</strong> y muestra <strong>«Editando ahora»</strong> si alguien guardó algo clínico en los últimos 15 minutos.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_864;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.4': RELEASE_NOTES_864,
};
