import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { NubeDashboard } from './panel-cloud-diagnostics-view.jsx';
  export const dash = (v) => renderToString(<NubeDashboard view={v} />);`);

test('healthy Nube panel still shows the copy-report button', () => {
  const html = view.dash({ verdict: { level: 'ok', headline: 'Todo bien', subline: '' } });
  assert.match(html, /<button[^>]*data-cloud-diag-action="copy-report"[^>]*>Copiar informe técnico<\/button>/);
});
