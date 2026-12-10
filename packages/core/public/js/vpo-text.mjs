/** Bloques de texto copiables para nota externa VPO. */
import { withoutStaleResults } from './vpo-calc.mjs';

export const VPO_OFFICIAL_CALCULATOR_DISCLAIMER =
  'Fórmulas publicadas. Revisa los datos antes de copiar.';

/** Escalas a documentar manualmente (sin cálculo en R+). */
export const VPO_SUGGESTED_SCALES = [
  { key: 'mets', label: 'Capacidad funcional', hint: 'Capacidad funcional basal en METs.' },
  { key: 'abvd', label: 'Estado funcional ABVD', hint: 'Independiente o dependiente.' },
  { key: 'cfs', label: 'Fragilidad', hint: 'Escala clínica de fragilidad (CFS).' },
  { key: 'ahaSurg', label: 'Riesgo quirúrgico AHA/ACC 2026', hint: 'Riesgo intrínseco de la cirugía.' },
  { key: 'ahaCv', label: 'Riesgo CV perioperatorio AHA/ACC 2026', hint: 'Bajo si MACE <1%.' },
  { key: 'ahaMod', label: 'Modificadores de riesgo', hint: 'Condiciones que piden decisión en equipo.' },
  { key: 'rcri', label: 'RCRI (índice de Lee)', hint: 'Puntos, clase y riesgo.' },
  { key: 'gupta', label: 'Gupta MICA', hint: '% riesgo de IAM o paro cardiaco perioperatorio.' },
  { key: 'aub', label: 'AUB-HAS2', hint: 'Puntos y riesgo de muerte, IAM o EVC.' },
  { key: 'asa', label: 'ASA', hint: 'Clasificación del estado físico (I–V).' },
  { key: 'ariscat', label: 'ARISCAT', hint: 'Puntos y categoría de riesgo pulmonar postoperatorio.' },
  { key: 'guptaResp', label: 'Gupta insuficiencia respiratoria', hint: '% de VM >48 h o reintubación no planeada.' },
  { key: 'guptaPneu', label: 'Gupta neumonía', hint: '% de neumonía postoperatoria.' },
  { key: 'caprini', label: 'Caprini', hint: 'Puntos y categoría de riesgo tromboembólico.' },
  { key: 'stopbang', label: 'STOP-Bang', hint: 'Riesgo de apnea obstructiva del sueño.', optional: true },
  { key: 'hasbled', label: 'HAS-BLED', hint: 'Riesgo de sangrado con anticoagulación.', optional: true },
  { key: 'chads', label: 'CHA₂DS₂-VASc', hint: 'Riesgo de EVC en fibrilación auricular.', optional: true },
  { key: 'childpugh', label: 'Child-Pugh', hint: 'Puntos y clase de cirrosis.', optional: true },
  { key: 'meld', label: 'MELD', hint: 'MELD 3.0, MELD-Na y supervivencia a 90 días.', optional: true },
  { key: 'escSurg', label: 'Riesgo quirúrgico ESC 2022', hint: 'Riesgo de la cirugía por procedimiento (ESC 2022).', optional: true },
  { key: 'nrs', label: 'NRS-2002', hint: 'Riesgo nutricional.', optional: true },
  { key: 'awol', label: 'AWOL', hint: 'Tamizaje de delirio, derivado en pacientes médicos.', optional: true },
  { key: 'bridging', label: 'Puente de anticoagulación', hint: 'Riesgo trombótico y suspensión del anticoagulante.', optional: true },
  { key: 'padua', label: 'Padua', hint: 'Riesgo de TEV en paciente médico.', optional: true },
];

/**
 * @param {object} state
 * @returns {string[]}
 */
export function formatVpoScaleResultLines(state) {
  var sr = (state && withoutStaleResults(state).scaleResults) || {};
  return VPO_SUGGESTED_SCALES.filter(function (s) {
    return !s.optional || String(sr[s.key] || '').trim();
  }).map(function (s) {
    var val = String(sr[s.key] || '').trim();
    if (!val) return s.label + ': —';
    return s.label + ': ' + val;
  });
}

/**
 * Líneas de valoración sin puntajes calculados en R+.
 * @param {object} state
 */
export function formatVpoDocumentationLines(state) {
  return formatVpoScaleResultLines(state);
}

export function renderEkgWithFc(ekgText, fcLpm) {
  var t = String(ekgText || '');
  var fc = String(fcLpm || '').trim();
  if (!fc) return t;
  return t.replace(/FC\s*___\s*LPM/gi, 'FC ' + fc + ' LPM');
}

/**
 * Líneas de valoración documentada (escalas ingresadas manualmente).
 * @param {object} state
 */
export function formatRiskLines(_scores, state) {
  return formatVpoDocumentationLines(state);
}

/** @param {object} parts */
export function buildVpoFullCopyText(parts) {
  var blocks = [];
  if (parts.ekgBlock) {
    blocks.push('ELECTROCARDIOGRAMA:');
    blocks.push('');
    blocks.push(parts.ekgBlock);
    blocks.push('');
  }
  if (parts.rxBlock) {
    blocks.push('RADIOGRAFÍA DE TÓRAX:');
    blocks.push('');
    blocks.push(parts.rxBlock);
    blocks.push('');
  }
  if (parts.diagnosticosBlock) {
    blocks.push('DIAGNÓSTICOS:');
    blocks.push('');
    blocks.push(parts.diagnosticosBlock);
    blocks.push('');
  }
  if (parts.valoracionBlock) {
    blocks.push('VALORACIÓN PREOPERATORIA:');
    blocks.push('');
    blocks.push(parts.valoracionBlock);
  }
  return blocks.join('\n').trim();
}

/** @param {Array<{ nombreDisplay: string, notaEditable: string }>} farmacos */
export function buildFarmacosCopyText(farmacos) {
  return (farmacos || [])
    .map(function (f) {
      return '- ' + (f.nombreDisplay || '') + ': ' + (f.notaEditable || f.sugerencia || '');
    })
    .join('\n');
}

/** Bloque «VALORACIÓN PREOPERATORIA» del estado: intro + una línea por escala. @param {object} state */
export function buildVpoRiskBlock(state) {
  return state.valoracionIntro + '\n' + formatRiskLines(null, state).join('\n');
}

/** Texto de «Copiar valoración completa» (único armado; el panel y las pruebas lo comparten). @param {object} state */
export function buildVpoFullCopyFromState(state) {
  return buildVpoFullCopyText({
    ekgBlock: renderEkgWithFc(state.ekgText, state.fcLpm),
    rxBlock: state.rxText,
    diagnosticosBlock: state.diagnosticosText,
    valoracionBlock: buildVpoRiskBlock(state),
  });
}

/** @param {{ key: string, missing: string[] }[]} stale results the calculator removed */
export function staleResultsNote(stale) {
  if (!stale.length) return '';
  return 'Faltan datos: ' + stale.map(function (d) {
    var scale = VPO_SUGGESTED_SCALES.find((s) => s.key === d.key);
    return (scale ? scale.label : d.key) + ' (' + d.missing.join(', ') + ')';
  }).join('; ') + '.';
}

/**
 * Screen only: a long result as a short part and the rest. The saved and copied text is never split.
 * Break at « — », else before the last sentence of a score or percent; one sentence that opens
 * with a percent keeps reading on (`flow`). Anything else stays whole.
 * @param {string} text
 * @returns {{ head: string, rest: string, flow?: boolean } | null}
 */
export function splitResult(text) {
  var s = String(text || '');
  if (s.length <= 22) return null;
  var dash = s.indexOf(' — ');
  if (dash > 0) return { head: s.slice(0, dash), rest: s.slice(dash + 3) };
  var sentences = s.split(/(?<=\.) (?=\S)/);
  // Only after a score or a percent: a text that opens with a word may end in an instruction.
  if (sentences.length > 1 && /^(\d+ PUNTOS?\.|[\d.]+%)/.test(s)) return { head: sentences.slice(0, -1).join(' '), rest: sentences[sentences.length - 1] };
  var flow = s.match(/^([\d.]+%) (.+)$/);
  return flow ? { head: flow[1], rest: flow[2], flow: true } : null;
}

/** A result is one line, as the old input kept it: pasted line breaks become spaces. */
export function keepOneLine(el) {
  if (!/[\r\n]/.test(el.value)) return;
  var join = (v) => v.replace(/\r\n|[\r\n]/g, ' ');
  var caret = join(el.value.slice(0, el.selectionStart)).length;
  el.value = join(el.value);
  el.setSelectionRange(caret, caret);
}

export function blockEnter(ev) {
  if (ev.key === 'Enter') ev.preventDefault();
}

// The exact statistic sentences of vpo-calc.mjs. Anything added or changed by hand falls out: dark.
var STATISTIC = /^[\d.]+% (DE IAM, EDEMA PULMONAR, FV O PARO CARDIACO, O BAV COMPLETO|DE IAM O PARO CARDIACO INTRAOPERATORIO O A 30 DÍAS|DE MUERTE, IAM O EVC A 30 DÍAS|DE VM >48 H O REINTUBACIÓN NO PLANEADA A 30 DÍAS|DE NEUMONÍA POSTOPERATORIA|DE SANGRADO MAYOR AL AÑO|DE EVC ISQUÉMICO AL AÑO SIN ANTICOAGULACIÓN|\(TASA DE LA COHORTE ORIGINAL\))\.$/;

/** Screen only: may this line be quiet grey? Only a risk statistic; advice and verdicts stay dark. */
export function isStatistic(line) {
  return STATISTIC.test(line);
}
