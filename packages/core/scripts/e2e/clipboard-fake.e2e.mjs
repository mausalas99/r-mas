/* global window, document, ClipboardItem */
/**
 * Fake clipboard (E2E_FAKE_CLIPBOARD=1): two app instances keep separate clipboards, the paste shortcut
 * becomes a real paste event, navigator.clipboard and the app's own copy path use the same store, an image
 * round-trips, and the OS clipboard is never touched. Synthetic text only.
 *
 *   node packages/core/scripts/e2e/clipboard-fake.e2e.mjs
 */
import { execFileSync } from 'node:child_process';
import { createRun, onboardLocalOnly, readClipboard } from './harness.mjs';

process.env.E2E_FAKE_CLIPBOARD = '1';
const r = createRun('clipboard-fake');
const { check } = r;
const osClip = () => (process.platform === 'darwin' ? execFileSync('pbpaste').toString() : '');

await r.finish('Fake clipboard: isolation, paste event, navigator.clipboard, image', async () => {
  const osBefore = osClip();
  const A = await r.launch({ profile: 'a' });
  const B = await r.launch({ profile: 'b' });
  await onboardLocalOnly(A.page);
  await onboardLocalOnly(B.page);
  const setMain = (x, t) => x.app.evaluate(({ clipboard }, s) => clipboard.writeText(s), t);
  const getMain = (x) => x.app.evaluate(({ clipboard }) => clipboard.readText());

  await setMain(A, 'texto-A');
  await setMain(B, 'texto-B');
  check('two instances keep their own text', (await getMain(A)) === 'texto-A' && (await getMain(B)) === 'texto-B', [await getMain(A), await getMain(B)]);
  check('navigator.clipboard.readText reads the same store', (await A.page.evaluate(() => navigator.clipboard.readText())) === 'texto-A');

  for (const [x, t] of [[A, 'texto-A'], [B, 'texto-B']]) {
    await x.page.evaluate(() => { window.__pasteEvents = 0; document.addEventListener('paste', () => { window.__pasteEvents += 1; }, true); });
    await x.page.locator('#patient-search').focus();
    await x.page.keyboard.press('ControlOrMeta+V');
    await x.page.waitForTimeout(300);
    check(`paste shortcut inserts that instance's text (${t})`, (await x.page.locator('#patient-search').inputValue()) === t, await x.page.locator('#patient-search').inputValue());
    check(`…through a real paste event (${t})`, (await x.page.evaluate(() => window.__pasteEvents)) === 1);
    await x.page.locator('#patient-search').fill('');
  }

  await A.page.evaluate(() => window.electronAPI.writeClipboardHtml('plano A2', '<b>A2</b>'));
  const clipA = await readClipboard(A.app);
  check('the app\'s own copy (IPC) reaches the store: text and html', clipA.text === 'plano A2' && /<b>A2<\/b>/.test(clipA.html), clipA);
  check('…and the other instance is untouched', (await getMain(B)) === 'texto-B');

  await A.page.evaluate(() => navigator.clipboard.writeText('nav A'));
  check('navigator.clipboard.writeText reaches main', (await getMain(A)) === 'nav A');

  const types = await A.page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 4;
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return (await navigator.clipboard.read()).flatMap((i) => i.types);
  });
  const mainTypes = await A.app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((i) => i.types));
  check('image round trip: page and main both see image/png', types.includes('image/png') && mainTypes.includes('image/png'), [types, mainTypes]);

  await A.app.evaluate(({ clipboard }) => clipboard.clear());
  check('clear empties the store', (await A.page.evaluate(() => navigator.clipboard.readText())) === '');
  check('the OS clipboard was never touched', osClip() === osBefore);
  check('no page errors', A.pageErrors.length === 0 && B.pageErrors.length === 0, [...A.pageErrors, ...B.pageErrors].slice(0, 5));
  await A.app.close();
  await B.app.close();
});
