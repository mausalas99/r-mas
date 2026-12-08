import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// patients-modal.mjs relabels the save button through #modal-save-btn
// («Buscar registros», «Guardar ubicación»). Without the id the button always
// read «Agregar Paciente», even when it searches by registro.
for (const rel of ['../../index.html', '../../partials/modals/root.html']) {
  test(`patient modal save button carries #modal-save-btn (${rel})`, () => {
    const html = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    const btn = html.match(/<button[^>]*data-onclick="savePatient"[^>]*>/);
    assert.ok(btn, 'savePatient button not found');
    assert.match(btn[0], /id="modal-save-btn"/);
  });
}
