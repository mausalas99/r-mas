import {
  filterRowsByDateRange,
  pageIndicatesNoSearchResults,
  parseFechaSolicitudMs,
} from './portal-html.mjs';
import {
  createTempRunDir,
  writeTempPdf,
  deleteTempFile,
  deleteTempRunDir,
} from './temp-run.mjs';
import {
  looksLikeExtractedSome,
} from './pdf-text.mjs';
import { createLabRepoPortalClient } from './portal-client.mjs';
import { downloadPdfForRow, fetchReportTextForRow } from './portal-select.mjs';

function coerceDate(value) {
  if (value instanceof Date) return value;
  return new Date(value);
}

function buildDefaultDeps(baseUrl) {
  const client = createLabRepoPortalClient({ baseUrl });
  let lastPageHtml = '';

  return {
    searchByRegistro: async (registro) => {
      const { rows, pageHtml } = await client.searchByRegistro(registro);
      lastPageHtml = pageHtml;
      return { rows, pageHtml };
    },
    downloadPdfForRow: (row) => downloadPdfForRow(client, row, lastPageHtml),
    fetchReportTextForRow: (row) => fetchReportTextForRow(client, row, lastPageHtml),
    extractText: async (buf) => String(buf || ''),
    createTempRunDir,
    writeTempPdf,
    deleteTempFile,
    deleteTempRunDir,
  };
}

/** The portal may answer with another patient's report; ask this many times in total. */
const REPORT_ATTEMPTS = 3;
const RETRY_DELAY_MS = 400;

/** Chart number without its "-N" suffix: "9000002" and "9000002-2" are one patient. */
function registroBase(registro) {
  return String(registro || '').trim().split('-')[0].trim();
}

function isForeignReport(text, registro) {
  const match = String(text || '').match(/Expediente\s*:\s*(\d+)/i);
  return !!match && match[1] !== registroBase(registro);
}

async function fetchRowText(runDeps, row) {
  return runDeps.fetchReportTextForRow
    ? runDeps.fetchReportTextForRow(row)
    : runDeps.extractText(await runDeps.downloadPdfForRow(row));
}

/**
 * Ask again when the report belongs to another chart number. A report that
 * stays foreign is returned as it is: the mix guard must show it, not lose it.
 */
async function fetchOwnReportText(runDeps, row, registro) {
  let text = await fetchRowText(runDeps, row);
  for (let attempt = 1; attempt < REPORT_ATTEMPTS && isForeignReport(text, registro); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, (runDeps.retryDelayMs ?? RETRY_DELAY_MS) * attempt));
    try {
      text = await fetchRowText(runDeps, row);
    } catch {
      break;
    }
  }
  return text;
}

/**
 * @param {{ registro: string, desde: Date | string, hasta: Date | string, baseUrl?: string }} opts
 * @param {object} [deps]
 * @returns {Promise<{ studies: object[], errors: object[] }>}
 */
export async function runLabRepoFetch(opts, deps) {
  const runDeps = deps || buildDefaultDeps(opts.baseUrl);
  const dir = runDeps.createTempRunDir();
  /** @type {{ folio: string, fechaSolicitud: string, tipo: string, departamento: string, text: string }[]} */
  const studies = [];
  /** @type {{ folio: string, message: string }[]} */
  const errors = [];

  try {
    const searchResult = await runDeps.searchByRegistro(opts.registro);
    const rows = searchResult.rows || searchResult;
    const pageHtml = searchResult.pageHtml || '';

    if (!rows.length) {
      const message = pageIndicatesNoSearchResults(pageHtml)
        ? 'no-search-results'
        : 'no-search-results';
      return { studies: [], errors: [{ folio: '', message }] };
    }

    const filtered = filterRowsByDateRange(
      rows,
      coerceDate(opts.desde),
      coerceDate(opts.hasta)
    );

    if (!filtered.length) {
      return {
        studies: [],
        errors: [{
          folio: '',
          message: 'no-rows-in-range',
          totalRows: rows.length,
        }],
      };
    }

    for (const row of filtered) {
      try {
        const text = await fetchOwnReportText(runDeps, row, opts.registro);
        if (!looksLikeExtractedSome(text)) {
          errors.push({ folio: row.folio, message: 'report-not-some' });
          continue;
        }
        studies.push({
          folio: row.folio,
          fechaSolicitud: row.fechaSolicitud,
          tipo: row.tipo,
          departamento: row.departamento || '',
          text,
        });
      } catch (err) {
        errors.push({
          folio: row.folio,
          message: String(err?.message || err),
        });
      }
    }

    return { studies, errors };
  } finally {
    runDeps.deleteTempRunDir(dir);
  }
}

/**
 * Existence-only check: searches the portal by registro and reports whether
 * any study row exists, plus the newest `fechaSolicitud` among them — no PDF
 * download, no text parse. For "does this patient have labs, and since when",
 * not for importing values.
 * @param {{ registro: string, baseUrl?: string }} opts
 * @param {{ searchByRegistro: (registro: string) => Promise<{ rows: object[] }> }} [deps]
 * @returns {Promise<{ hasStudies: boolean, lastFechaSolicitud: string|null }>}
 */
export async function runLabRepoCheck(opts, deps) {
  const client = deps || createLabRepoPortalClient({ baseUrl: opts.baseUrl });
  const { rows } = await client.searchByRegistro(opts.registro);
  let lastFechaSolicitud = null;
  let lastMs = -Infinity;
  for (const row of rows || []) {
    const ms = parseFechaSolicitudMs(row.fechaSolicitud);
    if (Number.isFinite(ms) && ms > lastMs) {
      lastMs = ms;
      lastFechaSolicitud = row.fechaSolicitud;
    }
  }
  return { hasStudies: (rows || []).length > 0, lastFechaSolicitud };
}
