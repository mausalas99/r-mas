import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const view = await loadJsx(import.meta.url, `import { PerfilSala, PerfilAccount, PerfilSignedOut } from './perfil-clinical-view.jsx';
  export const signedOut = () => renderToString(<PerfilSignedOut />);
  export const sala = (p) => renderToString(<PerfilSala {...p} />);
  export const account = (p) => renderToString(<PerfilAccount {...p} />);`);

// Markup buildPerfilSalaHtml / buildPerfilAccountHtml wrote before the port.
const OLD = createRequire(import.meta.url)('./perfil-clinical-view-old-html.json');

const salas = OLD.salas;

test('props builders: clock and collapse state decide open and hint', async () => {
  globalThis.localStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = v; } };
  const { perfilSalaProps } = await import('./teams-roster-panel-build.mjs');
  const day = (d) => new Date(2026, 10, d, 12);
  assert.equal(perfilSalaProps({ sala: '' }, day(12)).hint, 'pick');
  assert.equal(perfilSalaProps({ sala: salas[0] }, day(12)).hint, '');
  const first = perfilSalaProps({ sala: salas[0] }, day(1));
  assert.equal(first.hint, 'newMonth');
  assert.equal(first.open, true);
});

test('Signed out: account host offers the Nube login, not an empty card', () => {
  const html = view.signedOut();
  assert.match(html, /data-onclick="openNubeLogin"/);
  assert.match(html, /Entrar a Nube/);
});
