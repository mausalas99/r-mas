import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSomeTextFromImpresionHtml, impresionUrlFromSelectHtml } from './impresion-html.mjs';

// Synthetic markup only.
test('report page becomes plain lab text', () => {
  const html = '<style>td{}</style><script>var x=1;</script><!-- c --><table><tr><th>GASOMETRIA</th></tr><tr><td>PH</td><td>7.40</td></tr><tr><td>MIC</td><td><=2</td></tr></table>';
  assert.equal(extractSomeTextFromImpresionHtml(html), 'GASOMETRIA\nPH\t7.40\nMIC\t<=2');
});

test('report address comes from the pop-up script', () => {
  assert.equal(impresionUrlFromSelectHtml("window.open('Impresion.aspx?id=1')"), 'Impresion.aspx?id=1');
  assert.equal(impresionUrlFromSelectHtml(''), 'Impresion.aspx');
});
