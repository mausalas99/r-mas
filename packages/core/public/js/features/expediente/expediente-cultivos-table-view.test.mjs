import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

// One bundle, so the table module, the scenarios and the app state share the same instances.
const m = await loadJsx(import.meta.url, `
  import { SCENARIOS, prepare } from './expediente-cultivos-table-scenarios.mjs';
  import { buildCultivosModel } from './expediente-cultivos-table.mjs';
  import { CultivosTable } from './expediente-cultivos-table-view.jsx';
  export { SCENARIOS, prepare };
  export const html = (name) => {
    const s = prepare(name);
    if (!s.pid) return renderToString(<CultivosTable message="Selecciona un paciente." />);
    if (!s.rows.length) return renderToString(<CultivosTable message="No hay cultivos en el historial. Aparecen urocultivos, hemocultivos, tinción Gram y cultivos de catéter enviados desde Laboratorio." />);
    const model = buildCultivosModel(s.pid, s.rows, s.pending || [], !!s.refreshBusy);
    return renderToString(<CultivosTable model={model} />);
  };`);

// One test per scenario: its state decides which of the three views it must show.
for (const name of Object.keys(m.SCENARIOS)) {
  const s = m.prepare(name);
  test(`cultivos table ${name}`, () => {
    const html = m.html(name);
    if (!s.pid) return assert.match(html, /Selecciona un paciente\./);
    if (!s.rows.length) return assert.match(html, /No hay cultivos en el historial/);
    assert.match(html, /<table/);
    assert.doesNotMatch(html, /cultivos-cell-atb"><\/td>/);
  });
}
