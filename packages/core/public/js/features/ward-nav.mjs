/**
 * Navigation D (owner pick 2026-12-28): the top bar is the open patient, the
 * Agenda belongs to the whole ward: a button beside Censo, or a tab of the
 * cards board.
 *
 * Nothing here stores where the user is. The row is painted from what is
 * already on screen: the active area (`agenda`), `body[data-sala-home]` (cards
 * board) and `html.ic-board-mode` (Interconsulta board).
 *
 * Only an app whose layout has #ward-nav gets it (R+ yes, HF and Neumo no).
 */
import { isMobileWeb } from '../mobile-web.mjs';
import { switchAppTab } from './app-tabs.mjs';
import { isInterconsultaModeActive, showInterconsultaBoardView } from './interconsulta-mode-chrome.mjs';

/**
 * What the row shows. Pure, so the rules are tested without a screen.
 * @param {{ tab: string, normal: boolean, cards: boolean, home: boolean, icMode: boolean, icBoard: boolean }} s
 */
export function wardNavState(s) {
  var ward = s.normal && s.tab === 'agenda' ? 'agenda' : '';
  var board = s.normal && !ward && (s.home || (s.icBoard && s.tab === 'nota'));
  var boardBehind = s.home || s.icBoard;
  return {
    ward: ward,
    on: !!ward || board,
    active: ward || 'camas',
    // Back to the open patient, unless the board is what is behind.
    back: !!ward && !boardBehind,
    // The patient list on screen already shows the beds.
    camas: s.cards || s.icMode,
  };
}

function readState() {
  var html = document.documentElement;
  var body = document.body;
  var active = document.querySelector('#app-main-tablist .app-tab[aria-selected="true"]');
  return wardNavState({
    tab: active ? active.id.replace('apptab-', '') : '',
    normal: html.classList.contains('ui-density-normal'),
    cards: body.dataset.salaView === 'cards',
    home: body.dataset.salaHome === '1',
    icMode: isInterconsultaModeActive(),
    icBoard: html.classList.contains('ic-board-mode'),
  });
}

/** Close Agenda: what was behind it shows again. */
function leaveWard() {
  if (readState().ward) switchAppTab('nota');
}

var GO = {
  back: leaveWard,
  camas: function () {
    leaveWard();
    // Cards board: the button also carries data-sv-home, sala-view-variants.mjs opens it.
    if (readState().camas && document.body.dataset.salaView !== 'cards') showInterconsultaBoardView();
  },
  agenda: function () { switchAppTab('agenda'); },
};

function paint(row) {
  var s = readState();
  if (s.ward) document.body.dataset.ward = s.ward;
  else delete document.body.dataset.ward;
  document.body.toggleAttribute('data-ward-row', s.on);
  row.hidden = !s.on;
  row.querySelectorAll('[data-ward-go]').forEach(function (btn) {
    var id = btn.dataset.wardGo;
    if (id === 'back') btn.hidden = !s.back;
    else {
      if (id === 'camas') btn.hidden = !s.camas;
      btn.setAttribute('aria-selected', String(id === s.active));
      btn.tabIndex = id === s.active ? 0 : -1;
    }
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

export function mountWardNav() {
  var row = document.getElementById('ward-nav');
  var nav = document.querySelector('.topbar-nav');
  var censo = document.getElementById('btn-export-censo-header');
  if (!row || !nav || !censo || isMobileWeb()) return;
  document.documentElement.classList.add('ward-nav-on');
  nav.prepend(row);
  wireAreaHover(nav.querySelector('.topbar-area'));
  var agenda = document.getElementById('ward-agenda-btn');
  censo.before(agenda);
  agenda.hidden = false;
  [row, agenda].forEach(function (host) {
    host.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-ward-go]');
      if (btn) GO[btn.dataset.wardGo]();
    });
  });
  row.addEventListener('keydown', function (ev) { onRowKey(row, ev); });
  // The user picked a patient: that is what they want to see.
  document.addEventListener('rpc:patient-open', leaveWard);

  var queued = false;
  function queue() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; paint(row); });
  }
  var mo = new MutationObserver(queue);
  mo.observe(document.body, { attributes: true, attributeFilter: ['data-sala-home', 'data-sala-view'] });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  mo.observe(document.getElementById('app-main-tablist'), { subtree: true, attributes: true, attributeFilter: ['aria-selected'] });
  paint(row);
}
