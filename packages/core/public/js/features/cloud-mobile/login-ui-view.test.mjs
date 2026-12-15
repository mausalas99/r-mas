import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';
import { CLINICAL_LAN_USERNAME_HINT_HTML, CLINICAL_LAN_DISPLAY_NAME_HINT_HTML } from '../../clinical-settings.mjs';

const view = await loadJsx(import.meta.url, `import { LoginShell, LoadingShell } from './login-ui-view.jsx';
  export const shell = (mode, prefilled) => renderToString(<LoginShell mode={mode} prefilled={prefilled} />);
  export const loading = () => renderToString(<LoadingShell />);`);

test('the register hints say what the shared hint constants say', () => {
  const text = (h) => h.replace(/<[^>]+>/g, '');
  const html = view.shell('auth', '');
  assert.ok(text(html).includes(text(CLINICAL_LAN_USERNAME_HINT_HTML)));
  assert.ok(text(html).includes(text(CLINICAL_LAN_DISPLAY_NAME_HINT_HTML)));
  assert.ok(html.includes(CLINICAL_LAN_USERNAME_HINT_HTML));
});
