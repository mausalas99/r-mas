/** After copying Estado actual: orange mark on each on-screen box that still reads `___`. */
import { getEstadoActualTextForPatient } from './estado-actual-panel-clinico.mjs';

const field = (k) => '.ea-field:has([data-ea-ec="' + k + '"])';
const pills = (k) => '.ea-pills:has([data-ea-ec="' + k + '"])';
// Rows carry no key attribute; SysCard order in estado-actual-panel-snapshot-view.jsx fixes their place.
const vital = (card, n) => '.ea-sys-card--' + card + ' .ea-snapshot-row:nth-child(' + n + ')';
const io = (n) => '.ea-snapshot-io > :nth-child(' + n + ')';

/** What precedes the gap in the copied text → the box that fills it, and its short name. */
const GAP_BOXES = [
  [/FOUR ___/, field('four'), 'FOUR'],
  [/FOCALIZACIÓN ___/, pills('focal'), 'Focalización'],
  [/ORIENTADO EN ___/, pills('orient'), 'Orientación'],
  [/ALERTA ___/, pills('alerta'), 'Alerta'],
  [/\bFR ___/, vital('resp-lectura', 1), 'FR'],
  [/SATO2 ___/, vital('resp-lectura', 2), 'SatO₂'],
  [/\bTA (___|\d+\/___)/, vital('hemo', 1), 'TA'],
  [/\bFC ___/, vital('hemo', 2), 'FC'],
  [/TEMPERATURA ___/, vital('inf', 1), 'Temp'],
  [/DIETA ___/, field('dieta'), 'Dieta'],
  [/CALCULADA A ___/, field('kcalKg'), 'Kcal/kg'],
  [/___ KCAL\)/, field('kcal'), 'Kcal'],
  [/(INGRESOS|BALANCE) ___/, io(1), 'Ingresos'],
  [/(DIURESIS|BALANCE) ___/, io(2), 'Egresos'],
  [/EVACUACIONES ___/, io(3), 'Evacuaciones'],
];

// Team copy text carries `**bold**` markers ("FR **___ RPM**").
const gapsIn = (text) => {
  const plain = String(text).replace(/\*\*/g, '');
  return GAP_BOXES.filter(([re]) => re.test(plain));
};

/** @param {string} text copied Estado actual */
export function eaGapSelectors(text) {
  return gapsIn(text).map(([, selector]) => selector);
}

/** @param {string} text copied Estado actual */
export function eaGapLabels(text) {
  return gapsIn(text).map(([, , label]) => label);
}

const FLASH_MS = 8000;
let flashTimer = null;

/**
 * ⌘⇧C: each patient's row in the list shows what is missing, for a few seconds.
 * @param {Array<{ id: unknown, text: string }>} entries
 */
export function flashEaGapsInList(entries) {
  if (typeof document === 'undefined') return;
  const clear = () => document.querySelectorAll('.ea-gap-flash').forEach((el) => el.remove());
  clearTimeout(flashTimer);
  clear();
  const byId = new Map(entries.map((e) => [String(e.id), e.text]));
  document.querySelectorAll('.patient-card[data-patient-id]').forEach((card) => {
    const text = byId.get(card.getAttribute('data-patient-id'));
    const body = card.querySelector('.patient-card-body');
    if (!text || !body) return;
    const note = document.createElement('div');
    note.className = 'ea-gap-flash';
    note.textContent = 'Falta: ' + (eaGapLabels(text).join(', ') || 'datos');
    body.appendChild(note);
  });
  flashTimer = setTimeout(clear, FLASH_MS);
}

/** Patients whose Estado actual was copied with gaps; lives until R+ closes. */
const flagged = new Set();

export function flagEaGaps(patientId) {
  flagged.add(String(patientId));
}

/** Re-run after every repaint or edit, so a filled box loses its mark. */
export function paintEaGaps(patient, root) {
  const mount = root || (typeof document === 'undefined' ? null : document.getElementById('exp-pane-estado-actual'));
  if (!mount || !mount.querySelectorAll) return;
  mount.querySelectorAll('.ea-gap').forEach((el) => el.classList.remove('ea-gap'));
  if (!patient || !flagged.has(String(patient.id))) return;
  eaGapSelectors(getEstadoActualTextForPatient(patient)).forEach((selector) => {
    mount.querySelectorAll(selector).forEach((el) => el.classList.add('ea-gap'));
  });
}
