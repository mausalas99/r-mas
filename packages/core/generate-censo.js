/**
 * Censo PDF compacto — tabla landscape (1–2 páginas para ~7–15 pacientes).
 * @typedef {{ num: string, cama: string, pacienteNombre: string, pacienteMeta?: string, dx?: string, meds?: string, signos?: string, signosCol?: string, ioCol?: string, labs?: string, accesos?: string, cultivos?: string, accCult?: string, pendientes?: string, sections?: { label: string, lines: string[] }[] }} CensoRow
 * @typedef {{ servicio?: string, mes?: string, fecha?: string, equipo?: string, rows?: CensoRow[] }} CensoPayload
 */

import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import { parseCamaCellForCenso, formatCamaCellLabel } from './public/js/censo-build.mjs';
import { classifyCensoTableLine, isCensoLab3Header } from './public/js/censo-table-style.mjs';
import { censoEmphasisSegments } from './public/js/censo-emphasis.mjs';
import {
  CENSO_OPTIONAL_COL_KEYS,
  resolveCensoColWeights,
} from './public/js/censo-table-columns.mjs';
import { pdfSafeLine, winAnsiSafeDeep } from './lib/pdf-safe-line.js';
import {
  layoutCensoLabDiagrams,
  censoLabDiagramsMinHeight,
} from './public/js/censo-labs-diagrams-layout.mjs';

const PAGE_W = 1008;
const PAGE_H = 612;
const MARGIN = 24;
/** Bloque título + subtítulo (debe coincidir con drawPageHeader). */
const DOC_HEADER_H = 40;
const FOOTER_H = 10;
const TABLE_HEAD_H = 22;
const FONT = 8.25;
const FONT_LABS = 7.25;
const FONT_HEAD = 8.5;
const FONT_TITLE = 11;
const LINE_H = 9;
const LINE_H_LABS = 8.4;
const ROW_PAD = 3;
const CELL_PAD_X = 4;

const COLORS = {
  ink: rgb(0.102, 0.137, 0.196),
  muted: rgb(0.361, 0.404, 0.471),
  rule: rgb(0.82, 0.85, 0.89),
  head: rgb(0.93, 0.95, 0.97),
  zebra: rgb(0.975, 0.98, 0.99),
  accent: rgb(0.29, 0.322, 0.91),
  white: rgb(1, 1, 1),
};

/** @param {string} colKey */
function isOptionalCol(colKey) {
  return CENSO_OPTIONAL_COL_KEYS.indexOf(colKey) >= 0;
}

/** @param {string[]} lines */
function isEmptyCellLines(lines) {
  return (
    !lines ||
    !lines.length ||
    (lines.length === 1 && (!lines[0] || lines[0] === '—'))
  );
}

/** Centrado horizontal del bloque en la celda. */
const CENTER_COLS = { num: true, paciente: true, dx: true, atb: true, meds: true };
/** Reducir tamaño antes de elipsis (evita «…» en # y cortes dentro de un fármaco). */
const SHRINK_FIT_COLS = { num: true, atb: true };
/** Sin partir líneas (solo saltos explícitos \\n). */
const NO_WRAP_COLS = { num: true, atb: true };
/** Envolver ancho completo; nunca elipsis por columna estrecha. */
const FULL_WRAP_COLS = { labs: true, pend: true, signos: true, dx: true, meds: true };
/** Cama en negrita. */
const BOLD_COLS = { cama: true };

/** @param {string} colKey */
function colFontSize(colKey) {
  if (colKey === 'labs') return FONT_LABS;
  if (colKey === 'atb' || colKey === 'meds') return 7.5;
  if (colKey === 'num' || colKey === 'cama') return 9;
  return FONT;
}

function colLineHeight(colKey) {
  if (colKey === 'labs') return LINE_H_LABS;
  return LINE_H;
}

/**
 * @param {import('pdf-lib').PDFPage} page
 * @param {string} text
 * @param {object} options
 */
function safeDrawText(page, text, options) {
  var t = pdfSafeLine(text);
  if (!t) return;
  page.drawText(t, options);
}

/**
 * @param {CensoRow[]} [rows]
 * @returns {{ cols: { key: string, title: string, w: number, maxLines: number }[], tableW: number, contentW: number, weights: typeof CENSO_COL_WEIGHTS }}
 */
function tableLayout(rows, hiddenCols) {
  var weights = resolveCensoColWeights(rows || [], hiddenCols);
  var contentW = PAGE_W - MARGIN * 2;
  var weightSum = weights.reduce(function (s, c) {
    return s + c.weight;
  }, 0);
  var cols = weights.map(function (col) {
    return {
      key: col.key,
      title: col.title,
      w: Math.round((col.weight / weightSum) * contentW),
    };
  });
  var tableW = cols.reduce(function (s, c) {
    return s + c.w;
  }, 0);
  var drift = contentW - tableW;
  if (drift !== 0) cols[cols.length - 1].w += drift;
  return { cols: cols, tableW: contentW, contentW: contentW, weights: weights };
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {string} text
 * @param {number} maxWidth
 * @param {number} fontSize
 * @returns {string[]}
 */
function wrapText(font, text, maxWidth, fontSize) {
  var words = String(text || '')
    .replace(/\r/g, '')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return [''];
  var lines = [];
  var line = '';
  words.forEach(function (word) {
    var test = line ? line + ' ' + word : word;
    if (font.widthOfTextAtSize(test, fontSize) <= maxWidth) {
      line = test;
    } else {
      if (line) lines.push(line);
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        var chunk = '';
        for (var i = 0; i < word.length; i++) {
          var next = chunk + word[i];
          if (font.widthOfTextAtSize(next, fontSize) > maxWidth && chunk) {
            // Prefer a break after / - . : so a date reads «12/09/» + «2026», not «12/09/20» + «26».
            var sep = chunk.slice(0, -1).search(/[/\-.:][^/\-.:]*$/);
            if (sep >= 1) {
              lines.push(chunk.slice(0, sep + 1));
              chunk = chunk.slice(sep + 1) + word[i];
            } else {
              lines.push(chunk);
              chunk = word[i];
            }
          } else {
            chunk = next;
          }
        }
        line = chunk;
      } else {
        line = word;
      }
    }
  });
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {string} text
 * @param {number} maxWidth
 * @param {number} [maxLines] — sin límite si es ≤ 0
 * @returns {string[]}
 */
function wrapCell(font, text, maxWidth, maxLines, fontSize) {
  var size = fontSize != null ? fontSize : FONT;
  var raw = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean);
  if (!raw.length) return ['—'];
  var lines = [];
  raw.forEach(function (block) {
    wrapText(font, pdfSafeLine(block), maxWidth, size).forEach(function (ln) {
      lines.push(pdfSafeLine(ln));
    });
  });
  if (!lines.length) return ['—'];
  if (maxLines > 0 && lines.length > maxLines) {
    var cut = lines.slice(0, maxLines);
    var last = cut[maxLines - 1];
    cut[maxLines - 1] =
      last.length > 3 && last.slice(-1) !== '…' ? last.slice(0, Math.max(1, last.length - 2)) + '…' : last;
    return cut;
  }
  return lines;
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {string} line
 * @param {number} maxWidth
 * @param {number} fontSize
 */
function fitLineToWidth(font, line, maxWidth, fontSize) {
  var s = pdfSafeLine(line);
  if (!s || font.widthOfTextAtSize(s, fontSize) <= maxWidth) return s || '—';
  var ell = '…';
  var max = s.length;
  while (max > 0 && font.widthOfTextAtSize(s.slice(0, max) + ell, fontSize) > maxWidth) {
    max -= 1;
  }
  return max > 0 ? s.slice(0, max) + ell : ell;
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {string} line
 * @param {number} maxWidth
 * @param {number} maxSize
 * @param {number} [minSize]
 * @returns {{ text: string, size: number, textW: number }}
 */
function fitLineShrinkToWidth(font, line, maxWidth, maxSize, minSize) {
  minSize = minSize != null ? minSize : 6;
  var s = pdfSafeLine(line) || '—';
  var size = maxSize;
  while (size >= minSize) {
    var w = font.widthOfTextAtSize(s, size);
    if (w <= maxWidth) {
      return { text: s, size: size, textW: w };
    }
    size -= 0.25;
  }
  var fitted = fitLineToWidth(font, s, maxWidth, minSize);
  return {
    text: fitted,
    size: minSize,
    textW: font.widthOfTextAtSize(fitted, minSize),
  };
}

/**
 * @param {CensoRow} row
 * @returns {Record<string, string>}
 */
function formatPacienteCellText(row) {
  var lines = [String(row.pacienteNombre || '—').trim() || '—'];
  var meta = String(row.pacienteMeta || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean);
  meta.forEach(function (l) {
    lines.push(l);
  });
  return lines.join('\n');
}

function rowCells(row) {
  var pac = formatPacienteCellText(row);
  var accesos = row.accesos || pickSection(row, 'Accesos');
  var cultivos = row.cultivos || pickSection(row, 'Cultivos');
  if (!accesos && !cultivos && row.accCult) {
    accesos = row.accCult;
  }
  var pend = row.pendientes || pickSection(row, 'Pendientes');
  var signos = String(row.signosCol || '').trim();
  var io = String(row.ioCol || '').trim();
  if (!signos && !io) {
    signos = row.signos || pickSection(row, 'Signos / I-O') || pickSection(row, 'Signos / Estado actual');
  }
  var signosIo = [signos, io].filter(Boolean).join('\n');

  return {
    num: String(row.num || ''),
    cama: String(row.cama || '—'),
    paciente: pac,
    dx: row.dx || pickSection(row, 'Diagnósticos'),
    atb: row.atb || pickSection(row, 'Antibióticos'),
    meds: row.meds || pickSection(row, 'Medicamentos'),
    labs: row.labs || pickSection(row, 'Laboratorios'),
    signos: signosIo,
    accesos: accesos,
    cultivos: row.cultivosHidden ? '' : cultivos,
    pend: pend,
  };
}

/**
 * @param {CensoRow} row
 * @param {string} label
 */
function pickSection(row, label) {
  var sec = (row.sections || []).find(function (s) {
    return s.label === label;
  });
  return sec ? sec.lines.join('\n') : '';
}

/**
 * Lines that fit in a cell of height rowH: the last baseline stays above the bottom padding.
 * @param {number} rowH
 * @param {string} colKey
 * @returns {number}
 */
function maxLinesInRow(rowH, colKey) {
  return Math.max(1, Math.floor((rowH - ROW_PAD * 2 - colFontSize(colKey)) / colLineHeight(colKey)) + 1);
}

/** Cut lines that do not fit; the last kept line becomes «+N más», N = lines hidden. */
function cutLinesWithMark(lines, max) {
  if (lines.length <= max) return lines;
  var keep = lines.slice(0, max - 1);
  return keep.concat(['+' + (lines.length - keep.length) + ' más']);
}

function cellLinesUnbounded(font, fontBold, text, innerW, colKey) {
  if (isOptionalCol(colKey) && !String(text || '').trim()) return [];
  if (FULL_WRAP_COLS[colKey] || colKey === 'paciente') {
    return wrapCensusCellLines(font, fontBold, text, innerW, 0, colKey);
  }
  if (SHRINK_FIT_COLS[colKey] || NO_WRAP_COLS[colKey]) {
    return splitCellLinesNoWrap(text, colKey);
  }
  var measureFont = BOLD_COLS[colKey] ? fontBold : font;
  return wrapCell(measureFont, text, innerW, 0, colFontSize(colKey));
}

/**
 * Una línea de salida por línea de entrada (sin partir palabras en varias filas).
 * @param {string} text
 * @returns {string[]}
 */
function splitCellLinesNoWrap(text, colKey) {
  var normalized = String(text || '').replace(/\r/g, '');
  // ATB/Meds: datos guardados antes de que el «Día N» pasara a línea propia
  // siguen con " · " en un solo renglón — seguiría cortándose con elipsis.
  if (colKey === 'atb' || colKey === 'meds') {
    normalized = normalized.replace(/\s*·\s*(?=Día\s*\d)/gi, '\n');
  }
  var raw = normalized
    .split('\n')
    .map(function (l) {
      return pdfSafeLine(l);
    })
    .filter(Boolean);
  if (!raw.length) {
    if (colKey && isOptionalCol(colKey)) return [];
    return ['—'];
  }
  return raw;
}

/**
 * Labs: envolver con la misma fuente que drawCellText (bold en paneles/fecha).
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 * @param {string} text
 * @param {number} innerW
 * @param {number} [maxLines] — ≤ 0 sin límite
 * @returns {string[]}
 */
function wrapLabsCellLines(font, fontBold, text, innerW, maxLines) {
  var raw = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean);
  if (!raw.length) return ['—'];
  var fs = colFontSize('labs');
  var lines = [];
  raw.forEach(function (block, idx) {
    var role = classifyCensoTableLine(block, 'labs', idx);
    var useBold = role === 'lab-date' || role === 'lab-panel';
    var measureFont = useBold ? fontBold : font;
    wrapText(measureFont, pdfSafeLine(block), innerW, fs).forEach(function (ln) {
      lines.push(pdfSafeLine(ln));
    });
  });
  if (!lines.length) return ['—'];
  if (maxLines > 0 && lines.length > maxLines) {
    return lines.slice(0, maxLines);
  }
  return lines;
}

const LABS3D_GAP = 6;
const LABS3D_MAX_COLS = 4;

/**
 * Labs 3 días: dos sub-columnas del mismo ancho; se llena la primera y luego la segunda.
 * Corte permitido en cualquier línea salvo justo después de un encabezado de sección.
 * @returns {{ cols: string[][], subW: number }}
 */
function labs3dColumns(font, fontBold, text, innerW) {
  var fs = colFontSize('labs');
  var raw = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return pdfSafeLine(l.trim());
    })
    .filter(Boolean);
  var maxW = raw.reduce(function (m, l) {
    return Math.max(m, font.widthOfTextAtSize(l, fs));
  }, 0);
  var n = Math.max(1, Math.min(LABS3D_MAX_COLS, Math.floor((innerW + LABS3D_GAP) / (Math.min(maxW, innerW) + LABS3D_GAP))));
  var subW = (innerW - LABS3D_GAP * (n - 1)) / n;
  var items = [];
  String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean)
    .forEach(function (block) {
      var hdr = isCensoLab3Header(block);
      wrapText(font, pdfSafeLine(block), subW, colFontSize('labs')).forEach(function (ln) {
        items.push({ ln: pdfSafeLine(ln), hdr: hdr });
      });
    });
  var target = Math.ceil(items.length / n);
  var chunks = [[]];
  items.forEach(function (it, i) {
    var cur = chunks[chunks.length - 1];
    if (chunks.length < n && cur.length >= target && i > 0 && !items[i - 1].hdr) chunks.push([]);
    chunks[chunks.length - 1].push(it.ln);
  });
  return { cols: chunks, subW: subW };
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {string} text
 * @param {number} innerW
 * @param {number} maxLines
 * @param {number} fontSize
 * @returns {string[]}
 */
function wrapPlainCellLines(font, text, innerW, maxLines, fontSize) {
  var raw = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean);
  if (!raw.length) return ['—'];
  var lines = [];
  raw.forEach(function (block) {
    wrapText(font, pdfSafeLine(block), innerW, fontSize).forEach(function (ln) {
      lines.push(pdfSafeLine(ln));
    });
  });
  if (!lines.length) return ['—'];
  if (maxLines > 0 && lines.length > maxLines) {
    return lines.slice(0, maxLines);
  }
  return lines;
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 * @param {string} text
 * @param {number} innerW
 * @param {number} maxLines
 * @param {string} colKey
 * @returns {string[]}
 */
function wrapPacienteCellLines(font, fontBold, text, innerW, maxLines) {
  var raw = String(text || '')
    .replace(/\r/g, '')
    .split('\n')
    .map(function (l) {
      return l.trim();
    })
    .filter(Boolean);
  if (!raw.length) return ['—'];
  var lines = [];
  raw.forEach(function (block, idx) {
    var fs = colFontSize('paciente');
    var measureFont = idx === 0 ? fontBold : font;
    if (idx === 0) {
      wrapText(measureFont, pdfSafeLine(block), innerW, fs).forEach(function (ln) {
        lines.push(pdfSafeLine(ln));
      });
      return;
    }
    lines.push(pdfSafeLine(block));
  });
  if (!lines.length) return ['—'];
  if (maxLines > 0 && lines.length > maxLines) {
    return lines.slice(0, maxLines);
  }
  return lines;
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 * @param {string} text
 * @param {number} innerW
 * @param {number} maxLines
 * @param {string} colKey
 * @returns {string[]}
 */
function wrapCensusCellLines(font, fontBold, text, innerW, maxLines, colKey) {
  if (colKey === 'paciente') {
    return wrapPacienteCellLines(font, fontBold, text, innerW, maxLines);
  }
  if (colKey === 'labs') {
    return wrapLabsCellLines(font, fontBold, text, innerW, maxLines);
  }
  return wrapPlainCellLines(font, text, innerW, maxLines, colFontSize(colKey));
}

/**
 * @param {string} colKey
 * @param {number} lineCount
 * @returns {number}
 */
function rowHeightForColLines(colKey, lineCount) {
  if (!lineCount) return ROW_PAD * 2;
  return ROW_PAD * 2 + lineCount * colLineHeight(colKey);
}

/**
 * @param {number} lineCount
 * @param {string} [tallestColKey]
 * @returns {number}
 */
function rowHeightForLineCount(lineCount, tallestColKey) {
  var lh = tallestColKey ? colLineHeight(tallestColKey) : LINE_H;
  return ROW_PAD * 2 + Math.max(1, lineCount) * lh;
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 * @param {CensoRow} row
 * @param {{ cols: { key: string, w: number }[] }} layout
 * @returns {number}
 */
function measureRowLineCount(font, fontBold, row, layout) {
  var cells = rowCells(row);
  var maxLines = 1;
  var tallestCol = 'labs';
  layout.cols.forEach(function (col) {
    if (col.key === 'cama') return;
    var innerW = col.w - CELL_PAD_X * 2;
    var lines;
    if (SHRINK_FIT_COLS[col.key] || NO_WRAP_COLS[col.key]) {
      lines = splitCellLinesNoWrap(cells[col.key] || '', col.key);
    } else {
      lines = cellLinesUnbounded(font, fontBold, cells[col.key] || '', innerW, col.key);
    }
    if (isOptionalCol(col.key) && isEmptyCellLines(lines)) {
      return;
    }
    var count = Math.max(1, lines.length);
    if (count > maxLines) {
      maxLines = count;
      tallestCol = col.key;
    }
  });
  return { lineCount: maxLines, tallestCol: tallestCol };
}

const DIAGRAM_GAP = 4;

/** Labs cell floor in diagram mode: date line + every diagram on one line. */
function labsDiagramsHeight(row, innerW) {
  var d = row.labsDiagrams;
  return (d.fecha ? LINE_H_LABS : 0) + censoLabDiagramsMinHeight(d.images, innerW, DIAGRAM_GAP);
}

/** Date on top, then the diagrams grown to fill the rest of the cell. */
function drawLabsDiagrams(page, row, x, yTop, innerW, rowH, fontBold) {
  var d = row.labsDiagrams;
  var top = yTop - ROW_PAD;
  if (d.fecha) {
    safeDrawText(page, d.fecha, { x: x, y: top - FONT_LABS, size: FONT_LABS, font: fontBold, color: COLORS.accent });
    top -= LINE_H_LABS;
  }
  var boxH = top - (yTop - rowH + ROW_PAD);
  layoutCensoLabDiagrams(d.images, innerW, boxH, DIAGRAM_GAP).forEach(function (p, i) {
    page.drawImage(d.images[i].pdfImage, { x: x + p.x, y: top - p.y - p.h, width: p.w, height: p.h });
  });
}

/**
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 * @param {CensoRow} row
 * @param {{ cols: { key: string, w: number }[] }} layout
 * @returns {number}
 */
function measureRowHeight(font, fontBold, row, layout) {
  var cells = rowCells(row);
  var maxH = rowHeightForLineCount(1, 'labs');
  layout.cols.forEach(function (col) {
    if (col.key === 'cama') return;
    var innerW = col.w - CELL_PAD_X * 2;
    var lines;
    if (col.key === 'labs' && row.labs3d && !row.labsDiagrams) {
      var c2 = labs3dColumns(font, fontBold, cells.labs, innerW);
      lines = new Array(c2.cols.reduce(function (m, c) { return Math.max(m, c.length); }, 1));
    } else if (SHRINK_FIT_COLS[col.key] || NO_WRAP_COLS[col.key]) {
      lines = splitCellLinesNoWrap(cells[col.key] || '', col.key);
    } else {
      lines = cellLinesUnbounded(font, fontBold, cells[col.key] || '', innerW, col.key);
    }
    if (isOptionalCol(col.key) && isEmptyCellLines(lines)) {
      return;
    }
    var colH = rowHeightForColLines(col.key, Math.max(1, lines.length));
    if (col.key === 'labs' && row.labsDiagrams) colH = ROW_PAD * 2 + labsDiagramsHeight(row, innerW);
    if (colH > maxH) maxH = colH;
  });
  return maxH;
}

/**
 * @param {import('pdf-lib').PDFPage} page
 * @param {number} yTop
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 */
function drawColumnGuides(page, x, yBottom, height, cols) {
  var tx = x;
  for (var i = 0; i < cols.length - 1; i++) {
    tx += cols[i].w;
    page.drawLine({
      start: { x: tx, y: yBottom },
      end: { x: tx, y: yBottom + height },
      thickness: 0.25,
      color: COLORS.rule,
    });
  }
}

/**
 * Texto vertical centrado en la celda; reduce tamaño si no cabe en la altura.
 * @param {import('pdf-lib').PDFPage} page
 * @param {string} text
 * @param {number} boxX
 * @param {number} boxY
 * @param {number} boxW
 * @param {number} boxH
 * @param {import('pdf-lib').PDFFont} f
 * @param {number} maxSize
 * @param {import('pdf-lib').Color} [color]
 */
/**
 * @param {{ minSize?: number, allowTruncate?: boolean, valign?: 'top'|'center' }} [opts]
 */
function drawTextVerticalInBox(page, text, boxX, boxY, boxW, boxH, f, maxSize, color, opts) {
  var o = opts || {};
  var minSize = o.minSize != null ? o.minSize : 6;
  var valign = o.valign === 'top' ? 'top' : 'center';
  var s = pdfSafeLine(text) || '—';
  var pad = 3;
  var maxAlong = Math.max(minSize * 2, boxH - pad * 2);
  var size = maxSize;
  while (size > minSize && f.widthOfTextAtSize(s, size) > maxAlong) {
    size -= 0.25;
  }
  if (o.allowTruncate && f.widthOfTextAtSize(s, size) > maxAlong) {
    while (s.length > 1 && f.widthOfTextAtSize(s, size) > maxAlong) {
      s = s.slice(0, -1);
    }
    if (s.length > 1 && s !== String(text || '').trim()) s += '…';
  }
  var along = f.widthOfTextAtSize(s, size);
  var thick = f.heightAtSize(size);
  var bboxW = thick;
  var bboxH = along;
  var cx = boxX + boxW / 2;
  var cy = boxY + boxH / 2;
  var x = cx - bboxW / 2;
  var y = valign === 'top' ? boxY + boxH - pad - bboxH : cy - bboxH / 2;
  safeDrawText(page, s, {
    x: x,
    y: y,
    size: size,
    font: f,
    rotate: degrees(90),
    color: color || COLORS.accent,
  });
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function drawTableHeader(page, yTop, font, fontBold, layout) {
  var x = MARGIN;
  var cols = layout.cols;
  var headTop = yTop - TABLE_HEAD_H;
  page.drawRectangle({
    x: x,
    y: headTop,
    width: layout.tableW,
    height: TABLE_HEAD_H,
    color: COLORS.head,
    borderColor: COLORS.rule,
    borderWidth: 0.5,
  });
  var tx = x;
  cols.forEach(function (col) {
    var title = col.title;
    var headSize = col.key === 'labs' || col.key === 'atb' || col.key === 'meds' ? 7.5 : FONT_HEAD;
    var lines = wrapText(fontBold, pdfSafeLine(title), col.w - 4, headSize);
    if (!lines.length) lines = [title];
    var blockH = lines.length * (headSize + 1);
    var y0 = headTop + (TABLE_HEAD_H - blockH) / 2 + headSize - 1;
    lines.forEach(function (line, i) {
      var tw = fontBold.widthOfTextAtSize(line, headSize);
      safeDrawText(page, line, {
        x: tx + (col.w - tw) / 2,
        y: y0 - i * (headSize + 1),
        size: headSize,
        font: fontBold,
        color: COLORS.accent,
      });
    });
    tx += col.w;
  });
}

/**
 * @param {string} colKey
 * @param {string} role
 * @param {number} lineIndex
 * @returns {{ font: import('pdf-lib').PDFFont, color: import('pdf-lib').RGB, size: number }}
 */
function cellLineStyle(font, fontBold, colKey, role, _lineIndex) {
  var size = colFontSize(colKey);
  if (role === 'muted') {
    return { font: font, color: COLORS.muted, size: Math.max(7, size - 0.5) };
  }
  if (role === 'lab-date') {
    return { font: font, color: COLORS.accent, size: size };
  }
  if (role === 'emphasis') {
    return { font: fontBold, color: COLORS.ink, size: size };
  }
  if (colKey === 'num' || colKey === 'cama') {
    return { font: fontBold, color: COLORS.accent, size: size };
  }
  if (BOLD_COLS[colKey]) {
    return { font: fontBold, color: COLORS.ink, size: size };
  }
  return { font: font, color: COLORS.ink, size: size };
}

function drawCellText(page, lines, tx, colW, innerW, yTop, rowH, font, fontBold, colKey, valignTop) {
  if (!lines || !lines.length) return;
  var centered = !!CENTER_COLS[colKey];
  var lineStep = colLineHeight(colKey);
  var shown = cutLinesWithMark(lines, maxLinesInRow(rowH, colKey));
  var markAt = shown === lines ? -1 : shown.length - 1;
  var toDraw = [];
  shown.forEach(function (ln, idx) {
    if (idx === markAt) {
      var markText = fitLineToWidth(font, ln, innerW, colFontSize(colKey));
      var markSize = colFontSize(colKey);
      toDraw.push({ mark: true, fitted: markText, textW: font.widthOfTextAtSize(markText, markSize), style: { font: font, color: COLORS.muted, size: markSize } });
      return;
    }
    var role = classifyCensoTableLine(ln, colKey, idx);
    var style = cellLineStyle(font, fontBold, colKey, role, idx);
    if (valignTop && colKey === 'labs' && isCensoLab3Header(ln)) style = { font: fontBold, color: COLORS.ink, size: style.size };
    var useShrink = !!SHRINK_FIT_COLS[colKey];
    var fit;
    if (useShrink) {
      fit = fitLineShrinkToWidth(style.font, ln, innerW, style.size, colKey === 'num' ? 7 : 6);
    } else if (FULL_WRAP_COLS[colKey]) {
      var plain = pdfSafeLine(ln) || '—';
      fit = {
        text: plain,
        size: style.size,
        textW: style.font.widthOfTextAtSize(plain, style.size),
      };
    } else {
      var fitted = fitLineToWidth(style.font, ln, innerW, style.size);
      fit = {
        text: fitted,
        size: style.size,
        textW: style.font.widthOfTextAtSize(fitted, style.size),
      };
    }
    toDraw.push({
      fitted: fit.text,
      textW: fit.textW,
      style: { font: style.font, color: style.color, size: fit.size },
    });
  });
  if (!toDraw.length) return;
  if (
    toDraw.length === 1 &&
    toDraw[0].fitted === '—' &&
    colKey !== 'num' &&
    colKey !== 'cama' &&
    !isOptionalCol(colKey)
  ) {
    toDraw[0].style = {
      font: font,
      color: COLORS.muted,
      size: toDraw[0].style.size,
    };
  }
  var blockH = toDraw.length * lineStep;
  var innerH = rowH - ROW_PAD * 2;
  var y = yTop - ROW_PAD - (valignTop ? 0 : (innerH - blockH) / 2) - toDraw[0].style.size;
  toDraw.forEach(function (item) {
    var x = centered ? tx + (colW - item.textW) / 2 : tx + CELL_PAD_X;
    if (!item.mark && (colKey === 'labs' || colKey === 'signos')) {
      // Negrita solo en valores anormales: se dibuja por tramos.
      censoEmphasisSegments(colKey, item.fitted).forEach(function (sg) {
        var f = sg.bold ? fontBold : item.style.font;
        var spaceW = f.widthOfTextAtSize(' ', item.style.size);
        var body = sg.text.trim();
        var lead = sg.text.length - sg.text.trimStart().length;
        var trail = sg.text.length - lead - body.length;
        x += lead * spaceW;
        safeDrawText(page, body, { x: x, y: y, size: item.style.size, font: f, color: item.style.color });
        x += (body ? f.widthOfTextAtSize(pdfSafeLine(body), item.style.size) : 0) + trail * spaceW;
      });
      y -= lineStep;
      return;
    }
    safeDrawText(page, item.fitted, {
      x: x,
      y: y,
      size: item.style.size,
      font: item.style.font,
      color: item.style.color,
    });
    y -= lineStep;
  });
}

function drawTableRow(page, row, yTop, rowH, font, fontBold, zebra, layout) {
  var x = MARGIN;
  var cols = layout.cols;
  var yBottom = yTop - rowH;
  page.drawRectangle({
    x: x,
    y: yBottom,
    width: layout.tableW,
    height: rowH,
    color: zebra ? COLORS.zebra : COLORS.white,
    borderColor: COLORS.rule,
    borderWidth: 0.35,
  });
  drawColumnGuides(page, x, yBottom, rowH, cols);

  var cells = rowCells(row);
  var tx = x;
  cols.forEach(function (col) {
    if (col.key === 'cama') {
      var label = formatCamaCellLabel(parseCamaCellForCenso(cells.cama));
      drawTextVerticalInBox(
        page,
        label,
        tx,
        yBottom + ROW_PAD,
        col.w,
        rowH - ROW_PAD * 2,
        fontBold,
        10,
        COLORS.accent,
        { minSize: 7, valign: 'center', allowTruncate: true }
      );
      tx += col.w;
      return;
    }
    var innerW = col.w - CELL_PAD_X * 2;
    if (col.key === 'labs' && row.labsDiagrams) {
      drawLabsDiagrams(page, row, tx + CELL_PAD_X, yTop, innerW, rowH, fontBold);
      tx += col.w;
      return;
    }
    var cellText = cells[col.key] || '';
    if (col.key === 'labs' && row.labs3d) {
      var c2 = labs3dColumns(font, fontBold, cellText, innerW);
      c2.cols.forEach(function (colLines, k) {
        drawCellText(page, colLines, tx + k * (c2.subW + LABS3D_GAP), col.w, c2.subW, yTop, rowH, font, fontBold, 'labs', true);
      });
      tx += col.w;
      return;
    }
    var lines = cellLinesUnbounded(font, fontBold, cellText, innerW, col.key);
    drawCellText(page, lines, tx, col.w, innerW, yTop, rowH, font, fontBold, col.key);
    tx += col.w;
  });
}

/**
 * @param {import('pdf-lib').PDFPage} page
 * @param {CensoPayload} data
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 */
function drawPageHeader(page, data, font, fontBold) {
  var titleLine = String(data.titleLine || 'Censo de Sala').trim();
  var equipoLine = String(data.equipoLine || data.equipo || '').trim();
  var mes = String(data.mes || '').trim();
  var fecha = String(data.fecha || '').trim();

  safeDrawText(page, titleLine, {
    x: MARGIN,
    y: PAGE_H - MARGIN - 2,
    size: FONT_TITLE,
    font: fontBold,
    color: COLORS.ink,
  });

  if (mes) {
    var mesW = fontBold.widthOfTextAtSize(pdfSafeLine(mes), 10);
    safeDrawText(page, mes, {
      x: PAGE_W / 2 - mesW / 2,
      y: PAGE_H - MARGIN - 3,
      size: 10,
      font: fontBold,
      color: COLORS.accent,
    });
  }

  if (fecha) {
    var fechaW = font.widthOfTextAtSize(pdfSafeLine(fecha), FONT_HEAD);
    safeDrawText(page, fecha, {
      x: PAGE_W - MARGIN - fechaW,
      y: PAGE_H - MARGIN - 2,
      size: FONT_HEAD,
      font: font,
      color: COLORS.muted,
    });
  }

  if (equipoLine) {
    safeDrawText(page, equipoLine, {
      x: MARGIN,
      y: PAGE_H - MARGIN - 16,
      size: FONT,
      font: font,
      color: COLORS.muted,
    });
  }
}

/**
 * @param {Record<string, unknown>} header
 * @returns {string}
 */
function buildEquipoLine(header) {
  if (header.equipoLine) return String(header.equipoLine).trim();
  var parts = [];
  var maestro = header.maestro || header.profesor;
  if (maestro) parts.push(String(maestro));
  if (header.r4) parts.push(String(header.r4));
  if (header.r2) parts.push(String(header.r2));
  if (header.r1a) parts.push(String(header.r1a));
  else if (header.r1) parts.push(String(header.r1));
  if (header.r1b) parts.push(String(header.r1b));
  return parts.filter(Boolean).join(' · ');
}

/**
 * @param {CensoPayload & { header?: Record<string, unknown> }} raw
 * @returns {CensoPayload}
 */
function normalizePayload(raw) {
  raw = winAnsiSafeDeep(raw || {});
  var header = raw.header || {};
  var titleLine = String(header.titleLine || '').trim();
  if (!titleLine) {
    var ubic = String(header.ubicacion || header.torre || header.sala || '').trim();
    if (/^torre/i.test(ubic)) titleLine = 'Censo de Torre HU';
    else {
      titleLine = 'Censo de Sala';
      if (ubic) titleLine += ' ' + ubic;
    }
  }
  return {
    servicio: String(raw.servicio || header.servicio || '').trim(),
    titleLine: titleLine,
    mes: String(header.mes || raw.mes || '').trim(),
    fecha: String(header.fecha || raw.fecha || '').trim(),
    equipoLine: String(header.equipoLine || raw.equipo || buildEquipoLine(header)).trim(),
    equipo: String(header.equipoLine || raw.equipo || buildEquipoLine(header)).trim(),
    rows: raw.rows || [],
    hiddenCols: Array.isArray(header.hiddenCols) ? header.hiddenCols : [],
  };
}

/**
 * @returns {{ tableTop: number, tableBottom: number, availH: number }}
 */
function pageTableMetrics() {
  var tableTop = PAGE_H - MARGIN - DOC_HEADER_H;
  var tableBottom = MARGIN + FOOTER_H;
  var availH = tableTop - TABLE_HEAD_H - tableBottom;
  return { tableTop: tableTop, tableBottom: tableBottom, availH: availH };
}

/**
 * Agrupa filas en páginas: altura por contenido (labs largos → fila más alta).
 * @param {CensoRow[]} rows
 * @param {import('pdf-lib').PDFFont} font
 * @param {import('pdf-lib').PDFFont} fontBold
 * @param {{ cols: { key: string, w: number }[] }} layout
 */
function layoutRows(rows, font, fontBold, layout) {
  var metrics = pageTableMetrics();
  var availH = metrics.availH;
  var minRowH = rowHeightForLineCount(1, 'labs');
  var pages = [];
  var current = null;

  function flush() {
    if (current && current.rows.length) pages.push(current);
    current = null;
  }

  (rows || []).forEach(function (row) {
    var rowH = measureRowHeight(font, fontBold, row, layout);

    if (!current) {
      current = { rows: [], heights: [], metrics: metrics };
    } else {
      var used = current.heights.reduce(function (s, h) {
        return s + h;
      }, 0);
      if (used + rowH > availH) {
        flush();
        current = { rows: [], heights: [], metrics: metrics };
      }
    }

    current.rows.push(row);
    // A row taller than one page is drawn page-high; drawCellText marks its cut cells «+N más».
    current.heights.push(Math.min(availH, Math.max(minRowH, rowH)));
  });

  flush();
  if (!pages.length) {
    pages.push({ rows: [], heights: [], metrics: metrics });
  }
  return pages;
}

/**
 * @param {CensoPayload & { header?: Record<string, unknown> }} payload
 * @returns {Promise<Uint8Array>}
 */
export async function renderCensusPdf(payload) {
  var data = normalizePayload(payload);
  var pdfDoc = await PDFDocument.create();
  var font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  var fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  var rows = data.rows || [];
  for (var row of rows) {
    if (!row.labsDiagrams) continue;
    try {
      for (var img of row.labsDiagrams.images) img.pdfImage = await pdfDoc.embedPng(img.dataUrl);
    } catch {
      delete row.labsDiagrams; // bad image: text labs kept
    }
  }
  var tbl = tableLayout(rows, data.hiddenCols);
  var layouts = layoutRows(rows, font, fontBold, tbl);

  layouts.forEach(function (layout, pageIdx) {
    var page = pdfDoc.addPage([PAGE_W, PAGE_H]);
    var metrics = layout.metrics;
    drawPageHeader(page, data, font, fontBold);
    var y = metrics.tableTop;
    drawTableHeader(page, y, font, fontBold, tbl);
    y -= TABLE_HEAD_H;

    layout.rows.forEach(function (row, i) {
      var rowH = layout.heights[i];
      drawTableRow(page, row, y, rowH, font, fontBold, i % 2 === 1, tbl);
      y -= rowH;
    });

    var label = 'Pág. ' + (pageIdx + 1) + '/' + layouts.length;
    safeDrawText(page, label, {
      x: PAGE_W - MARGIN - font.widthOfTextAtSize(pdfSafeLine(label), 6),
      y: MARGIN - 4,
      size: 6,
      font: font,
      color: COLORS.muted,
    });
  });

  return pdfDoc.save();
}

export {
  layoutRows,
  measureRowLineCount,
  measureRowHeight,
  rowHeightForLineCount,
  pageTableMetrics,
  tableLayout,
  wrapLabsCellLines,
  wrapPlainCellLines,
  wrapPacienteCellLines,
  splitCellLinesNoWrap,
};
