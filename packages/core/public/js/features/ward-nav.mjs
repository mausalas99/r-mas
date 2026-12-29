/**
 * Navigation D (owner pick 2026-12-28): the top bar is the open patient. Each
 * ward screen lives where its work is: Pedidos and Infecciones after the tabs of
 * Laboratorio, Agenda and Servicio as buttons beside Censo.
 *
 * #ward-nav has three looks (body[data-ward-row]), read from what is on screen:
 *   lab    Laboratorio is open: a line, then Pedidos, Infecciones after its tabs
 *   board  cards or Interconsulta board, no patient: Camas, Pedidos, Infecciones
 *   solo   Agenda or Servicio is open: the way back and its own name
 *
 * Only an app whose layout has #ward-nav gets it (R+ yes, HF and Neumo no).
 */
import { isMobileWeb } from '../mobile-web.mjs';
import { switchAppTab } from './app-tabs.mjs';
import { PAGES, closePage, currentPage, followPatient, openPage } from './ward/pages.mjs';
import { isInterconsultaModeActive, showInterconsultaBoardView } from './interconsulta-mode-chrome.mjs';

/** Beside Censo, always there. */
var WARD_BTNS = ['ward-agenda-btn', 'ward-servicio-btn'];
var LAB_PAGES = ['pedidos', 'infecciones'];

var TABS = { '': [], lab: LAB_PAGES, board: ['camas'].concat(LAB_PAGES) };

function wardLook(s, ward) {
  if (ward && LAB_PAGES.indexOf(ward) < 0) return 'solo';
  if (s.home || (s.icBoard && s.tab === 'nota')) return 'board';
  if (s.tab === 'lab') return 'lab';
  return ward ? 'solo' : '';
}

/**
 * What the row shows. Pure, so the rules are tested without a screen.
 * @param {{ tab: string, page?: string, normal: boolean, cards: boolean, home: boolean, icMode: boolean, icBoard: boolean }} s
 */
export function wardNavState(s) {
  var ward = s.normal ? s.page || (s.tab === 'agenda' ? 'agenda' : '') : '';
  var look = s.normal ? wardLook(s, ward) : '';
  var tabs = TABS[look] || [ward];
  // The patient list on screen already shows the beds.
  if (look === 'solo' && (s.cards || s.icMode)) tabs = ['camas', ward];
  return {
    ward: ward,
    look: look,
    tabs: tabs,
    active: ward || (look === 'board' ? 'camas' : ''),
    // Back to the open patient, unless the board is what is behind.
    back: look === 'solo' && !s.home && !s.icBoard,
  };
}

function readState() {
  var html = document.documentElement;
  var body = document.body;
  var active = document.querySelector('#app-main-tablist .app-tab[aria-selected="true"]');
  var page = currentPage();
  return wardNavState({
    page: page && PAGES[page].kind === 'ward' ? page : '',
    tab: active ? active.id.replace('apptab-', '') : '',
    normal: html.classList.contains('ui-density-normal'),
    cards: body.dataset.salaView === 'cards',
    home: body.dataset.salaHome === '1',
    icMode: isInterconsultaModeActive(),
    icBoard: html.classList.contains('ic-board-mode'),
  });
}

/** Close the page or Agenda: what was behind it shows again. */
function leaveWard() {
  closePage();
  if (readState().ward) switchAppTab('nota');
  queue();
}

/** Open one page over the main area. A patient page is about the open patient. */
function goPage(id) {
  if (PAGES[id].kind === 'patient') void openPage(id, { patientId: String(getActiveId() || '') });
  else void openPage(id);
  queue();
}

var getActiveId = function () { return ''; };
var queue = function () {};

var GO = {
  back: leaveWard,
  camas: function () {
    leaveWard();
    // Cards board: the button also carries data-sv-home, sala-view-variants.mjs opens it.
    if (isInterconsultaModeActive() && document.body.dataset.salaView !== 'cards') showInterconsultaBoardView();
  },
  agenda: function () { closePage(); switchAppTab('agenda'); },
};

function paint(row) {
  if (currentPage() && !document.documentElement.classList.contains('ui-density-normal')) closePage(); // Guardia has no pages
  var s = readState();
  if (s.ward) document.body.dataset.ward = s.ward;
  else delete document.body.dataset.ward;
  if (s.look) document.body.dataset.wardRow = s.look;
  else delete document.body.dataset.wardRow;
  row.hidden = !s.look;
  row.querySelector('[data-ward-go="back"]').hidden = !s.back;
  row.querySelectorAll('[role="tab"]').forEach(function (btn) {
    var id = btn.dataset.wardGo;
    btn.hidden = s.tabs.indexOf(id) < 0;
    btn.setAttribute('aria-selected', String(id === s.active));
    btn.tabIndex = id === (s.active || s.tabs[0]) ? 0 : -1;
  });
  WARD_BTNS.forEach(function (id) {
    var btn = document.getElementById(id);
    btn.setAttribute('aria-pressed', String(btn.dataset.wardGo === s.ward));
  });
}

/** ← → Home End between the visible tabs of the row. */
function onRowKey(row, ev) {
  var tabs = Array.prototype.filter.call(row.querySelectorAll('[role="tab"]'), function (b) { return !b.hidden; });
  var i = tabs.indexOf(document.activeElement);
  var to = { ArrowRight: i + 1, ArrowLeft: i - 1 + tabs.length, Home: 0, End: tabs.length - 1 }[ev.key];
  if (i < 0 || to === undefined) return;
  ev.preventDefault();
  var next = tabs[to % tabs.length];
  next.click();
  next.focus();
}

/** The area pill opens on hover (CSS): fold it after a pick, and never leave it open behind the pointer. */
function wireAreaHover(area) {
  area.querySelector('#app-main-tablist').addEventListener('click', function (ev) {
    if (ev.detail) area.classList.add('is-picked'); // a mouse pick, not a shortcut
  });
  area.addEventListener('pointerleave', function () {
    area.classList.remove('is-picked', 'is-open');
    area.querySelector('.topbar-area-btn').setAttribute('aria-expanded', 'false');
  });
}

/** @param {{ getActiveId: () => string|null }} rt */
export function mountWardNav(rt) {
  var row = document.getElementById('ward-nav');
  var nav = document.querySelector('.topbar-nav');
  var censo = document.getElementById('btn-export-censo-header');
  if (!row || !nav || !censo || isMobileWeb()) return;
  getActiveId = rt.getActiveId;
  document.documentElement.classList.add('ward-nav-on');
  nav.append(row); // after the tabs of the area
  wireAreaHover(nav.querySelector('.topbar-area'));
  var btns = WARD_BTNS.map(function (id) { return document.getElementById(id); });
  censo.before(btns[0]);
  censo.after(btns[1]);
  btns.forEach(function (btn) { btn.hidden = false; });
  [row].concat(btns).forEach(function (host) {
    host.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-ward-go]');
      if (!btn) return;
      var id = btn.dataset.wardGo;
      if (GO[id]) GO[id]();
      else goPage(id);
    });
  });
  row.addEventListener('keydown', function (ev) { onRowKey(row, ev); });
  // The user picked a patient: that is what they want to see. A page about the patient stays, on the new one.
  document.addEventListener('rpc:patient-open', function () {
    if (currentPage() && PAGES[currentPage()].kind === 'patient') queue();
    else leaveWard();
  });
  document.addEventListener('rpc:patient-changed', function () { followPatient(String(getActiveId() || '')); }); // list, cards or arrow keys
  // An area or a patient tab, by mouse, key or search: the page gives its place back.
  ['rpc:app-tab', 'rpc:inner-tab'].forEach(function (name) {
    document.addEventListener(name, function () { closePage(); queue(); });
  });
  nav.addEventListener('click', function (ev) {
    if (ev.target.closest('.topbar-l2 button, .app-tab')) { closePage(); queue(); }
  }, true);
  // ⌘1–⌘3 on the area behind the page: only close the page. A second press then walks its tabs, as always.
  window.addEventListener('keydown', function (ev) {
    var tab = (ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && { Digit1: 'nota', Digit2: 'lab', Digit3: 'med' }[ev.code];
    if (!tab || !currentPage() || document.getElementById('apptab-' + tab).getAttribute('aria-selected') !== 'true') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    leaveWard();
  }, true);
  // Doors to a page from any screen: <button data-ward-page="historia">
  document.addEventListener('click', function (ev) {
    var door = ev.target.closest && ev.target.closest('[data-ward-page]:not(body)');
    if (!door) return;
    if (door.dataset.wardPage) goPage(door.dataset.wardPage);
    else leaveWard();
  });

  var queued = false;
  queue = function () {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; paint(row); });
  };
  var mo = new MutationObserver(function () { queue(); });
  mo.observe(document.body, { attributes: true, attributeFilter: ['data-sala-home', 'data-sala-view'] });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  mo.observe(document.getElementById('app-main-tablist'), { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
  paint(row);
  void import('./ward/avisame-watch.mjs').then(function (mod) { mod.startAvisame(getActiveId); });
  void import('./ward/nube-archivo.mjs').then(function (mod) { mod.startNubeArchivo(); });
  void import('./ward/labs-auto.mjs').then(function (mod) { mod.startLabsAuto(); });
}
