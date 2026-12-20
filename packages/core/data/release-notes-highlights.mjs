/**
 * Curated in-app "what's new" highlights for the current release only (data
 * only). Onboarding covers history for new/returning users — this file is
 * not an archive, it exists to be overwritten wholesale on every bump.
 */

var RELEASE_NOTES_865 = [
  {
    title: 'Cada computadora con su usuario',
    body: 'Una computadora ya no puede quedar con el <strong>usuario de otra persona</strong> al sincronizar.',
  },
  {
    title: 'Expediente y diagnósticos a salvo',
    body: 'Una computadora sin la clave de la sala ya no <strong>borra el expediente</strong> ni los diagnósticos. Si faltan, R+ los <strong>repone solo</strong>.',
  },
  {
    title: 'Confirmar laboratorios',
    body: 'Si R+ no guarda un pegado, ahora dice <strong>qué expediente</strong> aparece en dos pacientes y <strong>qué hacer</strong>.',
  },
  {
    title: 'Pacientes en orden de cama',
    body: 'La lista se ordena <strong>sola por cama</strong>. Si arrastras una tarjeta, vuelve a ese orden con <strong>«Ordenar por cama»</strong>.',
  },
  {
    title: 'Torre HU: piso, cuarto y cama',
    body: 'Las tarjetas y Datos muestran <strong>Piso, Cuarto y Cama</strong> por separado.',
  },
];

export var RELEASE_NOTES_HIGHLIGHTS_DEFAULT = RELEASE_NOTES_865;

export var RELEASE_NOTES_HIGHLIGHTS = {
  '8.6.5': RELEASE_NOTES_865,
};
