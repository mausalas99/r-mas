#!/usr/bin/env node
/* global document */
/**
 * E2E: live module update. A signed renderer bundle is fetched, verified,
 * staged and switched on with a window reload; every bad bundle is refused
 * and leaves nothing behind. Driven through the real Electron main process
 * (runModuleUpdateCheck in packages/im/main.js) — no network.
 *
 * What is stubbed, and why:
 *   - The update feed. main.js fetches it with Electron net.fetch from
 *     UPDATE_WORKER_URL; the spec wraps net.fetch so that one URL prefix is
 *     answered from memory. Every other request (the app:// files) goes to the
 *     real net.fetch.
 *   - The trust root. main.js reads module-update-pubkey.pem on every check;
 *     the spec answers that one read with a throwaway test key, so it can sign
 *     bundles. The real key is never needed, and the file is never changed.
 *   - The check trigger. main.js polls only in a packaged app; the spec calls
 *     the 'check-for-module-update' IPC handler itself.
 *
 * Scenario (medium-hard on purpose):
 *   0. One patient in the census (data must survive the activation reload).
 *   1. Feed down → 'feed-unavailable'.
 *   2. Manifest signed by another key → 'bad-signature'.
 *   3. Signed manifest, but the zip's file was changed after signing →
 *      'file-hash-mismatch'.
 *   4. Signed and intact, but for core 99.x only → 'incompatible-core-version'.
 *   5. Signed, intact, compatible → accepted: pointer written, window reloads,
 *      the new bundle runs (its marker is live), the patient is still there.
 *   6. Same feed again → 'up-to-date'.
 *   7. Restart: at boot main.js re-verifies with the shipped key (no stub
 *      yet). The test-signed bundle fails it → pointer removed, the packaged
 *      bundle runs (fail closed).
 *
 * Ways it can go wrong (each one is a check below):
 *   - a refused bundle still writes files under userData/modules, writes the
 *     active pointer, or reloads the window
 *   - a refused bundle's code runs anyway
 *   - a good bundle is refused, or is staged but never served after reload
 *   - the activation reload loses the open census
 *   - a second check re-downloads the running version
 *   - a staged bundle that fails boot-time verification is still served
 *   - an uncaught page error
 *
 * Artifact: e2e-artifacts/module-update/<run-id>/ with report.json,
 * results.json (each case's IPC answer and disk state), and feed/<case>/
 * (manifest, signature, zip as served) plus trusted-pubkey.pem, so every
 * signature can be checked again offline.
 *
 *   npm run e2e:module-update
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { createRun, repoRoot, onboardLocalOnly, pasteAndSave, openPatient, until, waitForBoot, dismissLearnHub } from './harness.mjs';
import { fullLabs } from './some-fixtures.mjs';
import { buildModuleManifest, signModuleManifest } from '../../../shared-signing/lib/sign-module-bundle.mjs';
import { UPDATE_WORKER_URL } from '../../lib/update-feed.js';

const P = { exp: '7300001-1', name: 'DEMO MODULO VIVO', room: '601' };
const r = createRun('module-update');
const { check } = r;

const keyPair = () => crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const trusted = keyPair();
const attacker = keyPair();
fs.writeFileSync(path.join(r.artifactDir, 'trusted-pubkey.pem'), trusted.publicKey);

const realBundle = fs.readFileSync(path.join(repoRoot, 'packages/core/public/js/app.bundle.mjs'), 'utf8');
const marked = (mark) => `${realBundle}\n;globalThis.__E2E_MODULE_MARK = ${JSON.stringify(mark)};\n`;

/** One feed: manifest + signature + zip, saved under feed/<name>/ for the artifact. */
async function makeFeed(name, { version, signWith = trusted.privateKey, zipBody, minCoreVersion, maxCoreVersion, appVersion }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-e2e-mod-'));
  fs.writeFileSync(path.join(dir, 'app.bundle.mjs'), marked(version));
  const manifest = buildModuleManifest({
    packageName: 'r-plus-renderer', version, bundleDir: dir, relativeFilePaths: ['app.bundle.mjs'],
    minCoreVersion: minCoreVersion || appVersion, maxCoreVersion: maxCoreVersion || appVersion,
  });
  const signature = signModuleManifest(manifest, signWith);
  const zip = new JSZip();
  zip.file('app.bundle.mjs', zipBody ?? fs.readFileSync(path.join(dir, 'app.bundle.mjs')));
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });
  fs.rmSync(dir, { recursive: true, force: true });
  const out = path.join(r.artifactDir, 'feed', name);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'module-manifest.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(out, 'module-signature.txt'), signature);
  fs.writeFileSync(path.join(out, 'module-bundle.zip'), zipBuf);
  return {
    'module-manifest.json': Buffer.from(JSON.stringify(manifest)).toString('base64'),
    'module-signature.txt': Buffer.from(signature).toString('base64'),
    'module-bundle.zip': zipBuf.toString('base64'),
  };
}

/** Wrap net.fetch (feed only) and the pubkey read, in the main process. */
async function stubOutsideWorld(app, feedUrl, pubkey) {
  await app.evaluate(({ net }, cfg) => {
    const fs = process.mainModule.require('node:fs');
    globalThis.__e2eFeed = { files: {}, hits: [] };
    const realFetch = net.fetch.bind(net);
    net.fetch = async (input, init) => {
      const url = String(input && input.url ? input.url : input);
      if (!url.startsWith(cfg.feedUrl)) return realFetch(input, init);
      const name = url.slice(cfg.feedUrl.length);
      globalThis.__e2eFeed.hits.push(name);
      const b64 = globalThis.__e2eFeed.files[name];
      return b64 ? new Response(Buffer.from(b64, 'base64'), { status: 200 }) : new Response('not found', { status: 404 });
    };
    const realRead = fs.readFileSync;
    fs.readFileSync = function (p, ...rest) {
      if (String(p).endsWith('module-update-pubkey.pem')) return cfg.pubkey;
      return realRead.call(this, p, ...rest);
    };
  }, { feedUrl, pubkey });
}

const serve = (app, files) => app.evaluate((_e, f) => { globalThis.__e2eFeed.files = f; globalThis.__e2eFeed.hits = []; }, files);
const runCheck = (app) => app.evaluate(({ ipcMain }) => {
  const h = ipcMain._invokeHandlers && ipcMain._invokeHandlers.get('check-for-module-update');
  if (!h) throw new Error('check-for-module-update handler not reachable');
  return h({ sender: null });
});
const mark = (page) => page.evaluate(() => globalThis.__E2E_MODULE_MARK || null).catch(() => null);
const census = (page) => page.evaluate(() => [...document.querySelectorAll('.p-name')].filter((e) => e.getBoundingClientRect().width > 0).map((e) => e.getAttribute('title') || e.textContent));

function diskState(userData) {
  const modules = path.join(userData, 'modules');
  const pointerFile = path.join(userData, 'module-active-pointer.json');
  return {
    modules: fs.existsSync(modules) ? fs.readdirSync(modules) : [],
    pointer: fs.existsSync(pointerFile) ? JSON.parse(fs.readFileSync(pointerFile, 'utf8')) : null,
  };
}

const results = {};

await r.finish('Module update: signed accepted, bad refused', async () => {
  try {
    await scenario();
  } finally {
    fs.writeFileSync(path.join(r.artifactDir, 'results.json'), JSON.stringify(results, null, 2) + '\n');
  }
});

async function scenario() {
  let { app, page, pageErrors } = await r.launch();
  const userData = await app.evaluate(({ app: a }) => a.getPath('userData'));
  const appVersion = await app.evaluate(({ app: a }) => a.getVersion());
  await onboardLocalOnly(page);
  await pasteAndSave(page, fullLabs(P, 'Apr 02 2026 9:00AM'));
  await openPatient(page, P);
  check('setup: one patient in the census', (await census(page)).length === 1);
  check('setup: the packaged bundle runs (no marker)', (await mark(page)) === null);
  await stubOutsideWorld(app, UPDATE_WORKER_URL, trusted.publicKey);

  let reloads = 0;
  page.on('load', () => { reloads += 1; });

  /** Serve a feed, run the check, record the answer and what is on disk. */
  async function attempt(name, files) {
    await serve(app, files || {});
    const before = reloads;
    const res = await runCheck(app).catch((e) => ({ ok: false, reason: 'threw: ' + e.message }));
    await page.waitForTimeout(1500);
    const hits = await app.evaluate(() => globalThis.__e2eFeed.hits.slice());
    results[name] = { answer: res, hits, disk: diskState(userData), reloaded: reloads > before };
    return results[name];
  }

  const v = (n) => `${appVersion}-e2e.${n}`;

  // ── 1. Feed down ──────────────────────────────────────────────────────────
  let a = await attempt('1-feed-down', null);
  check('feed down → feed-unavailable', a.answer.reason === 'feed-unavailable', a.answer);

  // ── 2. Bad signature ──────────────────────────────────────────────────────
  a = await attempt('2-bad-signature', await makeFeed('2-bad-signature', { version: v(2), signWith: attacker.privateKey, appVersion }));
  check('another key\'s signature → bad-signature', a.answer.ok === false && a.answer.reason === 'bad-signature', a.answer);
  check('bad signature: the zip is never even downloaded', !a.hits.includes('module-bundle.zip'), a.hits);
  check('bad signature: nothing staged, no pointer, no reload', a.disk.modules.length === 0 && !a.disk.pointer && !a.reloaded, a);
  check('bad signature: its code does not run', (await mark(page)) === null);

  // ── 3. Zip changed after signing ─────────────────────────────────────────
  a = await attempt('3-tampered-zip', await makeFeed('3-tampered-zip', { version: v(3), zipBody: marked('TAMPERED'), appVersion }));
  check('zip changed after signing → file-hash-mismatch', a.answer.reason === 'file-hash-mismatch', a.answer);
  check('tampered zip: staging dir removed, no pointer, no reload', a.disk.modules.length === 0 && !a.disk.pointer && !a.reloaded, a);
  check('tampered zip: its code does not run', (await mark(page)) === null);

  // ── 4. Wrong core range ──────────────────────────────────────────────────
  a = await attempt('4-incompatible', await makeFeed('4-incompatible', { version: v(4), minCoreVersion: '99.0.0', maxCoreVersion: '99.9.9', appVersion }));
  check('bundle for core 99.x → incompatible-core-version', a.answer.reason === 'incompatible-core-version', a.answer);
  check('incompatible: staging dir removed, no pointer, no reload', a.disk.modules.length === 0 && !a.disk.pointer && !a.reloaded, a);

  // ── 5. Good bundle ───────────────────────────────────────────────────────
  const good = await makeFeed('5-good', { version: v(5), appVersion });
  a = await attempt('5-good', good);
  check('signed, intact, compatible → accepted', a.answer.ok === true && a.answer.version === v(5), a.answer);
  check('good: staged under userData/modules/<version>', a.disk.modules.length === 1 && a.disk.modules[0] === v(5), a.disk.modules);
  check('good: active pointer names that staging dir', !!a.disk.pointer && path.basename(a.disk.pointer.stagingDir) === v(5), a.disk.pointer);
  check('good: the window reloads', a.reloaded);
  await waitForBoot(page).catch(() => {});
  await dismissLearnHub(page);
  const live = await until(() => mark(page), 10000);
  await r.shot(page, 'module-live');
  check('good: the new bundle is the code running now', live === v(5), live);
  check('good: the census survives the activation reload', (await census(page)).some((t) => t.includes(P.exp)), await census(page));

  // ── 6. Same version again ─────────────────────────────────────────────────
  a = await attempt('6-same-again', good);
  check('same version again → up-to-date, no reload', a.answer.reason === 'up-to-date' && !a.reloaded, a.answer);
  check('up-to-date: the zip is not downloaded again', !a.hits.includes('module-bundle.zip'), a.hits);
  check('no page errors while updating', pageErrors.length === 0, pageErrors);
  await app.close();

  // ── 7. Restart: boot re-verifies with the shipped key ────────────────────
  ({ app, page, pageErrors } = await r.launch());
  await waitForBoot(page).catch(() => {});
  await dismissLearnHub(page);
  await page.locator('.p-name').first().waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
  const after = diskState(userData);
  results['7-restart'] = { disk: after, mark: await mark(page) };
  await r.shot(page, 'restarted');
  check('restart: a bundle the shipped key did not sign is not served', (await mark(page)) === null, results['7-restart']);
  check('restart: its active pointer is removed', !after.pointer, after);
  check('restart: the census is intact', (await census(page)).some((t) => t.includes(P.exp)));
  check('no page errors after restart', pageErrors.length === 0, pageErrors);
  await app.close();
}
