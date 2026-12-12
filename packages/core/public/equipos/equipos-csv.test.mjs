import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, rowsToCsv } from './equipos-csv.mjs';

describe('equipos CSV export', () => {
  it('text that a spreadsheet would run as a formula is kept as text', () => {
    for (const evil of ['=HYPERLINK("https://x.test","clic")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
      assert.equal(csvCell(evil), `"'${evil.replace(/"/g, '""')}"`, JSON.stringify(evil));
    }
  });

  it('ordinary text, numbers and empty cells are unchanged', () => {
    assert.equal(csvCell('Dra. Gómez'), '"Dra. Gómez"');
    assert.equal(csvCell('Sala 1 - Norte'), '"Sala 1 - Norte"', 'a dash inside the text is fine');
    assert.equal(csvCell(-5), '"-5"', 'a real number is not a formula');
    assert.equal(csvCell(0), '"0"');
    assert.equal(csvCell(null), '""');
    assert.equal(csvCell(undefined), '""');
  });

  it('quotes are doubled and rows are joined', () => {
    assert.equal(
      rowsToCsv([['a', 'dijo "hola"'], ['=1', 2]]),
      `"a","dijo ""hola"""\n"'=1","2"`
    );
  });
});
