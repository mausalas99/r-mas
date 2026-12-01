import { test } from 'node:test';
import assert from 'node:assert/strict';

// Torre census 2026-12-01: the Importar SOME box kept the last paste, and it got
// imported into the wrong patient. The box must open empty every time.
test('openMedRecetaPasteModal opens with an empty SOME box', async () => {
  var els = {
    'med-input': { value: 'PACIENTE ANTERIOR\tMEDICAMENTOS\tOMEPRAZOL', focus() {} },
    'med-receta-paste-modal': {
      classList: { add() {}, remove() {}, contains: () => false },
      removeAttribute() {},
      setAttribute() {},
      addEventListener() {},
    },
  };
  globalThis.document = {
    getElementById: (id) => els[id] || null,
    querySelectorAll: () => [],
    addEventListener() {},
    body: { classList: { add() {}, remove() {} } },
  };
  globalThis.requestAnimationFrame = () => {};
  const { rt } = await import('./medications-runtime-state.mjs');
  rt.getActiveId = () => 'p-synthetic-2';
  const { getMedRecetaByPatient } = await import('../app-state.mjs');
  getMedRecetaByPatient()['p-synthetic-2'] = { pasteRaw: 'PEGADO VIEJO\tMEDICAMENTOS', items: [] };
  const { openMedRecetaPasteModal } = await import('./medications-paste-modal.mjs');
  openMedRecetaPasteModal();
  assert.equal(els['med-input'].value, '');
});
