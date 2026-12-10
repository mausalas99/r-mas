import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

// Bundle the module with stubs for its deps; the skeleton stub marks the host like the real one.
const dir = path.dirname(fileURLToPath(import.meta.url));
const stub = (re, contents) => ({
  name: re.source,
  setup: (b) => {
    b.onResolve({ filter: re }, (a) => ({ path: a.path, namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => (re.test(a.path) ? { contents, loader: 'js' } : null));
  },
});
const built = await esbuild.build({
  entryPoints: [path.join(dir, 'panel-equipo-embed.mjs')],
  bundle: true, write: false, format: 'esm', platform: 'node',
  external: ['*/clinical-onboarding.mjs', '*/clinical-onboarding-main.mjs', '*/teams-roster-panel.mjs'],
  plugins: [
    stub(/clinical-panel-host-view\.jsx$/, `export const drawPanelSkeleton = (h) => { h.skeleton = true; };`),
    stub(/clinical-panel-host\.mjs$/, `export const ensureClinicalPanelSession = () => new Promise(() => {});
      export const getClinicalTeamsPanelHost = () => null;
      export const setClinicalTeamsEmbedHost = () => {};
      export const setClinicalTeamsPanelError = () => {};`),
    stub(/teams-roster-form-delegation\.mjs$/, `export const wireClinicalTeamsFormDelegation = () => {};`),
  ],
});
globalThis.HTMLElement = class {};
const { mountEquipoTeamsPanel } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

test('mountEquipoTeamsPanel clears stale body before its first await, then draws the skeleton', async () => {
  const host = Object.assign(new HTMLElement(), {
    querySelector: () => null, closest: () => null,
    stale: true, replaceChildren() { this.stale = false; },
  });
  mountEquipoTeamsPanel(host); // not awaited: the old cards must never be readable
  assert.equal(host.stale, false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(host.skeleton, true);
});
