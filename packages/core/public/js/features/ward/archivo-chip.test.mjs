import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';
import { MODELS } from '../patient-dashboard/dashboard-view-models.mjs';

const view = await loadJsx(import.meta.url, `import { DashboardView, setDashboardDeps } from '../patient-dashboard/dashboard-view.jsx';
  import { isGlucometriaMarkedAltered, isVitalAltered } from '../estado-actual-ranges.mjs';
  import { isTodoOverdue } from '../../todos-due.mjs';
  import { serviceById, hueForService } from '../patient-dashboard/interconsult-catalog.mjs';
  import { packSoapCols } from '../patient-dashboard/ea-glance-model.mjs';
  import { clinicalPriorityRank } from '../../labs-critical-values.mjs';
  setDashboardDeps({ isVitalAltered, isGlucometriaMarkedAltered, isTodoOverdue, serviceById, hueForService, packSoapCols, clinicalPriorityRank });
  export const html = (m) => renderToString(<DashboardView model={m} now={new Date('2026-06-01T12:00:00')} />);`);

const withPrevio = (previo) => ({ ...MODELS.FULL, identity: { ...MODELS.FULL.identity, previo } });

test('chip «Internamiento previo» shows in R+ desktop only when the model has it', () => {
  globalThis.document = { getElementById: (id) => (id === 'ward-nav' ? {} : null) };
  try {
    const html = view.html(withPrevio({ count: 1, label: 'dic 2026' }));
    assert.match(html, /data-dash-action="previo"[^>]*>Internamiento previo · dic 2026/);
    assert.ok(!view.html(withPrevio(null)).includes('Internamiento previo'));
  } finally { delete globalThis.document; }
});
