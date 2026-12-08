'use strict';

const { esc, replaceT, upper, tagNames, fillTags } = require('./shared.js');
const { cellR0c0, cellR0c1, cellR1c0, cellR1c1 } = require('./indicaciones-cells.js');

function findFirstTable(xml) {
  const start = xml.indexOf('<w:tbl>');
  if (start === -1) return null;
  const end = xml.indexOf('</w:tbl>', start);
  if (end === -1) return null;
  return { tblXml: xml.slice(start, end + '</w:tbl>'.length), start, end: end + '</w:tbl>'.length };
}

function findRows(tblXml) {
  const rows = [];
  const re = /<w:tr[ >][\s\S]*?<\/w:tr>/g;
  let m;
  while ((m = re.exec(tblXml)) !== null) {
    rows.push(m[0]);
  }
  return rows;
}

function findCells(rowXml) {
  const cells = [];
  const re = /<w:tc>[\s\S]*?<\/w:tc>/g;
  let m;
  while ((m = re.exec(rowXml)) !== null) {
    cells.push(m[0]);
  }
  return cells;
}

function fillIndicacionesTable(xml, indicaciones, servicio) {
  const tbl = findFirstTable(xml);
  if (!tbl) {
    throw new Error('template_indicaciones.docx: tabla principal no encontrada');
  }

  const rows = findRows(tbl.tblXml);
  if (rows.length < 2) {
    throw new Error('template_indicaciones.docx: se esperaban al menos 2 filas');
  }

  const cellsR0 = findCells(rows[0]);
  const cellsR1 = findCells(rows[1]);
  if (cellsR0.length < 2 || cellsR1.length < 2) {
    throw new Error('template_indicaciones.docx: celdas incompletas');
  }

  const fecha = (indicaciones.fecha || '').replace(/\//g, '-');
  const hora = indicaciones.hora || '';
  const medicos = indicaciones.medicos || '';
  const otros = indicaciones.otros || [];

  let out = xml;
  out = out.replace(cellsR0[0], cellR0c0(fecha, hora));
  out = out.replace(cellsR0[1], cellR0c1(servicio));
  out = out.replace(cellsR1[0], cellR1c0(medicos));
  out = out.replace(cellsR1[1], cellR1c1(indicaciones, servicio, otros));
  return out;
}

function fillIndicacionesPatientFields(xml, patient, servicio, constants) {
  const nombre = upper(patient.nombre || '');
  const registro = patient.registro || '';
  const edad = String(patient.edad || '');
  const sexo = upper(patient.sexo || '');
  const area = upper(patient.area || '');
  const cuarto = patient.cuarto || '';
  const cama = patient.cama || '';

  // [tag, old sample, value at the sample, value at the tag]
  const slots = [
    ['nombre', constants.ORIG_NOMBRE, ` ${nombre}`, nombre],
    ['registro', constants.ORIG_REGISTRO, registro, registro],
    ['edad', constants.ORIG_EDAD, edad, edad],
    ['sexo', constants.ORIG_SEXO, sexo, sexo],
    ['area', constants.ORIG_AREA, area, area],
    ['servicio', constants.ORIG_SERVICIO, servicio, servicio],
    ['cuarto', constants.ORIG_CUARTO, cuarto, cuarto],
    ['cama', constants.ORIG_CAMA, ` ${cama}`, cama],
  ];
  // Mark every slot before writing any value: area "MEDICINA INTERNA" must
  // not be taken for the servicio anchor. A named tag wins over the sample.
  const tags = tagNames(xml);
  const marker = (i) => `\uE000${i}\uE001`;
  let out = xml;
  slots.forEach(([tag, orig], i) => {
    out = tags.has(tag) ? fillTags(out, { [tag]: '' }, () => marker(i)) : replaceT(out, orig, marker(i));
  });
  slots.forEach(([tag, , oldVal, tagVal], i) => {
    out = out.split(marker(i)).join(esc(tags.has(tag) ? tagVal : oldVal));
  });
  return out;
}

module.exports = {
  fillIndicacionesTable,
  fillIndicacionesPatientFields,
};
