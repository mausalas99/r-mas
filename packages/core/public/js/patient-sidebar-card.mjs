/**
 * Sidebar patient card body — full name + cuarto/cama meta.
 */

/** @param {string} s */
export function escSidebarHtml(s) {
  return escHtml(s);
}

const SURNAME_PARTICLE = /^(de|del|la|las|los|y)$/i;

/**
 * Common Mexican given names, upper case, no accents (351 words). Words that are also common
 * last names (CRUZ, SANTOS, REYES, LEON, ROSA, MARTIN, ROMAN, SALVADOR, ANGEL, ELIAS, PASCUAL…)
 * are left out on purpose. The list only spots last-name-first records.
 */
const GIVEN_NAMES = new Set(`
AARON ABEL ABELARDO ABRAHAM ADELA ADELINA ADOLFO ADRIAN ADRIANA AGUSTIN AGUSTINA AIDA ALAN ALBERTO ALDO
ALEJANDRA ALEJANDRINA ALEJANDRO ALFONSO ALFREDO ALICIA ALMA ALVARO AMALIA AMELIA AMPARO ANA ANAHI
ANASTASIO ANDREA ANDRES ANGELA ANGELICA ANTONIA ANTONIO ARACELI ARELI ARIEL ARMANDO ARNULFO ARTURO
AURELIO AURORA AXEL AZUCENA BALTAZAR BEATRIZ BENITO BERNARDO BERTHA BLANCA BRAYAN BRENDA BULMARO CAMILA
CANDELARIA CANDELARIO CARIDAD CARLOS CARMEN CAROLINA CATALINA CATARINO CECILIA CELESTINO CELIA CESAR
CIPRIANO CIRILO CITLALI CLARA CLAUDIA CONCEPCION CONRADO CONSUELO CRISTIAN CRISTINA CRISTOBAL CUAUHTEMOC
CYNTHIA DAMIAN DANIEL DANIELA DAVID DELFINO DELIA DIANA DIEGO DIONISIO DOLORES DORA DULCE EDITH EDUARDO
EFRAIN ELEAZAR ELENA ELISA ELISEO ELIZABETH ELODIA ELSA ELVIA ELVIRA EMILIANO EMILIO EMMA EMMANUEL
ENRIQUE ENRIQUETA EPIFANIO ERASMO ERIKA ERNESTO ESMERALDA ESPERANZA ESTELA ESTHER EUGENIA EUSEBIO EVA
EVANGELINA EVARISTO EZEQUIEL FABIOLA FATIMA FAUSTINO FEDERICO FELICITAS FELIPA FELIPE FERNANDA FERNANDO
FIDEL FILIBERTO FLORENCIA FLORENCIO FRANCISCA FRANCISCO GABRIEL GABRIELA GENOVEVA GERARDO GILBERTO
GLORIA GONZALO GRACIELA GREGORIO GRISELDA GUADALUPE GUILLERMINA GUILLERMO GUSTAVO HECTOR HERIBERTO
HERMELINDA HERMINIA HERMINIO HILARIO HILDA HOMERO HORACIO HORTENSIA HUGO HUMBERTO IGNACIO IMELDA INES
IRENE IRMA ISAAC ISABEL ISELA ISIDRO ISMAEL ITZEL IVAN JACINTO JAIME JAVIER JAZMIN JERONIMO JESSICA
JESUS JOAQUIN JONATHAN JORGE JOSE JOSEFINA JOVITA JUAN JUANA JUDITH JULIA JULIAN JULIO JUVENTINA KAREN
KARLA KEVIN LAURA LAZARO LEOBARDO LEONARDO LEONEL LEONOR LEOPOLDO LETICIA LIDIA LILIA LILIANA LIZBETH
LORENA LOURDES LUCIA LUCIANO LUCINA LUIS LUISA LUZ MACARIO MACRINA MAGDALENA MANUEL MANUELA MARCELA
MARCELINO MARCO MARGARITA MARIA MARIANA MARIANO MARIBEL MARIO MARTHA MATILDE MAURICIO MAXIMINO MAXIMO
MAYRA MERCEDES MICAELA MIGUEL MIRIAM MIRNA MODESTO MOISES MONICA NANCY NATALIA NAYELI NESTOR NICOLAS NOE
NOEMI NORA NORMA OCTAVIO OFELIA OLGA OLIVIA OMAR ONOFRE ORLANDO OSCAR OSVALDO OTILIA PABLO PANFILO PAOLA
PATRICIA PAULA PEDRO PERLA PETRA PILAR PORFIRIO PRIMITIVO PRISCILA RAFAEL RAMIRO RAMONA RAQUEL RAUL
RAYMUNDO REBECA REFUGIO REYNALDO RICARDO RIGOBERTO ROBERTO ROCIO RODOLFO RODRIGO ROGELIO ROLANDO ROSALBA
ROSALINDA ROSARIO ROSAURA ROSENDA ROXANA RUBEN RUTH SABINO SAMUEL SANDRA SANTIAGO SARA SATURNINO
SEBASTIAN SELENE SERGIO SEVERIANO SILVESTRE SILVIA SOCORRO SOFIA SOLEDAD SONIA SUSANA TANIA TEODORA
TEODORO TERESA TIBURCIO TIMOTEO TOMASA TRINIDAD UBALDO ULISES URIEL URSULA VALENTIN VALERIA VANESSA
VENANCIO VERONICA VICTOR VICTORIA VIRGINIA WENDY XIMENA XOCHITL YADIRA YAZMIN YESENIA YOLANDA ZEFERINO
ZENAIDA ZOILA
`.trim().split(/\s+/));

const fold = (w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const isGiven = (w) => GIVEN_NAMES.has(fold(w));
const isParticle = (w) => SURNAME_PARTICLE.test(w);

/** Words → surname units: a particle joins the word after it («DE LA GARZA»). */
function surnameUnits(words) {
  const units = [];
  let prefix = [];
  for (const w of words) {
    prefix.push(w);
    if (!isParticle(w)) {
      units.push(prefix.join(' '));
      prefix = [];
    }
  }
  // A trailing particle has no word after it: keep it on the last unit.
  if (prefix.length && units.length) units[units.length - 1] += ' ' + prefix.join(' ');
  else if (prefix.length) units.push(prefix.join(' '));
  return units;
}

/**
 * First given name + first last name (owner 2026-12-10), so the sidebar column can stay narrow.
 * Display only: the stored name, matching and documents keep the full name.
 * Given names first is the normal order; some lab reports put last names first. GIVEN_NAMES
 * tells them apart:
 *  - last word is a known given name and the first is not → last name first
 *    («LOPEZ GARCIA MARIA FERNANDA» → «MARIA LOPEZ»). The given names are the known names at the end.
 *  - both ends are known given names → the full name, never a guess (W-07).
 *  - else → given names first («MARIA FERNANDA LOPEZ GARCIA» → «MARIA LOPEZ»): the unit before
 *    the last one is the first last name.
 * 1–2 word names and comma records stay whole. Known wrong cases (the row title holds the full name):
 *  - two given names and one last name: «ANA MARIA LOPEZ» → «ANA MARIA».
 *  - a last-name-first record whose given names are all outside the list shows its two last
 *    names («LOPEZ GARCIA»), never another person's name.
 *  - a given name outside the list inside a last-name-first run cuts the short name early.
 * @param {string} fullName
 */
export function shortenPatientDisplayName(fullName) {
  const name = String(fullName || '').trim();
  if (!name || name.includes(',')) return name;
  const words = name.split(/\s+/);
  if (words.length <= 2) return name;
  const firstGiven = isGiven(words[0]);
  const lastGiven = isGiven(words[words.length - 1]);
  if (firstGiven && lastGiven) return name;
  if (lastGiven) {
    let start = words.length - 1;
    while (start > 0 && isGiven(words[start - 1])) start--;
    // «LOPEZ DE JESUS MARIA»: a word right after a particle belongs to the last name.
    while (start < words.length - 1 && isParticle(words[start - 1])) start++;
    const units = surnameUnits(words.slice(0, start));
    return units.length ? `${words[start]} ${units[0]}` : name;
  }
  const units = surnameUnits(words.slice(1));
  return units.length < 2 ? name : `${words[0]} ${units[units.length - 2]}`;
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
// Owner 2026-12-10: "its first name, and the first last name" (full name + registro in the title).
// Auto-admitted stubs ("PACIENTE SIN NOMBRE (6)") would shorten to "PACIENTE (6)": show the registro instead.
export function sidebarNameDisplay(nombreRaw, registro) {
  if (nombreRaw && !/^SIN NOMBRE$|^PACIENTE( SIN NOMBRE)?( \(\d+\))?$/i.test(nombreRaw)) return shortenPatientDisplayName(nombreRaw);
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
