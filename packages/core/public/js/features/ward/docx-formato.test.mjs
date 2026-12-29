import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import JSZip from 'jszip';
import { readDocx, fillDocx, mergeSplitTags, fillTagsXml, toB64, fromB64 } from './docx-formato.mjs';

var require = createRequire(import.meta.url);
var shared = require('../../../../lib/doc-generators/shared.js');

var CT = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
var W = (inner) => '<?xml version="1.0"?><w:document xmlns:w="w"><w:body>' + inner + '</w:body></w:document>';
var run = (t) => '<w:r><w:t>' + t + '</w:t></w:r>';

async function makeDocx({ extra = {}, body, header, footer } = {}) {
  var zip = new JSZip();
  zip.file('[Content_Types].xml', CT);
  zip.file('word/document.xml', body);
  if (header) zip.file('word/header1.xml', header);
  if (footer) zip.file('word/footer1.xml', footer);
  zip.file('word/media/logo.png', 'LOGO-BYTES');
  Object.entries(extra).forEach(([k, v]) => zip.file(k, v));
  return zip.generateAsync({ type: 'uint8array' });
}

var body = W(
  '<w:p>' + run('Paciente: {{nom') + '<w:proofErr w:type="spellStart"/>' + run('bre}} y {{ edad }}') + '</w:p>'
  + '<w:tbl><w:tr><w:tc><w:p>' + run('Dx: {{diag') + run('nostico}}') + '</w:p></w:tc></w:tr></w:tbl>'
  + '<w:p>' + run('Nota: {{motivo}}') + '</w:p>',
);

test('a tag split across runs in body and table is found, filled, and the file reopens', async () => {
  var src = await makeDocx({
    body,
    header: W('<w:p>' + run('Hospital {{ho') + run('spital}}') + '</w:p>'),
    footer: W('<w:p>' + run('{{medico}}') + '</w:p>'),
  });
  var info = await readDocx(src);
  assert.deepEqual(info.tags, ['diagnostico', 'edad', 'hospital', 'medico', 'motivo', 'nombre']);
  assert.match(info.text, /Paciente: \{\{nombre\}\} y \{\{ edad \}\}/);

  var out = await fillDocx(src, { nombre: 'DEMO <UNO> & "Dos" $&', edad: '50', diagnostico: 'DM2\nHTA', hospital: 'HG', medico: 'Dra. Demo' });
  var again = await readDocx(out);
  assert.deepEqual(again.tags, ['motivo'], 'only the tag without a value stays');
  var zip = await JSZip.loadAsync(out);
  var doc = await zip.files['word/document.xml'].async('string');
  assert.ok(doc.includes('DEMO &lt;UNO&gt; &amp; &quot;Dos&quot; $&amp;'), 'XML escaped, $ untouched');
  assert.ok(doc.includes('DM2</w:t><w:br/><w:t xml:space="preserve">HTA'), 'line break');
  assert.ok((await zip.files['word/header1.xml'].async('string')).includes('Hospital HG'));
  assert.ok((await zip.files['word/footer1.xml'].async('string')).includes('Dra. Demo'));
  assert.equal(await zip.files['word/media/logo.png'].async('string'), 'LOGO-BYTES', 'letterhead image kept');
});

test('merge gives the same XML as the main-process helper', () => {
  assert.equal(mergeSplitTags(body), shared.mergeSplitTags(body));
  var xml = '<w:p><w:r><w:t>{{a</w:t></w:r><w:r><w:t xml:space="preserve"> b}} </w:t></w:r></w:p>';
  assert.equal(mergeSplitTags(xml), shared.mergeSplitTags(xml));
  assert.equal(fillTagsXml('<w:p>' + run('x {{a}}') + '</w:p>', { a: '1' }), shared.fillTags('<w:p>' + run('x {{a}}') + '</w:p>', { a: '1' }, (v) => v).replace('<w:t>', '<w:t xml:space="preserve">'));
});

test('files that are not a real docx are refused with a clear message', async () => {
  await assert.rejects(readDocx(new TextEncoder().encode('hola')), /no es un Word/);
  var noDoc = new JSZip();
  noDoc.file('x.txt', 'a');
  await assert.rejects(readDocx(await noDoc.generateAsync({ type: 'uint8array' })), /no es un Word/);
  await assert.rejects(readDocx(await makeDocx({ body, extra: { 'word/vbaProject.bin': 'x' } })), /macros/);
});

test('base64 round trip', () => {
  var b = new Uint8Array(70000).map((_, i) => i % 251);
  assert.deepEqual(fromB64(toB64(b)), b);
});
