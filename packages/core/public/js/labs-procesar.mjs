/**
 * procesarLabs pipeline — header parse, block segmentation, section collection.
 * Wired from labs.js via createProcesarLabs(deps) to avoid circular imports with parse*.
 */
import { buildEgfrPatientCtx } from './labs-egfr.mjs';
import { citoquimicoBlocksNormText_ } from './labs-fluidos.mjs';
import { sortResLabsByClinicalOrder } from './labs-section-order.mjs';
import { sanitizeResLabsChunks } from './labs-reslabs-sanitize.mjs';
import { mergeRefsBySection_ } from './labs-default-refs.mjs';

/** Expediente del encabezado SOME (para enlazar con el paciente en R+). */
export function extractLabExpedienteFromReport(textoBruto) {
  var mExp = String(textoBruto || '').match(/Expediente:\s*([^\n\r]+)/i);
  if (!mExp) return '';
  return mExp[1]
    .split(/\s+(?:Solicitud|Medico|Médico|Fecha|Sexo|Edad|Ubicaci)/i)[0]
    .trim();
}

/** Normaliza Sexo: a 'M' / 'F' (o '' si no se reconoce). */
function parseLabSexoNorm_(mSexo) {
  if (!mSexo) return '';
  var sm = mSexo[1].match(/^(MASCULINO|FEMENINO|HOMBRE|MUJER|MALE|FEMALE|M\b|F\b)/i);
  if (!sm) return '';
  var sv = sm[1].toUpperCase();
  return sv === 'MASCULINO' || sv === 'HOMBRE' || sv === 'MALE' || sv === 'M' ? 'M' : 'F';
}

/** Edad: primer número + unidad normalizada (días con acento). */
function parseLabEdadParts_(mEdad) {
  var edadRaw = mEdad ? (mEdad[1].match(/^\d+/) || [''])[0] : '';
  var edadUnidad = mEdad
    ? (mEdad[1].match(/\b(años|meses|dias|días|semanas)\b/i) || ['años'])[0].toLowerCase()
    : 'años';
  if (edadUnidad === 'dias' || edadUnidad === 'días') edadUnidad = 'días';
  return { edadRaw: edadRaw, edadUnidad: edadUnidad };
}

function parseLabUbicacion_(textoBruto) {
  var mUbic = textoBruto.match(/Ubicaci[oó]n:\s*([^\n\r]+)/i);
  if (!mUbic) return '';
  var uRaw = mUbic[1].trim();
  var uTok = uRaw
    .split(/\t+/)
    .map(function (x) {
      return x.trim();
    })
    .filter(Boolean);
  return (uTok[0] || uRaw.split(/\s+(?:Medico|Médico|Edad)\s*:/i)[0] || uRaw).trim();
}

// Renglón de comentario: «Comentario: …», «Nota: …», «OBSERVACIONES * …». No «COMENTARIO DE
// (LA) MUESTRA»: describe la muestra («ORINA DE 24 HORAS») y marca la fila como orina.
var RENGLON_COMENTARIO_RE_ = /^\s*(?:COMENTARIOS?(?!\s+DE\s+(?:LA\s+)?MUESTRA)|OBSERVACION(?:ES)?|NOTAS?)\b/i;
// Número tras 2+ palabras de una frase («potasio repetido 2 veces»), no tras «:»/«=» ni seguido de unidad.
var FRASE_CON_NUMERO_RE_ = /[A-Za-zÁÉÍÓÚÑáéíóúñ+]{2,}\s+[A-Za-zÁÉÍÓÚÑáéíóúñ]{2,}\s+-?\d+(?:[.,]\d+)?(?![\d.,])(?!\s*\S*[/%])/;

/**
 * En un renglón de comentario, una celda que es una frase con un número no es un resultado:
 * se vacía antes de leer. Antes «Comentario: potasio repetido 2 veces» daba K 2*. Lo que va
 * tras «:» o «=» («Ca++ IONIZADO: 0.92», «CLORO= 60.5») o con unidad («0.92 mmol/L») se queda.
 */
function quitarFrasesConNumeroEnComentarios_(texto) {
  return texto.replace(/^.*$/gm, function (linea) {
    if (!RENGLON_COMENTARIO_RE_.test(linea)) return linea;
    return linea
      .split('\t')
      .map(function (celda) {
        var tras = celda.replace(/^.*[:=]/, '');
        return FRASE_CON_NUMERO_RE_.test(tras) ? celda.slice(0, celda.length - tras.length) : celda;
      })
      .join('\t');
  });
}

function segmentLabReportBlocks_(deps, textoBruto, tNorm) {
  var mGaso = tNorm.match(
    /GASOMETRIA.*?(?=BIOMETRIA|CITOLOGIA|QUIMICA|ELECTROLITOS|PFH|COAGULACION|CITOQUIMICO|URIANALISIS|EXAMEN GENERAL DE ORINA|ANALISIS DE ORINA|$)/i
  );
  var bloqueGaso = mGaso ? mGaso[0] : '';
  // Cualquier bloque "CITOQUIMICO ..." (LCR, líquidos corporales, o un fluido
  // aún no contemplado) se excluye de raíz — así BH/QS/ESC/PFH nunca leen un
  // analito de un panel de líquidos, sea cual sea el nombre del fluido.
  var citoBlocksNorm = citoquimicoBlocksNormText_(textoBruto);
  var mEGO = tNorm.match(
    /(?:URIANALISIS|EXAMEN GENERAL DE ORINA|ANALISIS DE ORINA).*?(?=BACTERIOLOGIA|CULTIVO|COMENTARIO DE MUESTRA|$)/i
  );
  var bloqueEGO = mEGO ? mEGO[0] : '';
  // Parasitología (heces) trae ERITROCITOS/GLUCOSA/PROTEINAS: BH y QS no deben leerlos.
  var mHeces = tNorm.match(
    /(?:PARASITOLOGIA|FISICOQUIMICO DE HECES).*?(?=HEMATOLOGIA|BIOMETRIA|QUIMICA CLINICA|GASOMETRIA|URIANALISIS|BACTERIOLOGIA|CULTIVO|COAGULACION|$)/i
  );
  var bloqueHeces = mHeces ? mHeces[0] : '';
  var tSinLiqCorp = tNorm;
  for (var lc = 0; lc < citoBlocksNorm.length; lc++) {
    tSinLiqCorp = tSinLiqCorp.replace(citoBlocksNorm[lc], ' ');
  }
  var textoQS = tSinLiqCorp.replace(bloqueGaso, ' ').replace(bloqueEGO, ' ').replace(bloqueHeces, ' ');
  var textoParaBh = tSinLiqCorp;
  if (bloqueEGO) textoParaBh = textoParaBh.replace(bloqueEGO, ' ');
  if (bloqueHeces) textoParaBh = textoParaBh.replace(bloqueHeces, ' ');
  var esSoloGaso =
    /GASOMETRIA/i.test(tNorm) &&
    !/BIOMETRIA|HEMATOLOGIA|RETICULOCITOS|QUIMICA|ELECTROLITOS|PFH|COAGULACION|CULTIVO/i.test(tNorm);
  return { bloqueGaso: bloqueGaso, textoQS: textoQS, textoParaBh: textoParaBh, esSoloGaso: esSoloGaso };
}

function pushLabSection_(resLabs, value) {
  if (value) resLabs.push(value);
}

function sectionPrior_(priorBySec, key) {
  return priorBySec && priorBySec[key] ? priorBySec[key] : null;
}

function collectCoreLabSections_(deps, resLabs, blocks, demograf, textoBruto, tNorm, priorBySec, priorBhValues) {
  var bhRes = deps.parseBH_(blocks.textoParaBh, sectionPrior_(priorBySec, 'BH'), priorBhValues);
  if (bhRes && bhRes.visible) resLabs.push(bhRes.visible);
  if (bhRes && bhRes.coagVisible) resLabs.push(bhRes.coagVisible);
  pushLabSection_(resLabs, deps.parseQS_(blocks.textoQS, demograf, sectionPrior_(priorBySec, 'QS')));
  pushLabSection_(resLabs, deps.parseESC_(blocks.textoQS, sectionPrior_(priorBySec, 'ESC')));
  pushLabSection_(resLabs, deps.parsePFH_(blocks.textoParaBh, sectionPrior_(priorBySec, 'PFHs')));
  pushLabSection_(resLabs, deps.parseLipasa_(blocks.textoQS, sectionPrior_(priorBySec, 'LIPASA')));
  pushLabSection_(
    resLabs,
    deps.parsePlaquetasCitrato_(textoBruto, tNorm, sectionPrior_(priorBySec, 'PltCit'))
  );
  return bhRes && bhRes.extras ? bhRes.extras : {};
}

function appendFrotisLines_(deps, resLabs, textoBruto) {
  var fro = deps.parseFrotisSangre_(textoBruto);
  if (!fro) return;
  fro.split('\n').forEach(function (line) {
    if (line) resLabs.push(line);
  });
}

function collectLabSections_(deps, textoBruto, tNorm, blocks, demograf, priorBySec, priorBhValues) {
  var resLabs = [];
  var bhExtras = blocks.esSoloGaso
    ? {}
    : collectCoreLabSections_(deps, resLabs, blocks, demograf, textoBruto, tNorm, priorBySec, priorBhValues);
  pushLabSection_(
    resLabs,
    deps.parseGaso_(blocks.bloqueGaso, blocks.textoQS, sectionPrior_(priorBySec, 'GASES'))
  );
  pushLabSection_(resLabs, deps.parsePIE_(tNorm));
  pushLabSection_(resLabs, deps.parsearLCR(textoBruto));
  pushLabSection_(resLabs, deps.parsearCitoquimicoLiquidos(textoBruto));
  pushLabSection_(
    resLabs,
    deps.formatCitoquimicoInterpretacionLine_(deps.buildCitoquimicoInterpretAlerts_(textoBruto))
  );
  pushLabSection_(resLabs, deps.parseFisicoquimicoHeces_(textoBruto));
  appendFrotisLines_(deps, resLabs, textoBruto);
  pushLabSection_(resLabs, deps.parseEGO_(textoBruto));
  pushLabSection_(resLabs, deps.parseElectrolitosOrina_(textoBruto));
  pushLabSection_(resLabs, deps.parseDepuracionCreatinina_(textoBruto));
  pushLabSection_(resLabs, deps.parseCuantOrina_(textoBruto));
  pushLabSection_(resLabs, deps.parseCultivo_(textoBruto, tNorm));
  pushLabSection_(resLabs, deps.parseSerologiaBancoSangre_(textoBruto));
  pushLabSection_(resLabs, deps.parseGrupoSangreCoombs_(textoBruto));
  pushLabSection_(resLabs, deps.parseTroponina_(textoBruto, sectionPrior_(priorBySec, 'TROP')));
  appendExtendedPanelLines_(deps, resLabs, textoBruto, priorBySec);
  return { resLabs: resLabs, bhExtras: bhExtras };
}

function appendExtendedPanelLines_(deps, resLabs, textoBruto, priorBySec) {
  if (typeof deps.parseExtendedLabPanels_ !== 'function') return;
  var lines = deps.parseExtendedLabPanels_(textoBruto, priorBySec) || [];
  for (var i = 0; i < lines.length; i++) {
    pushLabSection_(resLabs, lines[i]);
  }
}

function parseLabPatientHeader_(deps, textoBruto) {
  var mNombre = textoBruto.match(/Nombre:\s*([^\n\r]+)/i);
  var mExp = textoBruto.match(/Expediente:\s*([^\n\r]+)/i);
  var mSexo = textoBruto.match(/Sexo:\s*([^\n\r]+)/i);
  var mEdad = textoBruto.match(/Edad:\s*([^\n\r]+)/i);
  var expRaw = mExp
    ? mExp[1].split(/\s+(?:Solicitud|Medico|Médico|Fecha|Sexo|Edad|Ubicaci)/i)[0].trim()
    : '';
  var edadParts = parseLabEdadParts_(mEdad);
  var sexoRaw = parseLabSexoNorm_(mSexo);
  var patient = {
    name: mNombre ? mNombre[1].split(/Fecha|Sexo|Edad/i)[0].trim() : '',
    expediente: expRaw,
    sexo: sexoRaw,
    edad: edadParts.edadRaw ? edadParts.edadRaw + ' ' + edadParts.edadUnidad : '',
    fecha: deps.extractLabReportFechaDMY(textoBruto),
    hora: deps.extractLabReportHora(textoBruto),
    ubicacion: parseLabUbicacion_(textoBruto),
  };
  return {
    patient: patient,
    edadRaw: edadParts.edadRaw,
    edadUnidad: edadParts.edadUnidad,
    sexoRaw: sexoRaw,
  };
}

/**
 * @param {object} deps
 * @param {(rows: string[]) => string[]} deps.dedupeSingletonSections_
 * @param {(texto: string) => object} deps.buildRefsBySectionFromReport
 * @param {(texto: string) => string} deps.extractLabReportFechaDMY
 * @param {(texto: string) => string} deps.extractLabReportHora
 * @param {(texto: string, priorRefs: object, priorBhValues?: object) => object | null} deps.parseBH_
 * @param {(texto: string, demograf: object) => object | null} deps.parseQS_
 * @param {(texto: string) => object | null} deps.parseESC_
 * @param {(texto: string) => object | null} deps.parsePFH_
 * @param {(texto: string) => object | null} deps.parseLipasa_
 * @param {(texto: string, tNorm: string) => object | null} deps.parsePlaquetasCitrato_
 * @param {(bloque: string, textoQS: string, gasRefs?: object) => object | null} deps.parseGaso_
 * @param {(tNorm: string) => object | null} deps.parsePIE_
 * @param {(texto: string) => object | null} deps.parsearLCR
 * @param {(texto: string) => object | null} deps.parsearCitoquimicoLiquidos
 * @param {(texto: string) => string} deps.formatCitoquimicoInterpretacionLine_
 * @param {(texto: string) => object} deps.buildCitoquimicoInterpretAlerts_
 * @param {(texto: string) => object | null} deps.parseFisicoquimicoHeces_
 * @param {(texto: string) => string | null} deps.parseFrotisSangre_
 * @param {(texto: string) => object | null} deps.parseEGO_
 * @param {(texto: string) => string} deps.parseElectrolitosOrina_
 * @param {(texto: string) => object | null} deps.parseCuantOrina_
 * @param {(texto: string, tNorm: string) => object | null} deps.parseCultivo_
 * @param {(texto: string) => object | null} deps.parseSerologiaBancoSangre_
 * @param {(texto: string) => string} deps.parseGrupoSangreCoombs_
 * @param {(texto: string) => string} deps.parseTroponina_
 * @param {(texto: string) => string[]} [deps.parseExtendedLabPanels_]
 */
export function createProcesarLabs(deps) {
  /**
   * @param {string} textoBruto
   * @param {{
   *   patient?: { sexo?: string, edad?: string },
   *   priorRefsBySection?: { [section: string]: { [field: string]: [number, number] } },
   *   gasRefs?: { [field: string]: [number, number] },
   *   priorBhValues?: { [field: string]: number },
   * }} [options]
   */
  return function procesarLabs(textoBruto, options) {
    // Solo el texto unido (lectores de valor por nombre) va sin frases de comentario; las
    // notas de cultivo, EGO y orina se leen del pegado tal cual.
    var tNorm = quitarFrasesConNumeroEnComentarios_(String(textoBruto || '')).replace(/\s+/g, ' ');
    var hdr = parseLabPatientHeader_(deps, textoBruto);
    var blocks = segmentLabReportBlocks_(deps, textoBruto, tNorm);
    var chartPatient = options && options.patient ? options.patient : null;
    var priorBySec =
      options && options.priorRefsBySection && typeof options.priorRefsBySection === 'object'
        ? Object.assign(Object.create(null), options.priorRefsBySection)
        : Object.create(null);
    if (options && options.gasRefs) {
      priorBySec.GASES = Object.assign(
        Object.create(null),
        priorBySec.GASES || Object.create(null),
        options.gasRefs
      );
    }
    var egfrCtx = buildEgfrPatientCtx(hdr.edadRaw, hdr.edadUnidad, chartPatient);
    var priorBhValues = options && options.priorBhValues ? options.priorBhValues : Object.create(null);
    var sections = collectLabSections_(deps, textoBruto, tNorm, blocks, egfrCtx, priorBySec, priorBhValues);
    var reportRefs = deps.buildRefsBySectionFromReport(textoBruto);
    return {
      patient: hdr.patient,
      resLabs: sanitizeResLabsChunks(
        sortResLabsByClinicalOrder(deps.dedupeSingletonSections_(sections.resLabs))
      ),
      bhExtras: sections.bhExtras,
      // Reporte gana; prior rellena huecos (SOME sin Valor de Referencia).
      refsBySection: mergeRefsBySection_(reportRefs, priorBySec),
    };
  };
}
