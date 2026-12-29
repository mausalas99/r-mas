/**
 * Fill a user's own Word file: the original .docx is kept and only its {{tags}}
 * change, so letterhead and layout stay. Pure (jszip is loaded on demand).
 * The tag merge below mirrors lib/doc-generators/shared.js (main process, CommonJS,
 * not importable here); docx-formato.test.mjs checks that both give the same result.
 */
export var MAX_BYTES = 5 * 1024 * 1024;

var PART_RE = /^word\/(document|header\d*|footer\d*)\.xml$/;
export var TAG_RE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;
var RUN_RE = /(<w:t(?:\s[^>]*)?>)([^<]*)<\/w:t>/g;
// XML 1.0 forbids these; Word refuses the whole file when one is in a part.
// eslint-disable-next-line no-control-regex -- matching control chars is the point
var XML_INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;

export function xmlEsc(text) {
  return String(text == null ? '' : text).toWellFormed().replace(XML_INVALID, ' ')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Word splits typed text into runs, so «{{ed» + «ad}}» can be one tag. Move each tag whole into the run where it starts. */
export function mergeSplitTags(xml) {
  if (!xml.includes('{')) return xml;
  var runs = [...xml.matchAll(RUN_RE)];
  var text = runs.map((r) => r[2]);
  var groups = [];
  runs.forEach((r, i) => {
    var prev = runs[i - 1];
    var between = prev ? xml.slice(prev.index + prev[0].length, r.index) : '<w:p>';
    if (/<\/?w:p[\s>/]/.test(between)) groups.push([i]);
    else groups[groups.length - 1].push(i);
  });
  var moved = false;
  groups.forEach((group) => {
    var joined = group.map((i) => runs[i][2]).join('');
    if (!joined.includes('{{')) return;
    var owner = [];
    group.forEach((i, k) => { for (var j = 0; j < runs[i][2].length; j += 1) owner.push(k); });
    var split = false;
    for (var m of joined.matchAll(TAG_RE)) {
      var end = m.index + m[0].length;
      if (owner[end - 1] === owner[m.index]) continue;
      split = true;
      owner.fill(owner[m.index], m.index, end);
    }
    if (!split) return;
    moved = true;
    group.forEach((i) => { text[i] = ''; });
    for (var j = 0; j < joined.length; j += 1) text[group[owner[j]]] += joined[j];
  });
  if (!moved) return xml;
  var out = '';
  var last = 0;
  runs.forEach((r, i) => {
    if (text[i] === r[2]) return;
    var open = r[1];
    if (/^\s|\s$/.test(text[i]) && !open.includes('xml:space')) open = open.replace('<w:t', '<w:t xml:space="preserve"');
    out += xml.slice(last, r.index) + open + text[i] + '</w:t>';
    last = r.index + r[0].length;
  });
  return out + xml.slice(last);
}

/** Every {{tag}} in the runs of `xml` becomes its value (XML-safe, line breaks as <w:br/>). Tags with no value stay. */
export function fillTagsXml(xml, values) {
  return mergeSplitTags(xml).replace(RUN_RE, (run, open, text) => {
    if (!text.includes('{{')) return run;
    var done = text.replace(TAG_RE, (m, name) => (Object.hasOwn(values, name)
      ? xmlEsc(values[name]).replace(/\r?\n/g, '</w:t><w:br/><w:t xml:space="preserve">') : m));
    return (open.includes('xml:space') ? open : open.replace('<w:t', '<w:t xml:space="preserve"')) + done + '</w:t>';
  });
}

async function openZip(data) {
  var { default: JSZip } = await import('jszip');
  var zip;
  try { zip = await JSZip.loadAsync(data); } catch { throw new Error('Ese archivo no es un Word (.docx) válido.'); }
  if (!zip.files['word/document.xml'] || !zip.files['[Content_Types].xml']) throw new Error('Ese archivo no es un Word (.docx) válido.');
  var types = await zip.files['[Content_Types].xml'].async('string');
  if (Object.keys(zip.files).some((n) => /vbaProject|\.bin$/i.test(n)) || /macroEnabled/i.test(types)) {
    throw new Error('Ese Word tiene macros. R+ no abre archivos con macros. Guárdalo como .docx normal.');
  }
  return zip;
}

var unxml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/**
 * Tags and plain text of a .docx (body, tables, headers, footers).
 * Throws a Spanish message for a file that is not a real .docx or has macros.
 * @param {ArrayBuffer|Uint8Array} data
 * @returns {Promise<{ tags: string[], text: string }>} text = one line per paragraph of the body
 */
export async function readDocx(data) {
  var zip = await openZip(data);
  var tags = new Set();
  var text = '';
  for (var name of Object.keys(zip.files)) {
    if (!PART_RE.test(name)) continue;
    var xml = mergeSplitTags(await zip.files[name].async('string'));
    for (var m of xml.matchAll(TAG_RE)) tags.add(m[1]);
    if (name === 'word/document.xml') {
      text = [...xml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g)]
        .map((p) => unxml([...p[0].matchAll(RUN_RE)].map((r) => r[2]).join(''))).join('\n');
    }
  }
  return { tags: [...tags].sort(), text: text };
}

/**
 * The same file with every tag in `values` filled. Other files in the zip are copied as they are.
 * @returns {Promise<Uint8Array>}
 */
export async function fillDocx(data, values) {
  var zip = await openZip(data);
  for (var name of Object.keys(zip.files)) {
    if (!PART_RE.test(name)) continue;
    zip.file(name, fillTagsXml(await zip.files[name].async('string'), values));
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export function toB64(bytes) {
  var s = '';
  for (var i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(b64) {
  var s = atob(b64);
  var out = new Uint8Array(s.length);
  for (var i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}
