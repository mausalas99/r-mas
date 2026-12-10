/* global window, document, Clipboard, ClipboardItem, ClipboardEvent, DataTransfer, FileReader */
/**
 * Fake clipboard for parallel E2E runs (E2E_FAKE_CLIPBOARD=1). Test harness only: the app is unchanged.
 * Each launched app instance gets its own in-memory clipboard, so two tours never see each other's text
 * and the OS clipboard (and the owner's) is never touched.
 *
 *   main process : the `clipboard` module is patched in place; the two clipboard IPC handlers write the store.
 *   renderer     : navigator.clipboard.* read/write the same store (Playwright binding), and Cmd/Ctrl+V becomes
 *                  a real cancelable `paste` event carrying a real DataTransfer, so the app's own paste
 *                  listeners run. If nothing cancels it, the text is inserted into the focused field.
 * Gap: native paste insertion is emulated with insertText, so HTML pasted into a contenteditable is plain text.
 * Run a tour by hand without the variable to use the real OS clipboard (paste-smart keeps it on purpose).
 */

/** Runs in every page of the app (main world). Must be self-contained. */
function pageScript() {
  if (window.__fakeClipInstalled) return;
  window.__fakeClipInstalled = true;
  const b64 = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.readAsDataURL(blob); });
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const def = (name, value) => Object.defineProperty(Clipboard.prototype, name, { value, configurable: true, writable: true });
  def('readText', async () => (await window.__fakeClip('read')).text);
  def('writeText', async (t) => { await window.__fakeClip('write', { text: String(t), html: '', png: '' }); });
  def('read', async () => {
    const s = await window.__fakeClip('read');
    const parts = {};
    if (s.text) parts['text/plain'] = new Blob([s.text], { type: 'text/plain' });
    if (s.html) parts['text/html'] = new Blob([s.html], { type: 'text/html' });
    if (s.png) parts['image/png'] = new Blob([unb64(s.png)], { type: 'image/png' });
    return Object.keys(parts).length ? [new ClipboardItem(parts)] : [];
  });
  def('write', async (items) => {
    const s = { text: '', html: '', png: '' };
    for (const item of items) {
      for (const type of item.types) {
        const blob = await item.getType(type);
        if (type === 'text/plain') s.text = await blob.text();
        else if (type === 'text/html') s.html = await blob.text();
        else if (type === 'image/png') s.png = await b64(blob);
      }
    }
    await window.__fakeClip('write', s);
  });
  document.addEventListener('keydown', async (ev) => {
    if (!(ev.metaKey || ev.ctrlKey) || ev.shiftKey || ev.altKey || String(ev.key).toLowerCase() !== 'v') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    const s = await window.__fakeClip('read');
    const dt = new DataTransfer();
    if (s.text) dt.setData('text/plain', s.text);
    if (s.html) dt.setData('text/html', s.html);
    const el = document.activeElement || document.body;
    const pe = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(pe);
    const editable = el.isContentEditable || /^(INPUT|TEXTAREA)$/.test(el.tagName);
    if (!pe.defaultPrevented && editable && s.text) document.execCommand('insertText', false, s.text);
  }, true);
}

/** Install on a launched Playwright ElectronApplication. Call once, right after `firstWindow()`. */
export async function installFakeClipboard(app, page) {
  await app.evaluate(({ clipboard, ipcMain, ClipboardItem }) => {
    const s = (globalThis.__fakeClipStore = { text: '', html: '', png: '' });
    const items = () => {
      const o = {};
      if (s.text) o['text/plain'] = s.text;
      if (s.html) o['text/html'] = s.html;
      if (s.png) o['image/png'] = new Blob([Buffer.from(s.png, 'base64')], { type: 'image/png' });
      return Object.keys(o).length ? [new ClipboardItem(o)] : [];
    };
    clipboard.readText = () => s.text;
    clipboard.writeText = (t) => { s.text = String(t == null ? '' : t); s.html = ''; s.png = ''; };
    clipboard.clear = () => { s.text = ''; s.html = ''; s.png = ''; };
    clipboard.read = async () => items();
    clipboard.write = async (list) => {
      s.text = ''; s.html = ''; s.png = '';
      for (const item of list) {
        for (const type of item.types) {
          const blob = await item.getType(type);
          if (type === 'text/plain') s.text = await blob.text();
          else if (type === 'text/html') s.html = await blob.text();
          else if (type === 'image/png') s.png = Buffer.from(await blob.arrayBuffer()).toString('base64');
        }
      }
    };
    ipcMain.removeHandler('clipboard-write-text');
    ipcMain.handle('clipboard-write-text', (_e, t) => { clipboard.writeText(t); return true; });
    ipcMain.removeHandler('clipboard-write-html');
    ipcMain.handle('clipboard-write-html', (_e, t, h) => { s.text = String(t == null ? '' : t); s.html = String(h == null ? '' : h); s.png = ''; return true; });
  });
  const ctx = app.context();
  await ctx.exposeBinding('__fakeClip', (_src, op, value) =>
    app.evaluate((_m, [o, v]) => {
      const s = globalThis.__fakeClipStore;
      if (o === 'write') Object.assign(s, v);
      return { ...s };
    }, [op, value]));
  await ctx.addInitScript(pageScript);
  await page.evaluate(pageScript);
}
