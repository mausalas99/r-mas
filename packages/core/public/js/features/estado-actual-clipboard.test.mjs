import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estadoActualTextToClipboardPayload, eaGapWarning } from './estado-actual-clipboard.mjs';

test('copiar EA: los huecos ___ se avisan y no tiñen lo pegado', () => {
  var text = '**N:** FOUR ___/16 PUNTOS, ESTADO DE ALERTA ___\n\n**V:** FR **18 RPM**\n\n**NM:** DIETA ___';
  var p = estadoActualTextToClipboardPayload(text);
  assert.doesNotMatch(p.html, /background/);
  assert.equal(p.text.match(/___/g).length, 3);
  assert.equal(eaGapWarning(text), 'Faltan 3 datos (N, NM), marcados en naranja');
});

test('copiar EA: sin huecos no hay aviso', () => {
  assert.equal(eaGapWarning('**N:** FOUR 16/16'), '');
});
