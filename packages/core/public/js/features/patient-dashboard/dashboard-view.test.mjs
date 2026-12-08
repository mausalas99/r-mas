import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadJsx } from '../preact-view-test-helpers.mjs';
import { sameHtml } from '../preact-html-compare.mjs';
import { MODELS } from './dashboard-view-models.mjs';

const view = await loadJsx(import.meta.url, `import { DashboardView, setDashboardDeps } from './dashboard-view.jsx';
  import { isGlucometriaMarkedAltered, isVitalAltered } from '../estado-actual-ranges.mjs';
  import { isTodoOverdue } from '../../todos-due.mjs';
  import { serviceById, hueForService } from './interconsult-catalog.mjs';
  import { packSoapCols } from './ea-glance-model.mjs';
  import { clinicalPriorityRank } from '../../labs-critical-values.mjs';
  setDashboardDeps({ isVitalAltered, isGlucometriaMarkedAltered, isTodoOverdue, serviceById, hueForService, packSoapCols, clinicalPriorityRank });
  import { MODELS } from './dashboard-view-models.mjs';
  export const html = (k) => renderToString(<DashboardView model={MODELS[k]} now={new Date('2026-06-01T12:00:00')} />);
  export const htmlModel = (m) => renderToString(<DashboardView model={m} now={new Date('2026-06-01T12:00:00')} />);`);

// Markup renderDashboardHtml wrote before the port (synthetic models in dashboard-view-models.mjs).
const OLD = createRequire(import.meta.url)('./dashboard-view-old-html.json');
const voids = (s) => s.replace(/<input([^>]*?)\/>/g, '<input$1>');
const entities = (s) => s.replace(/&#8593;/g, '↑').replace(/&#8595;/g, '↓').replace(/&#8594;/g, '→').replace(/&middot;/g, '·');

for (const key of Object.keys(OLD)) {
  test(`dashboard ${key} equals the old HTML`, () => {
    sameHtml(voids(view.html(key)), entities(OLD[key]), key);
  });
}

test('deferred labs card has no draws and no cultivos card', () => {
  const html = view.html('PENDING_LABS');
  assert.ok(html.includes('data-dash-labs'));
  assert.ok(!html.includes('day-draws'));
  assert.ok(!html.includes('cultivos-card'));
});

test('vitals tile: 24h time, no fake 00:00 turno time, I/O shows dash when empty', () => {
  const withAt = (at) => ({ ...MODELS.FULL, vitalsAt: at });
  const noon = view.htmlModel(withAt('2026-01-05T15:47:00'));
  assert.match(noon, /toma 15:47/);
  assert.ok(!/[ap]\.\s?m\./.test(noon));
  assert.ok(!view.htmlModel(withAt('2026-01-05T00:00:00')).includes('toma '));
  const noIo = view.htmlModel({ ...MODELS.FULL, vitals: { vitals: {}, glucometrias: [], io: { ing: null, egr: null } } });
  assert.match(noIo, /I\/O<\/small>|I\/O/);
  assert.ok(!/I\/O[^]{0,80}>0</.test(noIo));
});
