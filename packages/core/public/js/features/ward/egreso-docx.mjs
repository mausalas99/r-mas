/** A small Word file for the discharge summary, built from the data of egreso-model.mjs. */
import { xmlEsc } from './docx-formato.mjs';

var NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function para(text, bold, size) {
  var rpr = (bold ? '<w:b/>' : '') + (size ? '<w:sz w:val="' + size + '"/>' : '');
  return '<w:p><w:r>' + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xmlEsc(text) + '</w:t></w:r></w:p>';
}

function table(rows) {
  var cell = (t, bold) => '<w:tc><w:tcPr><w:tcBorders><w:bottom w:val="single" w:sz="4" w:color="BBBBBB"/></w:tcBorders></w:tcPr>' + para(t, bold) + '</w:tc>';
  var row = (r, bold) => '<w:tr>' + r.map((t) => cell(t, bold)).join('') + '</w:tr>';
  return '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/></w:tblPr>' + row(['', 'Ingreso', 'Máximo', 'Último'], true) + rows.map((r) => row(r, false)).join('') + '</w:tbl>';
}

/**
 * @param {ReturnType<import('./egreso-model.mjs').buildEgreso>} e
 * @returns {Promise<Uint8Array>}
 */
export async function egresoDocx(e) {
  var { default: JSZip } = await import('jszip');
  var body = para('Resumen clínico de egreso', true, 32) + e.head.map((h) => para(h)).join('')
    + e.sections.map((s) => para(s.title, true, 26) + (s.table && s.table.length ? table(s.table) : s.lines.map((l) => para(l)).join(''))).join('')
    + para('Cita de control', true, 26) + para(e.cita)
    + para('Borrador para revisar y firmar. Lo generó R+ con los datos de este paciente.');
  var zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + NS + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>');
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
