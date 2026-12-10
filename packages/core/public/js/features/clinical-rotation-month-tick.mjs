/**
 * Day-1 rotation tick (renderer side). At boot, whenever the Mexico City month changes
 * while the app is open, and on focus (throttled), asks main to:
 * promote next month's staged teams, move this device's user into their team for the
 * new month (leaving the old ones) and archive emptied old teams — see
 * lib/db/clinical-access-rotation-month.mjs. A change refreshes Mi rotación and is pushed
 * to Nube like any other team change.
 */
import { clinicalSessionContext, fetchClinicalTeamsFromDb } from '../clinical-access-runtime.mjs';
import { currentRotationMonth, rotationMonthNameEs } from '../../../lib/db/rotation-month.mjs';
import { notify } from '../toast-notify.mjs';

const CHECK_INTERVAL_MS = 60 * 1000;
const FOCUS_MIN_GAP_MS = 10 * 60 * 1000;

let wired = false;
let running = false;
let lastKey = '';
let lastRunAt = 0;

function dbApi() {
  if (typeof window === 'undefined') return null;
  return window.rplusDb || window.electronAPI || null;
}

/** «Nuevo mes: ya estás en tu equipo de enero.» @param {{ month?: string }} res */
export function rotationMonthMovedMessage(res) {
  const name = rotationMonthNameEs(String(res?.month || ''));
  return name ? `Nuevo mes: ya estás en tu equipo de ${name}.` : 'Nuevo mes: ya estás en tu equipo nuevo.';
}

async function publishSalas(salas) {
  try {
    const { publishClinicalTeamsAfterChange } = await import('./clinical-teams/teams-guardia-bridge.mjs');
    const list = Array.isArray(salas) && salas.length ? salas : [''];
    for (const sala of list) await publishClinicalTeamsAfterChange({ sala });
  } catch {
    /* publish optional: the next sync carries it */
  }
}

/** @param {object} res IPC result of db:rotation-month-tick */
async function applyTickResult(res) {
  if (!res?.changed) return;
  try {
    await fetchClinicalTeamsFromDb();
  } catch {
    /* optional */
  }
  const sala = String(clinicalSessionContext.user?.sala || '').trim();
  document.dispatchEvent(new CustomEvent('rpc-clinical-teams-changed', { detail: { force: true, sala } }));
  if (res.moved) notify(rotationMonthMovedMessage(res), 'success');
  await publishSalas(res.salas);
}

/**
 * Run the tick once for the signed-in user. `force` skips the «same user, same month» guard.
 * @param {{ force?: boolean }} [opts]
 */
export async function runRotationMonthTickNow(opts = {}) {
  const api = dbApi();
  if (!api || typeof api.dbRotationMonthTick !== 'function') return null;
  const userId = String(clinicalSessionContext.user?.user_id || '');
  if (!userId || running) return null;
  const key = `${userId}|${currentRotationMonth()}`;
  if (!opts.force && key === lastKey) return null;
  running = true;
  try {
    const res = await api.dbRotationMonthTick({ userId });
    lastKey = key;
    lastRunAt = Date.now();
    if (res && res.ok !== false) await applyTickResult(res);
    return res;
  } catch (err) {
    console.warn('[rotation month tick]', err);
    return null;
  } finally {
    running = false;
  }
}

/** Boot + month change (60 s check) + focus. Idempotent. */
export function wireRotationMonthTick() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  document.addEventListener('rpc-clinical-access-ready', () => void runRotationMonthTickNow());
  void runRotationMonthTickNow();
  setInterval(() => void runRotationMonthTickNow(), CHECK_INTERVAL_MS);
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', () => {
      // A membership that arrived by sync since the last run (e.g. joined from another device).
      void runRotationMonthTickNow({ force: Date.now() - lastRunAt > FOCUS_MIN_GAP_MS });
    });
  }
}
