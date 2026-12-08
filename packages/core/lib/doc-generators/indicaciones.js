'use strict';

const { loadDocxTemplate, packDocxBuffer, upper, hasRun } = require('./shared.js');
const {
  fillIndicacionesTable,
  fillIndicacionesPatientFields,
} = require('./indicaciones-table-fill.js');
const {
  cellR0c0,
  cellR0c1,
  sectionXml,
} = require('./indicaciones-cells.js');

const ORIG_NOMBRE = ' SINTETICO DE PRUEBA UNO';
const ORIG_REGISTRO = '8100022-5';
const ORIG_EDAD = '68';
const ORIG_SEXO = 'F';
const ORIG_AREA = 'TRAUMATOLOGIA';
const ORIG_SERVICIO = 'MEDICINA INTERNA';
const ORIG_CUARTO = '419';
const ORIG_CAMA = ' 1';

/** Slots of the indicaciones header: named tag or old sample value. */
const INDICACIONES_TEMPLATE = {
  label: 'la plantilla de indicaciones',
  slots: [
    ['nombre', 'el nombre del paciente', ORIG_NOMBRE],
    ['registro', 'el registro', ORIG_REGISTRO],
    ['edad', 'la edad', ORIG_EDAD],
    ['sexo', 'el sexo', ORIG_SEXO],
    ['area', 'el área', ORIG_AREA],
    ['servicio', 'el servicio', ORIG_SERVICIO],
    ['cuarto', 'el cuarto', ORIG_CUARTO],
    ['cama', 'la cama', ORIG_CAMA],
  ].map(([tag, what, sample]) => ({ tag, what, sample, old: (x) => hasRun(x, sample) })),
};

/** `template`: a .docx buffer in place of the shipped template_indicaciones.docx. */
async function generateIndicacionesBuffer({ patient, indicaciones, template }) {
  patient = patient || {};
  indicaciones = indicaciones || {};

  const { names, files } = await loadDocxTemplate('template_indicaciones.docx', INDICACIONES_TEMPLATE, template);
  const servicio = upper(patient.servicio || 'MEDICINA INTERNA');

  let xml = files['word/document.xml'].toString('utf-8');
  xml = fillIndicacionesTable(xml, indicaciones, servicio);
  xml = fillIndicacionesPatientFields(xml, patient, servicio, {
    ORIG_NOMBRE,
    ORIG_REGISTRO,
    ORIG_EDAD,
    ORIG_SEXO,
    ORIG_AREA,
    ORIG_SERVICIO,
    ORIG_CUARTO,
    ORIG_CAMA,
  });

  files['word/document.xml'] = Buffer.from(xml, 'utf-8');
  return packDocxBuffer(files, names);
}

module.exports = {
  generateIndicacionesBuffer,
  INDICACIONES_TEMPLATE,
  cellR0c0,
  cellR0c1,
  sectionXml,
  ORIG_NOMBRE,
};
