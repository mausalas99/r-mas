/**
 * Shell keyboard shortcuts (⌘/Ctrl+digit tabs, ⌘K palette, work modes, etc.).
 */
import { toggleProfileSection, setWorkModeFromHeader } from './features/profile.mjs';
import {
  shellCloseSettingsDropdown,
  shellToggleSettingsDropdown,
  openCommandPaletteFromShell,
} from './app-shell-lazy-panels.mjs';
import {
  isExpedienteShortcutKey,
  runExpedienteShortcut,
} from './app-shell-expediente-shortcuts.mjs';
import {
  runTabDigitShortcut,
  runMedOutputTabShortcut,
  runMedTabShortcut,
  runAgendaWeekNavShortcut,
  runResumenHomeShortcut,
} from './app-shell-tab-shortcuts.mjs';
import { markTabShortcutsAdopted } from './keyboard-shortcuts-nudge.mjs';
import { copyTeamLabsForToday } from './features/patients-list/copy-team-labs.mjs';
import { copyTeamCultivos } from './features/patients-list/copy-team-cultivos.mjs';
import { copyTeamEstadoActualForToday } from './features/patients-list/copy-team-estado-actual.mjs';
import { patientsVisibleInSidebar, patientMatchesSearch } from './features/patients-scope.mjs';
import { getActiveInnerTab } from './features/expediente-navigation.mjs';
import { rt } from './features/app-tabs-runtime.mjs';
import { eaHasCopyableContent, copiarEstadoActualTexto } from './features/estado-actual-panel.mjs';
import { ensureLabsLoaded } from './lazy-feature-routes.mjs';
import { isAnyModalOpen } from './app-shell-modals.mjs';

var shellKeyboardWired = false;
var lastShellShortcutAt = 0;
var lastShellShortcutSig = '';

var CODE_TO_KEY = {
  Digit1: '1',
  Digit2: '2',
  Digit3: '3',
  Digit4: '4',
  Digit5: '5',
  Numpad1: '1',
  Numpad2: '2',
  Numpad3: '3',
  Numpad4: '4',
  Numpad5: '5',
  KeyE: 'e',
  KeyT: 't',
  KeyD: 'd',
  KeyM: 'm',
  KeyG: 'g',
  KeyI: 'i',
  KeyP: 'p',
  KeyS: 's',
  KeyK: 'k',
  KeyN: 'n',
  KeyC: 'c',
  Slash: '/',
  Comma: ',',
  BracketLeft: '[',
  BracketRight: ']',
  Enter: 'enter',
  NumpadEnter: 'enter',
};

/** Layout-safe: prefer e.code so ⌘1/⌘E/⌘T work when e.key is empty or dead. */
export function normalizeShellShortcutKey(e) {
  var code = e && e.code ? String(e.code) : '';
  if (CODE_TO_KEY[code]) return CODE_TO_KEY[code];
  return String((e && e.key) || '').toLowerCase();
}

var WORK_MODE_SHORTCUTS = {
  g: 'guardia',
  i: 'interconsulta',
  s: 'sala',
};

export const shellWorkModeShortcutMap = Object.freeze({ ...WORK_MODE_SHORTCUTS });

export function shellWorkModeForKey(key) {
  return WORK_MODE_SHORTCUTS[String(key || '').toLowerCase()] || null;
}

function shellShortcutFromTypingField(e) {
  var tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    (e.target && e.target.isContentEditable)
  );
}

/** Slash shortcut — layout-tolerant (⌘/ on US, ⌘⇧7 on some ES layouts). */
function isShellSlashShortcut(e, key) {
  if (key === '/' || key === '?') return true;
  var code = e && e.code ? String(e.code) : '';
  return code === 'Slash' || code === 'NumpadDivide';
}

function noteTabNavigationShortcutUsed() {
  markTabShortcutsAdopted();
}

function openShortcutsModalFromShortcut() {
  void import('./features/settings-help/shortcuts-modal.mjs').then(function (mod) {
    if (typeof mod.openShortcutsModal === 'function') mod.openShortcutsModal();
  }).catch(function () {});
}

/** ⌘/ or Ctrl+/ — show shortcuts cheat sheet (not bare ⌘ hold: conflicts with macOS ⌘Tab). */
function handleShellShortcutsSlashShortcut(e, key) {
  if (!isShellSlashShortcut(e, key)) return false;
  if (e.altKey) return false;
  e.preventDefault();
  openShortcutsModalFromShortcut();
  return true;
}

function handleShellSettingsCommaShortcut() {
  var bg = document.getElementById('settings-dropdown-backdrop');
  if (bg && bg.classList.contains('open')) shellCloseSettingsDropdown();
  else shellToggleSettingsDropdown();
}

/** @param {(msg: string, type?: string) => void} showToast */
function handleShellImportOverwriteShortcut(showToast) {
  window.__rpcPreferImportOverwrite = !window.__rpcPreferImportOverwrite;
  showToast(
    window.__rpcPreferImportOverwrite
      ? 'Importación: conflictos → sobrescribir (⌘⇧, o Ctrl+Shift+, de nuevo para apagar).'
      : 'Importación: conflictos → se preguntará en cada conflicto.',
    window.__rpcPreferImportOverwrite ? 'success' : 'info'
  );
}

function handleShellWorkModeShortcut(key) {
  var mode = shellWorkModeForKey(key);
  if (!mode) return false;
  setWorkModeFromHeader(mode);
  return true;
}

function handleShellPaletteShortcut(e, key) {
  if (key !== 'k' || e.shiftKey || e.altKey) return false;
  e.preventDefault();
  openCommandPaletteFromShell();
  return true;
}

/** @param {(msg: string, type?: string) => void} showToast */
function handleShellCopyTeamLabsShortcut(e, key, showToast) {
  if (key !== 'c' || !e.shiftKey || e.altKey) return false;
  e.preventDefault();
  // Same list the sidebar shows: census filters + search box.
  var visible = patientsVisibleInSidebar().filter(patientMatchesSearch);
  if (rt.getActiveAppTab() === 'nota' && getActiveInnerTab() === 'estadoActual') {
    copyTeamEstadoActualForToday(showToast, visible);
  } else if (getActiveInnerTab() === 'cult') {
    copyTeamCultivos(showToast, visible);
  } else {
    copyTeamLabsForToday(showToast, visible);
  }
  return true;
}

function handleShellProfileShortcut(e, key) {
  if (key !== 'p' || !e.shiftKey || e.altKey) return false;
  e.preventDefault();
  toggleProfileSection();
  return true;
}

function handleShellTabLetterShortcut(e, key) {
  if (e.shiftKey || e.altKey) return false;
  if (key === 'm') {
    e.preventDefault();
    noteTabNavigationShortcutUsed();
    runMedTabShortcut();
    return true;
  }
  return false;
}

function handleShellExpedienteShortcut(e, key) {
  if (e.shiftKey || e.altKey || !isExpedienteShortcutKey(key)) return false;
  e.preventDefault();
  noteTabNavigationShortcutUsed();
  runExpedienteShortcut(key);
  return true;
}

function handleShellNamedShortcut(e, key) {
  if (handleShellShortcutsSlashShortcut(e, key)) return true;
  if (handleShellPaletteShortcut(e, key)) return true;
  if (handleShellProfileShortcut(e, key)) return true;
  if (handleShellTabLetterShortcut(e, key)) return true;
  if (!e.shiftKey && !e.altKey && handleShellWorkModeShortcut(key)) {
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return handleShellExpedienteShortcut(e, key);
}

/** @param {(msg: string, type?: string) => void} showToast */
function handleShellCommaShortcut(e, showToast) {
  if (e.key !== ',') return false;
  if (shellShortcutFromTypingField(e)) return true;
  e.preventDefault();
  if (!e.shiftKey && !e.altKey) handleShellSettingsCommaShortcut();
  else if (e.shiftKey && !e.altKey) handleShellImportOverwriteShortcut(showToast);
  return true;
}

function handleShellDigitTabShortcut(e, key) {
  if (e.shiftKey || e.altKey) return false;
  if (key !== '1' && key !== '2' && key !== '3' && key !== '4' && key !== '5') return false;
  e.preventDefault();
  noteTabNavigationShortcutUsed();
  runTabDigitShortcut(key);
  return true;
}

function handleShellAgendaNavShortcut(e, key) {
  if (e.shiftKey || e.altKey) return false;
  if (key !== '[' && key !== ']') return false;
  e.preventDefault();
  noteTabNavigationShortcutUsed();
  runAgendaWeekNavShortcut(key === '[' ? -1 : 1);
  return true;
}

function handleShellMedOutputShortcut(e, key) {
  if (!e.shiftKey || e.altKey || key !== '3') return false;
  e.preventDefault();
  noteTabNavigationShortcutUsed();
  runMedOutputTabShortcut();
  return true;
}

function handleShellResumenHomeShortcut(e, key) {
  if (e.shiftKey || e.altKey) return false;
  if (key !== 'enter') return false;
  e.preventDefault();
  e.stopPropagation();
  noteTabNavigationShortcutUsed();
  runResumenHomeShortcut();
  return true;
}

/** @param {(msg: string, type?: string) => void} showToast */
function onShellModifierKeydown(e, showToast) {
  var key = normalizeShellShortcutKey(e);
  if (!key) return;
  // Shell shortcuts navigate the page behind; an open modal must be closed first.
  if (isAnyModalOpen()) return;

  var sig = key + ':' + (e.shiftKey ? '1' : '0');
  var now = Date.now();
  if (sig === lastShellShortcutSig && now - lastShellShortcutAt < 80) return;
  lastShellShortcutAt = now;
  lastShellShortcutSig = sig;

  if (handleShellResumenHomeShortcut(e, key)) return;
  if (handleShellMedOutputShortcut(e, key)) return;
  if (handleShellAgendaNavShortcut(e, key)) return;
  if (handleShellDigitTabShortcut(e, key)) return;
  if (handleShellCopyTeamLabsShortcut(e, key, showToast)) return;
  if (handleShellNamedShortcut(e, key)) return;
  handleShellCommaShortcut(e, showToast);
}

function payloadToKeyEvent(payload) {
  return {
    key: payload && payload.key,
    code: payload && payload.code,
    metaKey: true,
    ctrlKey: !!(payload && payload.control),
    shiftKey: !!(payload && payload.shift),
    altKey: !!(payload && payload.alt),
    preventDefault: function () {},
    stopPropagation: function () {},
    target: typeof document !== 'undefined' ? document.activeElement || document.body : {},
  };
}

/**
 * ⌘C with no selection and no focused field → copy the active patient's page.
 * Uses the `copy` event: the Electron Editar menu swallows the ⌘C keydown.
 */
function onShellCopyEvent(e) {
  if (isAnyModalOpen() || shellShortcutFromTypingField(e)) return;
  var sel = window.getSelection && window.getSelection();
  if (sel && !sel.isCollapsed) return;
  var tab = rt.getActiveAppTab();
  if (tab === 'nota' && getActiveInnerTab() === 'estadoActual') {
    e.preventDefault();
    if (eaHasCopyableContent()) void copiarEstadoActualTexto();
  } else if (tab === 'lab') {
    e.preventDefault();
    void ensureLabsLoaded().then(function (mod) {
      if (mod.labOutputHasCopyableContent()) mod.windowHandlers.copiarLabsAlPortapapeles();
    });
  }
}

/** @param {(msg: string, type?: string) => void} showToast */
export function initShellKeyboardShortcuts(showToast) {
  if (shellKeyboardWired) return;
  shellKeyboardWired = true;
  document.addEventListener(
    'keydown',
    function (e) {
      if (e.metaKey || e.ctrlKey) onShellModifierKeydown(e, showToast);
    },
    true
  );
  document.addEventListener('copy', onShellCopyEvent);
  var api = typeof window !== 'undefined' ? window.electronAPI : null;
  if (api && typeof api.onShellShortcut === 'function') {
    api.onShellShortcut(function (payload) {
      onShellModifierKeydown(payloadToKeyEvent(payload), showToast);
    });
  }
}

/**
 * While a modal panel is open, the app behind it (the top header and .app)
 * is inert: out of the tab order, hidden from screen readers, and no longer
 * read by axe's contrast check through the dimmed backdrop.
 *
 * Modals are body-level `.modal-backdrop` siblings of the app, so they are
 * never inside what goes inert. A «peek» backdrop keeps the app usable, and
 * a backdrop hidden by CSS (focus mode) blocks nothing, so both are skipped.
 */
const APP_SEL = 'body > header, body > .app';

let lastAppFocus = null;

function blockingModalOpen() {
  for (const el of document.querySelectorAll('body > .modal-backdrop.open')) {
    if (el.classList.contains('shortcuts-backdrop--peek')) continue;
    if (el.getClientRects().length) return true;
  }
  return false;
}

function sync() {
  const app = [...document.querySelectorAll(APP_SEL)];
  if (!app.length) return;
  const block = blockingModalOpen();
  // One writer for both: first-run setup also keeps the header inert (A-11).
  const setup = document.documentElement.classList.contains('clinical-onboarding-active');
  const want = (el) => block || (setup && el.matches('body > header'));
  if (app.every((el) => el.inert === want(el))) return;
  app.forEach((el) => { el.inert = want(el); });
  if (block) return;
  // Focus is still in the panel that just closed (or already fell to <body>),
  // and a close handler that refocused its opener in the same tick hit an
  // inert element: give focus back to where it was in the app.
  const active = document.activeElement;
  if (lastAppFocus?.isConnected && (!active || !active.closest(APP_SEL))) lastAppFocus.focus({ preventScroll: true });
}

export function initModalInert() {
  if (typeof document === 'undefined' || !document.body) return;
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t instanceof Element && !t.closest('[inert]') && t.closest(APP_SEL)) lastAppFocus = t;
  });
  const onBackdrop = new MutationObserver(sync);
  const watch = () => {
    for (const el of document.querySelectorAll('body > .modal-backdrop')) {
      onBackdrop.observe(el, { attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
    }
  };
  // Backdrops built on demand are appended to <body>; body classes (focus mode) can hide one.
  new MutationObserver(() => { watch(); sync(); })
    .observe(document.body, { childList: true, attributes: true, attributeFilter: ['class'] });
  watch();
  sync();
}
