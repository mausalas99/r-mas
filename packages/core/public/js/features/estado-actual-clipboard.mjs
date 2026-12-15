/** Portapapeles de Estado Actual: convierte texto con negritas markdown `**texto**`
 * en texto plano sin asteriscos + HTML con `<strong>`, para que apps como
 * Google Docs muestren negritas al pegar en vez de los asteriscos crudos.
 */
function escEaHtml_(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * `¿INESTABLE?` es alerta para el residente en pantalla; nunca sale por copiar.
 * @param {string} text
 */
export function stripEaReviewFlags(text) {
  return String(text == null ? '' : text).replace(/¿INESTABLE\?,?[ \t]*/g, '');
}

/**
 * @param {string} text texto con pares `**negrita**`
 * @returns {{ text: string, html: string }}
 */
export function estadoActualTextToClipboardPayload(text) {
  var t = stripEaReviewFlags(text);
  var html = t
    .split('\n')
    .map(function (line) {
      return escEaHtml_(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    })
    .join('<br>');
  return {
    text: t.replace(/\*\*(.+?)\*\*/g, '$1'),
    html: html,
  };
}

/**
 * Aviso de datos sin llenar (`___`) al copiar; '' si no falta nada.
 * @param {string} text
 */
export function eaGapWarning(text) {
  var count = 0;
  var lines = [];
  String(text == null ? '' : text)
    .split('\n')
    .forEach(function (line) {
      var gaps = line.split('___').length - 1;
      if (!gaps) return;
      count += gaps;
      var label = /^(?:\*\*)?([A-Z]+):/.exec(line);
      if (label && lines.indexOf(label[1]) < 0) lines.push(label[1]);
    });
  if (!count) return '';
  return (
    (count === 1 ? 'Falta 1 dato' : 'Faltan ' + count + ' datos') +
    (lines.length ? ' (' + lines.join(', ') + ')' : '') +
    (count === 1 ? ', marcado en naranja' : ', marcados en naranja')
  );
}
