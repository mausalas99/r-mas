import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from './preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { SoapReplaceConfirm } from './soap-estado-view.jsx';
  const noop = () => {};
  export const confirm = () => renderToString(<SoapReplaceConfirm onCancel={noop} onReplace={noop} />);`);

test('replace-evolución dialog asks before replacing', () => {
  const html = view.confirm();
  assert.ok(html.includes('¿Reemplazar evolución?'));
  assert.ok(html.includes('Reemplazar'));
  assert.ok(html.includes('Cancelar'));
});

test('dialog keeps the ids soap-estado.mjs and the modal dismiss list read', () => {
  assert.match(view.confirm(), /id="soap-confirm-cancel-btn"/);
  // a button with its own light background keeps the theme's light text in dark: use the app's buttons
  assert.doesNotMatch(view.confirm(), /<button[^>]*background:/);
  assert.match(view.confirm(), /id="soap-confirm-replace-btn"/);
});

test('«Copiado ✓»: a copy marks the button that asked for it for 1.2 s, icon-only buttons stay', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const button = (text) => {
    const attrs = new Set();
    const el = { textContent: text, querySelector: () => null, insertAdjacentHTML: () => {}, setAttribute: (n) => attrs.add(n), removeAttribute: (n) => attrs.delete(n), has: (n) => attrs.has(n) };
    el.closest = () => el;
    return el;
  };
  const [copy, icon] = [button('Copiar'), button('  ')];
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => { delete globalThis.document; Object.defineProperty(globalThis, 'navigator', before); });
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true });
  const { copyToClipboardSafe } = await import('./soap-estado.mjs');
  for (const el of [copy, icon]) {
    globalThis.document = { activeElement: el };
    assert.equal(await copyToClipboardSafe('x'), true);
  }
  assert.equal(copy.has('data-copied'), true);
  assert.equal(icon.has('data-copied'), false);
  t.mock.timers.tick(1200);
  assert.equal(copy.has('data-copied'), false);
});
