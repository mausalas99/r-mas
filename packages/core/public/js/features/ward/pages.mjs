/**
 * Ward and patient pages: one host (#ward-page) that takes the whole main area
 * while a page is open. ward-nav.mjs opens and closes it; each page is loaded
 * the first time it is needed and exports a component as default.
 *
 * kind «ward»: a tab of the ward row. kind «patient»: about the open patient.
 */
import { h, render } from 'preact';
import { showToast } from '../../ui-toast.mjs';

export var PAGES = {
  pedidos: { kind: 'ward', load: () => import('./pedidos.jsx') },
  infecciones: { kind: 'ward', load: () => import('./infecciones.jsx') },
  servicio: { kind: 'ward', load: () => import('./servicio.jsx') },
  historia: { kind: 'patient', load: () => import('./historia.jsx') },
  documentos: { kind: 'patient', load: () => import('./documentos.jsx') },
};

var current = '';
var pageProps = {};
var View = null; // component of the open page, null while it loads

/** @returns {string} id of the open page, or '' */
export function currentPage() { return current; }

function host() {
  var el = document.getElementById('ward-page');
  if (el) return el;
  el = document.createElement('section');
  el.id = 'ward-page';
  el.className = 'wp';
  el.tabIndex = -1;
  document.getElementById('main-area').append(el);
  return el;
}

/** @param {string} id @param {{ patientId?: string }} [props] */
export async function openPage(id, props) {
  var page = PAGES[id];
  if (!page) return;
  current = id;
  pageProps = props || {};
  View = null;
  var el = host();
  render(null, el);
  el.hidden = false;
  document.body.dataset.wardPage = id;
  try {
    var mod = await page.load();
    if (current !== id) return; // the user already went somewhere else
    View = mod.default;
    render(h(View, pageProps), el);
    el.scrollTop = 0;
  } catch (err) {
    console.error('[ward] page', id, err);
    if (current === id) closePage();
    showToast('No se pudo abrir esta pantalla.', 'error');
  }
}

/** Another patient was picked: Historia and Documentos stay open and show that one. @param {string} patientId */
export function followPatient(patientId) {
  if (!current || PAGES[current].kind !== 'patient' || pageProps.patientId === patientId) return;
  pageProps = { patientId: patientId };
  if (View) render(h(View, pageProps), host());
}

export function closePage() {
  if (!current) return;
  current = '';
  delete document.body.dataset.wardPage;
  var el = host();
  render(null, el);
  el.hidden = true;
}
