/**
 * Sala lista (owner 2026-12-28: a behaviour, not a screen): R+ asks the lab portal for
 * every patient of the ward by itself, once an hour while it is open. It never moves the
 * open patient, opens a window or asks for anything; without the hospital network it waits.
 */
export const LAST_KEY = 'rpc-ward-labs-last';
const HOUR = 60 * 60 * 1000;
const RETRY = 15 * 60 * 1000;
const TICK = 60 * 1000;

export const deps = {
  pull: async function () {
    await (await import('../../lazy-feature-routes.mjs')).ensureLabsLoaded();
    return (await import('../lab-repo-batch-import.mjs')).pullWardLabsInBackground();
  },
};

let retryAt = 0;
let running = false;

/** One look at the clock. @param {number} now @returns {Promise<boolean>} true when a pull was tried */
export async function tick(now) {
  if (running || now < retryAt) return false;
  if (now - Number(localStorage.getItem(LAST_KEY) || 0) < HOUR) return false;
  if (document.querySelector('.modal-backdrop.open, dialog[open]')) return false; // the user is in the middle of something
  running = true;
  retryAt = now + RETRY;
  try {
    if (await deps.pull()) localStorage.setItem(LAST_KEY, String(now));
  } catch (err) {
    console.error('[ward] labs auto', err);
  } finally {
    running = false;
  }
  return true;
}

export function startLabsAuto() {
  setInterval(function () { void tick(Date.now()); }, TICK);
}
