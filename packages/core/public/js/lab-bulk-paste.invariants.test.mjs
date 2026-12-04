/**
 * Invariants of the bulk-paste splitters (fast-check, synthetic text only):
 *  - splitBulkLabTextByPatient never drops, invents or reorders a non-blank line
 *  - it is the inverse of joining blocks with the separator
 *  - CRLF vs LF does not change the split
 *  - splitSomeReportsInBlock never drops a line and cuts only at "Expediente:" lines
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { splitBulkLabTextByPatient, splitSomeReportsInBlock, LAB_BULK_PATIENT_SEPARATOR } from './lab-bulk-paste.mjs';

const RUNS = Number(process.env.FC_RUNS || 1000);
const cfg = { seed: 20261203, numRuns: RUNS };

// A text line that is not blank, not a separator, not an Expediente header.
const bodyLine = fc
  .stringMatching(/^[A-Za-z0-9 .:=\t-]{1,30}$/)
  .map((s) => s.trim())
  .filter((s) => s && !/^---\s*PACIENTE\s*---$/i.test(s) && !/^Expediente\s*:/i.test(s));
const blank = fc.constantFrom('', ' ', '\t', '   ');
const noisyLine = fc.oneof({ weight: 5, arbitrary: bodyLine }, { weight: 1, arbitrary: blank });
const sepLine = fc.constantFrom(LAB_BULK_PATIENT_SEPARATOR, '--- paciente ---', '  ---PACIENTE---  ');
const textLines = fc.array(fc.oneof({ weight: 6, arbitrary: noisyLine }, { weight: 1, arbitrary: sepLine }), { maxLength: 40 });
const isSep = (l) => /^\s*---\s*PACIENTE\s*---\s*$/i.test(l.trim());
const nonBlank = (lines) => lines.map((l) => l.trim()).filter(Boolean);

test('INV split-bulk: every non-blank, non-separator line survives, in order', () => {
  fc.assert(
    fc.property(textLines, (lines) => {
      const blocks = splitBulkLabTextByPatient(lines.join('\n'));
      const out = blocks.flatMap((b) => b.split('\n')).map((l) => l.trim()).filter(Boolean);
      assert.deepEqual(out, nonBlank(lines.filter((l) => !isSep(l))));
    }),
    cfg
  );
});

test('INV split-bulk: blocks are non-empty and contain no separator', () => {
  fc.assert(
    fc.property(textLines, (lines) => {
      for (const b of splitBulkLabTextByPatient(lines.join('\n'))) {
        assert.ok(b.trim().length > 0);
        assert.ok(!b.split('\n').some(isSep));
      }
    }),
    cfg
  );
});

test('INV split-bulk: split(join(blocks, separator)) === blocks', () => {
  const block = fc.array(bodyLine, { minLength: 1, maxLength: 6 }).map((a) => a.join('\n'));
  fc.assert(
    fc.property(fc.array(block, { maxLength: 8 }), (blocks) => {
      assert.deepEqual(splitBulkLabTextByPatient(blocks.join('\n' + LAB_BULK_PATIENT_SEPARATOR + '\n')), blocks);
    }),
    cfg
  );
});

test('INV split-bulk: CRLF and LF give the same split', () => {
  fc.assert(
    fc.property(textLines, (lines) => {
      assert.deepEqual(splitBulkLabTextByPatient(lines.join('\r\n')), splitBulkLabTextByPatient(lines.join('\n')));
    }),
    cfg
  );
});

test('INV split-bulk: total on arbitrary input (never throws, returns array of strings)', () => {
  fc.assert(
    fc.property(fc.oneof(fc.string(), fc.constant(null), fc.constant(undefined), fc.integer()), (x) => {
      const r = splitBulkLabTextByPatient(x);
      assert.ok(Array.isArray(r) && r.every((s) => typeof s === 'string'));
    }),
    cfg
  );
});

const expLine = fc.nat(9999).map((n) => 'Expediente:\t' + n + '-1\tSolicitud:\t' + n);
const reportLines = fc.array(fc.oneof({ weight: 4, arbitrary: bodyLine }, { weight: 1, arbitrary: expLine }), { maxLength: 40 });

test('INV split-reports: never drops a line, never reorders', () => {
  fc.assert(
    fc.property(reportLines, (lines) => {
      const chunks = splitSomeReportsInBlock(lines.join('\n'));
      const out = chunks.flatMap((c) => c.split('\n')).map((l) => l.trim()).filter(Boolean);
      assert.deepEqual(out, nonBlank(lines));
    }),
    cfg
  );
});

test('INV split-reports: #chunks = #Expediente lines (+1 if text precedes the first one)', () => {
  fc.assert(
    fc.property(reportLines, (lines) => {
      const nExp = lines.filter((l) => /^Expediente\s*:/.test(l)).length;
      const firstExp = lines.findIndex((l) => /^Expediente\s*:/.test(l));
      const preamble = firstExp === -1 ? lines.length > 0 : firstExp > 0;
      const expected = nExp + (preamble && nonBlank(firstExp === -1 ? lines : lines.slice(0, firstExp)).length ? 1 : 0);
      assert.equal(splitSomeReportsInBlock(lines.join('\n')).length, expected);
    }),
    cfg
  );
});

test('INV split-reports: every chunk after the first starts at an Expediente line', () => {
  fc.assert(
    fc.property(reportLines, (lines) => {
      const chunks = splitSomeReportsInBlock(lines.join('\n'));
      chunks.slice(1).forEach((c) => assert.match(c, /^Expediente\s*:/i));
    }),
    cfg
  );
});
