/* global document */
/**
 * Helpers for the FAQ screenshots: launch the real R+ app on a throwaway
 * profile (through the e2e harness), mark the control to press with a red
 * frame + numbered badge, and save the shot to docs/faq/img/.
 *
 * Synthetic DEMO patients only, local Nube Worker only (never the real one).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const IMG_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../img');
fs.mkdirSync(IMG_DIR, { recursive: true });

export const log = [];

/**
 * marks: array of { loc: Locator, n?: number|string, pad?: number, label?: string }
 * Draws fixed overlays at each locator's box, takes the shot, removes them.
 */
export async function snap(page, name, marks = [], { clip = null, full = false, toasts = false, hover = false } = {}) {
  if (!toasts) {
    for (const b of await page.locator('.toast-close').all()) await b.dispatchEvent('click').catch(() => {});
  }
  if (!hover) await page.mouse.move(1100, 860).catch(() => {});
  await page.waitForTimeout(450);
  const boxes = [];
  for (const m of marks) {
    const loc = m.loc.first ? m.loc.first() : m.loc;
    const b = await loc.boundingBox().catch(() => null);
    if (!b) {
      log.push(`[${name}] mark not visible: ${m.n ?? ''} ${m.label ?? ''}`);
      continue;
    }
    boxes.push({ ...b, n: m.n ?? null, pad: m.pad ?? 5, label: m.label ?? null, color: m.color || '#e11d48' });
  }
  await page.evaluate((bs) => {
    for (const b of bs) {
      const d = document.createElement('div');
      d.className = 'faq-mark';
      Object.assign(d.style, {
        position: 'fixed', left: `${b.x - b.pad}px`, top: `${b.y - b.pad}px`,
        width: `${b.width + 2 * b.pad}px`, height: `${b.height + 2 * b.pad}px`,
        border: `3px solid ${b.color}`, borderRadius: '10px', zIndex: 2147483646,
        pointerEvents: 'none', boxShadow: `0 0 0 4px ${b.color}33`,
      });
      document.body.appendChild(d);
      if (b.n !== null || b.label) {
        const t = document.createElement('div');
        t.className = 'faq-mark';
        t.textContent = b.n !== null ? String(b.n) : '';
        if (b.label) t.textContent = (b.n !== null ? b.n + ' · ' : '') + b.label;
        const left = Math.max(4, b.x - b.pad - 12);
        const top = Math.max(4, b.y - b.pad - 14);
        Object.assign(t.style, {
          position: 'fixed', left: `${left}px`, top: `${top}px`, zIndex: 2147483647,
          background: b.color, color: '#fff', font: '700 14px/1 system-ui, sans-serif',
          minWidth: '24px', height: '24px', padding: '0 7px', borderRadius: '12px',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          pointerEvents: 'none', boxShadow: '0 1px 3px rgba(0,0,0,.35)', whiteSpace: 'nowrap',
        });
        document.body.appendChild(t);
      }
    }
  }, boxes);
  const file = path.join(IMG_DIR, `${name}.png`);
  await page.screenshot({ path: file, clip: clip || undefined, fullPage: full });
  await page.evaluate(() => document.querySelectorAll('.faq-mark').forEach((e) => e.remove()));
  log.push(`shot ${name}`);
  return file;
}

/** Run one block; a failure is logged with a crash shot and the run goes on. */
export async function step(page, name, fn) {
  try {
    await fn();
    console.log('OK   ', name);
  } catch (err) {
    const msg = String((err && err.stack) || err).split('\n').slice(0, 4).join(' | ');
    console.log('FAIL ', name, msg);
    log.push(`FAIL ${name}: ${msg}`);
    await page.screenshot({ path: path.join(IMG_DIR, `_fail-${name}.png`) }).catch(() => {});
    await recover(page);
  }
  // Never leave a dialog open for the next block.
  await recover(page);
}

async function recover(page) {
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape').catch(() => {});
  for (const name of ['Cancelar', 'Cerrar sin guardar', 'Cerrar']) {
    const b = page.getByRole('button', { name, exact: true }).locator('visible=true').first();
    if (await b.isVisible().catch(() => false)) await b.click({ timeout: 2000 }).catch(() => {});
  }
  await page.locator('#btn-connection-dropdown-close').click({ timeout: 1000 }).catch(() => {});
}

export async function sizeWindow(app, w = 1440, h = 900) {
  await app.evaluate(({ BrowserWindow }, [ww, hh]) => {
    const win = BrowserWindow.getAllWindows()[0];
    win.setContentSize(ww, hh);
    win.setPosition(0, 0);
  }, [w, h]);
}

export function writeLog() {
  fs.writeFileSync(path.join(IMG_DIR, '_log.txt'), log.join('\n') + '\n');
}
