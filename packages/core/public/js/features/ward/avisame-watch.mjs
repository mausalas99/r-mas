/**
 * Watches the «Avísame si…» rules. When a new lab or culture result meets a rule:
 * one toast, and marks on the patient's header button and list card.
 * The app redraws the header and the list, so the marks are put back when they change.
 */
import { getPatients } from '../../app-state.mjs';
import { onLabHistoryRevision } from '../../lab-history-cache.mjs';
import { loadDocs, docs, onDocs, putDoc, removeDoc } from './store.mjs';
import { KIND, newlyFired, firedText, doorState, dotPatients, orphanIds } from './avisame-model.mjs';

const DEBOUNCE_MS = 400;
let stopAll = null;

/** Fired rules whose save failed: kept here so the alert is not lost. id -> fired */
const unsaved = new Map();
/** Rules already toasted in this session. */
const toasted = new Set();
/** Set from outside: the toast by tests, the open patient by startAvisame. */
export const deps = { toast: showFired, activeId: () => '' };

/** Rules as the marks must show them (saved ones, with unsaved fired state on top). */
function current() {
  return docs(KIND).filter((d) => d.body).map((d) => (unsaved.has(d.id) ? { ...d, body: { ...d.body, fired: unsaved.get(d.id) } } : d));
}


/** Put the marks on what is on screen. Changes the DOM only when something differs. */
export function paint() {
  const bodies = current().map((d) => d.body);
  const id = String(deps.activeId() || '');
  const btn = document.querySelector('#patient-dashboard-mount [data-dash-action="avisame"]');
  if (btn && id) {
    const s = doorState(bodies.filter((r) => String(r.patientId) === id));
    if ((btn.dataset.aviso || '') !== s.attr) btn.dataset.aviso = s.attr;
    if (btn.textContent !== s.text) btn.textContent = s.text;
  }
  const dots = dotPatients(bodies);
  document.querySelectorAll('#patient-list .patient-card[data-patient-id]').forEach((card) => {
    const on = dots.has(card.dataset.patientId);
    if (card.classList.contains('wp-alerted') !== on) card.classList.toggle('wp-alerted', on);
  });
}

async function openPatient(patientId) {
  const [{ selectPatient }, { closePage }] = await Promise.all([import('../patients-select.mjs'), import('./pages.mjs')]);
  closePage();
  selectPatient(patientId);
  document.dispatchEvent(new Event('rpc:patient-open'));
}

async function showFired(rule, fired) {
  const p = getPatients().find((x) => String(x.id) === String(rule.patientId));
  const { showToast } = await import('../../ui-toast.mjs');
  showToast(firedText(rule, fired, p && p.cuarto), 'info', { action: { label: 'Abrir', onClick: () => { openPatient(rule.patientId).catch((err) => console.error('[ward] aviso open', err)); } } });
}

export async function check() {
  await loadDocs(KIND);
  const patients = getPatients() || [];
  // A rule of a patient who is gone is deleted. An empty list means the census is not loaded yet.
  if (patients.length) {
    for (const id of orphanIds(docs(KIND), patients.map((p) => p.id))) {
      unsaved.delete(id);
      await removeDoc(KIND, id).catch((err) => console.error('[ward] aviso orphan', err));
    }
  }
  const list = docs(KIND).filter((d) => d.body && !unsaved.has(d.id));
  if (list.some((d) => !d.body.fired)) {
    const facts = await import('./facts.mjs');
    // cultures are read only when a rule needs them
    const read = (pid) => ({ sets: facts.labSets(pid), get cultures() { return facts.cultures(pid); }, value: facts.value, dayOf: facts.dayOf });
    for (const { id, body, fired } of newlyFired(list, read)) {
      unsaved.set(id, fired); // shown at once; dropped only after it is saved
      if (!toasted.has(id)) { toasted.add(id); deps.toast(body, fired).catch((err) => console.error('[ward] aviso toast', err)); }
    }
  }
  for (const [id, fired] of [...unsaved]) {
    const d = docs(KIND).find((x) => x.id === id);
    if (!d) { unsaved.delete(id); continue; }
    try { await putDoc(KIND, id, { ...d.body, fired, seen: false }); unsaved.delete(id); } catch (err) { console.error('[ward] aviso save, will retry', err); }
  }
  paint();
}

/** For tests: forget what this session has shown. */
export function resetWatch() { unsaved.clear(); toasted.clear(); }

/** Start once. `getActiveId` gives the open patient. Returns a function that stops it. */
export function startAvisame(getActiveId) {
  if (stopAll) return stopAll;
  deps.activeId = getActiveId;
  let timer = 0;
  let running = Promise.resolve();
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { running = running.then(check).catch((err) => console.error('[ward] aviso check', err)); }, DEBOUNCE_MS);
  };
  let frame = 0;
  const soon = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; attach(); paint(); }); };
  const watched = {}; // selector -> element being observed
  const mo = new MutationObserver(soon);
  function attach() {
    for (const [sel, opts] of [['#patient-list', { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] }], ['#patient-dashboard-mount', { childList: true, subtree: true, characterData: true }]]) {
      const el = document.querySelector(sel);
      if (el && watched[sel] !== el) { watched[sel] = el; mo.observe(el, opts); }
    }
  }
  const stops = [
    onLabHistoryRevision(later),
    onDocs((k) => { if (k === KIND) soon(); }),
  ];
  const onOpen = () => { later(); soon(); };
  document.addEventListener('rpc:patient-open', onOpen);
  attach();
  later(); // after a restart: labs that arrived meanwhile
  stopAll = () => {
    stops.forEach((s) => s());
    document.removeEventListener('rpc:patient-open', onOpen);
    mo.disconnect();
    clearTimeout(timer);
    stopAll = null;
  };
  return stopAll;
}
