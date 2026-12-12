/**
 * CSV for the Lista de espera admin exports. Names, wards and report messages are typed
 * by staff, so a cell like `=HYPERLINK("https://…")` would run as a formula when the file
 * is opened in Excel, Numbers or Sheets. A text cell that starts with = + - @ or a tab or
 * carriage return gets a leading apostrophe, which spreadsheets show as plain text.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

/** @param {unknown} value @returns {string} one quoted CSV cell */
export function csvCell(value) {
  let text = value == null ? '' : String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** @param {unknown[][]} rows @returns {string} */
export function rowsToCsv(rows) {
  return rows.map((row) => row.map(csvCell).join(',')).join('\n');
}
