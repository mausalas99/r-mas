/**
 * Sidebar patient card body — full name + cuarto/cama meta.
 */

/** @param {string} s */
export function escSidebarHtml(s) {
  return escHtml(s);
}


/** @param {{ cuarto?: string, cama?: string }} p */
import { escHtml } from './dom-escape.mjs';
import { isMobileWeb } from './mobile-web.mjs';

export function formatPatientBedParts(p) {
  const cuarto = String(p?.cuarto || '').trim();
  const cama = String(p?.cama || '').trim();
  return { cuarto, cama };
}

/** @param {object} p */
export function formatPatientBedMetaHtml(p) {
  const { cuarto, cama } = formatPatientBedParts(p);
  const parts = [];
  const label = isMobileWeb() ? { cuarto: '', cama: '' } : { cuarto: 'Cto. ', cama: 'Cama ' };
  if (cuarto) parts.push(`<span>${label.cuarto}${escSidebarHtml(cuarto)}</span>`);
  if (cama) parts.push(`<span>${label.cama}${escSidebarHtml(cama)}</span>`);
  return parts;
}

/**
 * The card's one real button (see patients-card-html.mjs): empty, its ::after
 * (.card-open-btn) stretches over the whole card. Lives inside .p-name so
 * clicks on the name land on it.
 * @param {{ openButton?: boolean }} opts
 * @param {string} nombreRaw
 * @param {string} nombreDisplay
 */
function patientCardOpenButtonHtml(opts, nombreRaw, nombreDisplay) {
  if (!opts.openButton) return '';
  const name = nombreRaw || nombreDisplay;
  return `<button type="button" class="patient-card-open card-open-btn" aria-label="${escSidebarHtml(name)}"></button>`;
}

/**
 * @param {object} p
 * @param {{ roundRow?: boolean, showServicio?: boolean, servicioLabel?: string, openButton?: boolean }|undefined} [opts]
 */
// The full name, never a short form: a first-plus-last-word rule gave two patients the same name.
// CSS cuts a long name with «…»; the card title holds it whole. Auto-admitted stubs show the registro.
export function sidebarNameDisplay(nombreRaw, registro) {
  if (nombreRaw && !/^SIN NOMBRE$|^PACIENTE( SIN NOMBRE)?( \(\d+\))?$/i.test(nombreRaw)) return nombreRaw;
  return 'Sin nombre' + (registro ? ' · ' + registro : '');
}

export function renderPatientSidebarBodyHtml(p, opts) {
  opts = opts || {};
  const showServicio = opts.showServicio !== false;
  const nombreRaw = String(p?.nombre || '').trim();
  const registro = String(p?.registro || '').trim();
  const nombreDisplay = sidebarNameDisplay(nombreRaw, registro);
  const servicio = showServicio ? String(opts.servicioLabel || p?.servicio || '').trim() : '';
  const nameTitleParts = [nombreRaw, registro, servicio].filter(Boolean);
  const nameTitleAttr = nameTitleParts.length ? ` title="${escSidebarHtml(nameTitleParts.join(' · '))}"` : '';

  const metaParts = formatPatientBedMetaHtml(p);
  if (servicio) {
    metaParts.push(`<span class="patient-card-svc">${escSidebarHtml(servicio)}</span>`);
  }

  const metaHtml = metaParts.length
    ? `<div class="p-meta">${metaParts.join('')}</div>`
    : '';

  const openBtn = patientCardOpenButtonHtml(opts, nombreRaw, nombreDisplay);

  const bodyClass = opts.roundRow ? 'patient-card-body patient-card-body--round' : 'patient-card-body';

  return (
    `<div class="${bodyClass}">` +
    `<div class="p-name"${nameTitleAttr}>${escSidebarHtml(nombreDisplay)}${openBtn}</div>` +
    metaHtml +
    `</div>`
  );
}
