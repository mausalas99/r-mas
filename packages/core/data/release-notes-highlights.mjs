/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_863 = [
  {
    title: 'PIN del servicio en Nube',
    body: 'Un solo PIN para <strong>todas las computadoras</strong>, guardado en Nube. Se cambia en la app con el PIN actual. Las versiones anteriores ya no pueden enviar los ajustes de Servicio.',
  },
  {
    title: 'Equipos protegidos en sala con llave',
    body: 'La lista de equipos <strong>ya no se pisa</strong> con una copia sin cifrar. Si R+ rechaza un cambio, te dice que <strong>reinicies R+</strong>. Solo quien creó la sala crea su llave.',
  },
  {
    title: 'Rotación y cambio de mes',
    body: 'Al crear un equipo eliges <strong>este mes o el próximo</strong>. El día 1 cada quien pasa solo a su equipo nuevo y todos entran a la <strong>misma sala del mes</strong>.',
  },
  {
    title: 'Más seguridad para tus datos',
    body: 'Copia diaria cifrada <strong>dentro de R+</strong>, restauración más segura y confirmación al borrar varios en Administración.',
  },
  {
    title: 'Pantallas más claras',
    body: 'Ventanas con su ancho de siempre, <strong>Resumen en una sola pantalla</strong> y nombres cortos en la barra lateral.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_863;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.3': RELEASE_NOTES_863,
};
