/**
 * Day-scoped lab history view: one picker row per calendar day, hour-window
 * groups inside the day (same rules as paste consolidation).
 */
import {
  clusterByDayTipoAndTimeWindow,
  labTimestampMsFromFechaHora,
} from './lab-consolidation-cluster.mjs';
import { dedupeConsolidatedLabRows } from './lab-bulk-paste.mjs';
import { labRowSectionKey, labRowRichnessScore, isMergeAcrossOccurrencesSectionKey } from './lab-bulk-dedupe.mjs';
import {
  dayKeyFromLabSet,
  primaryTipoForLabSet,
  resLabsHasGasometria,
} from './lab-history-format.mjs';
import { reprocessLabResultLines_, extractElectrolytesFromResLabs } from './labs.js';
import { normalizeHoraLabHistory } from './tend-core.mjs';
import { looksLikeSomeLabReport } from './labs-report-refs.mjs';

export var LAB_HISTORY_DAY_VALUE_PREFIX = 'day:';

export function daySelectValue(dayKey) {
  return LAB_HISTORY_DAY_VALUE_PREFIX + String(dayKey || '');
}

/** @param {string} value select value or a raw set id */
export function parseDaySelectValue(value) {
  var s = String(value == null ? '' : value);
  if (s.indexOf(LAB_HISTORY_DAY_VALUE_PREFIX) === 0) {
    return s.slice(LAB_HISTORY_DAY_VALUE_PREFIX.length);
  }
  return '';
}

function horaKey(set) {
  var h = normalizeHoraLabHistory(set && set.hora);
  return h ? String(h).trim().slice(0, 5) : '';
}

function clusterHoraLabel(sets) {
  var horas = [];
  (sets || []).forEach(function (set) {
    var h = horaKey(set);
    if (h && horas.indexOf(h) === -1) horas.push(h);
  });
  horas.sort();
  if (!horas.length) return '';
  if (horas.length === 1) return horas[0];
  return horas[0] + '–' + horas[horas.length - 1];
}

function clusterTipoLabel(sets) {
  var tipos = Object.create(null);
  (sets || []).forEach(function (set) {
    tipos[primaryTipoForLabSet(set && set.resLabs) || 'labs'] = true;
  });
  var keys = Object.keys(tipos);
  if (keys.length === 1 && keys[0] === 'cultivo') return 'Cultivo';
  if (keys.length === 1 && keys[0] === 'mixed') return 'Mixto';
  if (keys.indexOf('cultivo') >= 0 && keys.length > 1) return 'Mixto';
  return 'Labs';
}

function mergeClusterBhExtras(sets) {
  var out = {};
  (sets || []).forEach(function (set) {
    var extras = set && set.bhExtras;
    if (!extras || typeof extras !== 'object') return;
    Object.keys(extras).forEach(function (k) {
      out[k] = extras[k];
    });
  });
  return out;
}

function mergeClusterRefs(sets) {
  var out = {};
  (sets || []).forEach(function (set) {
    var refs = set && set.refsBySection;
    if (!refs || typeof refs !== 'object') return;
    Object.keys(refs).forEach(function (k) {
      out[k] = refs[k];
    });
  });
  return out;
}

function mergeClusterSourceText(sets) {
  var parts = [];
  (sets || []).forEach(function (set) {
    var src = String((set && set.sourceText) || '').trim();
    if (src && parts.indexOf(src) === -1) parts.push(src);
  });
  return parts.join('\n\n---\n\n');
}

function mergeClusterResLabs(sets) {
  var merged = [];
  var tipo = 'labs';
  // Oldest first, hour-less first of all: the merge lets the newest value of an analyte win.
  var ordered = (sets || []).slice().sort(function (a, b) {
    var ma = labTimestampMsFromFechaHora(a && a.fecha, a && a.hora);
    var mb = labTimestampMsFromFechaHora(b && b.fecha, b && b.hora);
    return (ma == null ? -Infinity : ma) - (mb == null ? -Infinity : mb) || 0;
  });
  ordered.forEach(function (set) {
    var rows = (set && set.resLabs) || [];
    if (!rows.length) return;
    if (!merged.length) tipo = primaryTipoForLabSet(rows) || 'labs';
    if (merged.length) merged.push('');
    merged = merged.concat(rows);
  });
  return dedupeConsolidatedLabRows(merged, tipo === 'mixed' ? 'labs' : tipo);
}

/**
 * Un estudio de renglón único (p. ej. EGO) puede llegar en fragmentos separados por más de
 * la ventana de clustering de 2h (color/aspecto primero, sedimento después). dedupeConsolidatedLabRows
 * solo compara renglones DENTRO de un cluster, así que sin esto cada cluster muestra su propio
 * fragmento incompleto, apilados como bloques "EGO:" casi vacíos uno tras otro. Aquí se elige,
 * por sección, el renglón más completo de TODO el día y se deja solo en el cluster que lo originó.
 */
/** GASES: cada toma del día es una gasometría distinta, no un fragmento a completar. */
function isRepeatablePerDaySectionKey_(key) {
  return key === 'GASES';
}

function reconcileSingletonSectionsAcrossDay_(groups) {
  var bestByKey = Object.create(null);
  groups.forEach(function (g, gi) {
    (g.resLabs || []).forEach(function (row) {
      var key = labRowSectionKey(row);
      if (!key || isMergeAcrossOccurrencesSectionKey(key) || isRepeatablePerDaySectionKey_(key)) return;
      var score = labRowRichnessScore(row);
      var prev = bestByKey[key];
      if (!prev || score > prev.score) bestByKey[key] = { row: row, groupIdx: gi, score: score };
    });
  });
  Object.keys(bestByKey).forEach(function (key) {
    var winnerGroupIdx = bestByKey[key].groupIdx;
    groups.forEach(function (g, gi) {
      if (gi === winnerGroupIdx) return;
      g.resLabs = (g.resLabs || []).filter(function (row) {
        return labRowSectionKey(row) !== key;
      });
    });
  });
}

/**
 * Electrolitos (Na/Cl/Alb) de la toma más temprana del día que trae QS/ESC/PFHs propios.
 * Una gasometría no incluye estos valores; el AG/cAG se sigue pudiendo calcular con
 * el electrolito sérico de la primera extracción del día.
 * @param {object[]} sets
 * @returns {{na: unknown, cl: unknown, alb: unknown}|null}
 */
function dayElectrolyteFallback_(sets) {
  var best = null;
  (sets || []).forEach(function (set) {
    var e = extractElectrolytesFromResLabs((set && set.resLabs) || []);
    if (e.na == null && e.cl == null) return;
    var ms = labTimestampMsFromFechaHora(set && set.fecha, set && set.hora);
    if (ms == null) return;
    if (!best || ms < best.ms) best = { ms: ms, electrolytes: e };
  });
  return best ? best.electrolytes : null;
}

/** Rellena AG/cAG en gasometrías del día que no traen Na/Cl/Alb propios. */
function backfillGasoAnionGapAcrossDay_(groups, sets) {
  var fallback = dayElectrolyteFallback_(sets);
  if (!fallback) return;
  groups.forEach(function (g) {
    if (!resLabsHasGasometria(g.resLabs)) return;
    g.resLabs = reprocessLabResultLines_(g.resLabs, { fallbackElectrolytes: fallback });
  });
}

function newestMs(sets) {
  var best = -Infinity;
  (sets || []).forEach(function (set) {
    var ms = labTimestampMsFromFechaHora(set && set.fecha, set && set.hora);
    if (ms != null && ms > best) best = ms;
  });
  return best;
}

/** A row with the exact same text in two tomas of one day is one result: keep it in the earliest toma only. */
function dropRepeatedRowsInLaterGroups_(groups) {
  var seen = Object.create(null);
  groups
    .slice()
    .sort(function (a, b) {
      return newestMs(a.sets) - newestMs(b.sets);
    })
    .forEach(function (g) {
      var own = Object.create(null);
      g.resLabs = (g.resLabs || []).filter(function (row) {
        var k = String(row).split('\n')[0].toLowerCase().replace(/[^a-z0-9.]/g, '');
        if (k && seen[k]) return false;
        own[k] = true;
        return true;
      });
      Object.keys(own).forEach(function (row) {
        seen[row] = true;
      });
    });
}

/**
 * @param {object[]} sets one calendar day's history sets
 * @returns {Array<{ hora: string, tipoLabel: string, sets: object[], resLabs: string[], sourceText: string, bhExtras: object, refsBySection: object }>}
 */
/** Same day + same rows = same report. Drops repeats, and hour-less copies whose rows all sit in a timed report of that day. */
function dedupeSameDaySets_(list) {
  var timedRows = Object.create(null);
  list.forEach(function (set) {
    if (!horaKey(set)) return;
    var day = timedRows[dayKeyFromLabSet(set)] || (timedRows[dayKeyFromLabSet(set)] = Object.create(null));
    set.resLabs.forEach(function (row) {
      day[row] = true;
    });
  });
  var seen = Object.create(null);
  return list.filter(function (set) {
    var h = horaKey(set);
    var day = timedRows[dayKeyFromLabSet(set)];
    if (!h && day && set.resLabs.every(function (row) { return day[row]; })) return false;
    var k = dayKeyFromLabSet(set) + '\x01' + set.resLabs.join('\n') + '\x01' + h;
    if (seen[k]) return false;
    seen[k] = true;
    return true;
  });
}

/** One group never spans more than this, even when tomas chain 2 h apart. */
var MAX_GROUP_SPAN_MS = 3 * 60 * 60 * 1000;

/** Hour-less sets get their own group, and a timed group is cut once it spans over 3 h. */
function splitUntimedAndLongSpan_(clusters) {
  var out = [];
  clusters.forEach(function (cluster) {
    var timed = [];
    var untimed = [];
    cluster.forEach(function (set) {
      var ms = labTimestampMsFromFechaHora(set.fecha, set.hora);
      if (ms == null) untimed.push(set);
      else timed.push({ set: set, ms: ms });
    });
    timed.sort(function (a, b) {
      return a.ms - b.ms;
    });
    var part = [];
    var start = 0;
    timed.forEach(function (e) {
      if (part.length && e.ms - start > MAX_GROUP_SPAN_MS) {
        out.push(part);
        part = [];
      }
      if (!part.length) start = e.ms;
      part.push(e.set);
    });
    if (part.length) out.push(part);
    if (untimed.length) out.push(untimed);
  });
  return out;
}

var PRIOR_SECTIONS_ = { BH: 1, QS: 1, ESC: 1, PFHS: 1, LIPASA: 1 };
var PRIOR_NUM_RE_ = /^[<>]?-?\d+(?:\.\d+)?\*?$/;

/** «SEC|label» → value, for the number fields of one set's BH/QS/ESC/PFHs rows. */
function setFieldValues_(set) {
  var out = Object.create(null);
  ((set && set.resLabs) || []).forEach(function (row) {
    var m = String(row).match(/^([A-Za-z0-9]+)[\t:]\s*([\s\S]*)$/);
    if (!m || !PRIOR_SECTIONS_[m[1].toUpperCase()]) return;
    var toks = m[2].split(/\s+/).filter(Boolean);
    for (var i = 0; i < toks.length; i++) {
      if (toks[i + 1] !== undefined && !PRIOR_NUM_RE_.test(toks[i]) && PRIOR_NUM_RE_.test(toks[i + 1])) {
        out[m[1].toUpperCase() + '|' + toks[i]] = toks[i + 1].replace(/\*$/, '');
        i++;
      }
    }
  });
  return out;
}

/** In a group of several draws: for each field the newest value changed, the latest older value that differs. */
function priorByKeyForSets_(sets) {
  var prior = Object.create(null);
  if (!sets || sets.length < 2) return prior;
  var ordered = sets.slice().sort(function (a, b) {
    var ma = labTimestampMsFromFechaHora(a.fecha, a.hora);
    var mb = labTimestampMsFromFechaHora(b.fecha, b.hora);
    return (ma == null ? -Infinity : ma) - (mb == null ? -Infinity : mb) || 0;
  });
  var vals = ordered.map(setFieldValues_);
  var final = Object.create(null);
  vals.forEach(function (v) {
    Object.keys(v).forEach(function (k) {
      final[k] = v[k];
    });
  });
  Object.keys(final).forEach(function (k) {
    for (var i = vals.length - 1; i >= 0; i--) {
      if (vals[i][k] != null && vals[i][k] !== final[k]) {
        prior[k] = vals[i][k];
        return;
      }
    }
  });
  return prior;
}

export function clusterDayLabSets(sets) {
  var list = dedupeSameDaySets_(
    (sets || []).filter(function (set) {
      return set && set.resLabs && set.resLabs.length;
    })
  );
  if (!list.length) return [];
  var clusters = clusterByDayTipoAndTimeWindow(
    list,
    dayKeyFromLabSet,
    function (set) {
      return primaryTipoForLabSet(set.resLabs);
    },
    function (set) {
      return labTimestampMsFromFechaHora(set.fecha, set.hora);
    },
    // Only a gasometría-only report glues to the nearest labs: a full report that also has GASES is its own toma.
    function (set) {
      return primaryTipoForLabSet(set.resLabs) === 'gaso';
    }
  );
  var used = new Set();
  clusters.forEach(function (cluster) {
    cluster.forEach(function (set) {
      used.add(set);
    });
  });
  var leftover = list.filter(function (set) {
    return !used.has(set);
  });
  if (leftover.length) clusters.push(leftover);
  var groups = splitUntimedAndLongSpan_(clusters).map(function (cluster) {
    return {
      hora: clusterHoraLabel(cluster),
      tipoLabel: clusterTipoLabel(cluster),
      sets: cluster,
      resLabs: mergeClusterResLabs(cluster),
      sourceText: mergeClusterSourceText(cluster),
      bhExtras: mergeClusterBhExtras(cluster),
      refsBySection: mergeClusterRefs(cluster),
      priorByKey: priorByKeyForSets_(cluster),
    };
  });
  backfillGasoAnionGapAcrossDay_(groups, list);
  reconcileSingletonSectionsAcrossDay_(groups);
  dropRepeatedRowsInLaterGroups_(groups);
  groups.sort(function (a, b) {
    return newestMs(b.sets) - newestMs(a.sets);
  });
  return groups.filter(function (g) {
    return g.resLabs && g.resLabs.length;
  });
}

/**
 * Removes the shown line from the day's saved sets. A shown line can be merged or rewritten
 * (BH from two fragments, GASES with a backfilled AG), so it may match no saved row by text:
 * then every row of that section in the shown toma goes.
 * @returns {number} sets changed
 */
export function dropLabLine(daySets, text, groupSets) {
  var key = labRowSectionKey(text);
  var ids = groupSets && groupSets.map(function (s) { return String(s.id); });
  var inGroup = function (set) { return !ids || ids.indexOf(String(set.id)) >= 0; };
  var exact = daySets.some(function (set) { return inGroup(set) && set.resLabs.indexOf(text) >= 0; });
  var bySection = isMergeAcrossOccurrencesSectionKey(key) || (!exact && isRepeatablePerDaySectionKey_(key));
  var touched = 0;
  daySets.forEach(function (set) {
    var next = set.resLabs.filter(function (row) {
      return row !== text && !(bySection && inGroup(set) && labRowSectionKey(row) === key);
    });
    if (next.length === set.resLabs.length) return;
    set.resLabs = next;
    touched++;
  });
  return touched;
}

/**
 * @param {{ rows: Array<{ set: object }> }} day
 * @returns {{ view: ReturnType<typeof buildDayLabView>, newest: object, result: object } | null}
 */
export function pickLabworkGroup(groups) {
  var list = groups || [];
  for (var i = 0; i < list.length; i++) {
    if (list[i] && list[i].tipoLabel !== 'Cultivo' && list[i].resLabs && list[i].resLabs.length) {
      return list[i];
    }
  }
  return list[0] || null;
}

export function pickSomeSourceText(groups) {
  var list = groups || [];
  var i;
  for (i = 0; i < list.length; i++) {
    var some = String((list[i] && list[i].sourceText) || '').trim();
    if (some && looksLikeSomeLabReport(some)) return some;
  }
  for (i = 0; i < list.length; i++) {
    var any = String((list[i] && list[i].sourceText) || '').trim();
    if (any) return any;
  }
  return '';
}

export function buildDayOutputPayload(day) {
  var sets = (day && day.rows ? day.rows : []).map(function (row) {
    return row.set;
  });
  var view = buildDayLabView(sets);
  if (!view.groups.length) return null;
  var newest = view.groups[0];
  var labwork = pickLabworkGroup(view.groups) || newest;
  return {
    view: view,
    newest: newest,
    labwork: labwork,
    result: {
      fecha: view.fecha || (newest.sets[0] && newest.sets[0].fecha) || '',
      resLabs: labwork.resLabs,
      sourceText: pickSomeSourceText(view.groups) || labwork.sourceText || newest.sourceText,
      bhExtras: labwork.bhExtras,
      refsBySection: labwork.refsBySection,
    },
  };
}

export function buildDayLabView(sets) {
  var list = sets || [];
  var groups = clusterDayLabSets(list);
  var fecha = '';
  if (list[0] && list[0].fecha) fecha = String(list[0].fecha);
  return { groups: groups, fecha: fecha };
}

/**
 * @param {Array<{ dayKey: string, rows: Array }>} days
 * @param {string} ref day:… value or a set id
 * @param {(set: object, idx: number) => string} idFn
 */
export function findDayForHistoryRef(days, ref, idFn) {
  var list = days || [];
  if (!list.length) return null;
  var dayKey = parseDaySelectValue(ref);
  if (dayKey) {
    return (
      list.find(function (d) {
        return d.dayKey === dayKey;
      }) || null
    );
  }
  for (var i = 0; i < list.length; i++) {
    var found = list[i].rows.some(function (row) {
      return idFn(row.set, row.idx) === ref;
    });
    if (found) return list[i];
  }
  return null;
}

/**
 * @param {Array<{ dayKey: string, rows: Array }>} days
 * @param {string} [prefer] day:… value or set id
 * @param {(set: object, idx: number) => string} idFn
 */
export function resolveSelectedDayKey(days, prefer, idFn) {
  var list = days || [];
  if (!list.length) return '';
  if (prefer) {
    var fromPrefer = parseDaySelectValue(prefer);
    if (
      fromPrefer &&
      list.some(function (d) {
        return d.dayKey === fromPrefer;
      })
    ) {
      return fromPrefer;
    }
    var hit = findDayForHistoryRef(list, prefer, idFn);
    if (hit) return hit.dayKey;
  }
  return list[0].dayKey;
}

/** Drop every set that belongs to the day bucket (identity or id). */
export function filterOutDaySets(stored, day) {
  var remove = new Set(
    (day && day.rows ? day.rows : []).map(function (row) {
      return row.set;
    })
  );
  var removeIds = Object.create(null);
  remove.forEach(function (set) {
    if (set && set.id != null && String(set.id).trim() !== '') {
      removeIds[String(set.id)] = true;
    }
  });
  return (stored || []).filter(function (s) {
    if (remove.has(s)) return false;
    return !(s && s.id != null && removeIds[String(s.id)]);
  });
}
