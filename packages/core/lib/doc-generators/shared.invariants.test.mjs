/**
 * Invariants of docx text escaping (shared.js esc) with fast-check.
 *  - output holds no raw & < > " $ except as the entities esc writes
 *  - decoding the output gives back the input (minus XML-invalid control chars -> space)
 *  - String.replace with the output as replacement pastes it verbatim ($ safety)
 *  - output is legal XML 1.0 text (no control chars, no lone surrogates, no U+FFFE/FFFF)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fc from 'fast-check';

const { esc } = createRequire(import.meta.url)('./shared.js');
const cfg = { seed: 20261203, numRuns: Number(process.env.FC_RUNS || 2000) };
const decode = (s) =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#36;/g, '$').replace(/&amp;/g, '&');
// eslint-disable-next-line no-control-regex
const INVALID = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g;
const text = fc.oneof(fc.string({ unit: 'binary' }), fc.string({ unit: 'grapheme' }), fc.stringMatching(/^[&<>"$'` a-z0-9]{0,20}$/));

test('INV esc: no raw special char survives', () => {
  fc.assert(fc.property(text, (s) => {
    const o = esc(s).replace(/&(amp|lt|gt|quot|#36);/g, '');
    assert.doesNotMatch(o, /[&<>"$]/);
  }), cfg);
});

test('INV esc: decode(esc(s)) === s with invalid control chars -> space', () => {
  fc.assert(fc.property(text, (s) => assert.equal(decode(esc(s)), s.replace(INVALID, ' '))), cfg);
});

test('INV esc: safe as a String.replace replacement (pasted verbatim)', () => {
  fc.assert(fc.property(text, (s) => assert.equal('<w:t>@@</w:t>'.replace('@@', esc(s)), '<w:t>' + esc(s) + '</w:t>')), cfg);
});

test('INV esc: null/undefined/"" give ""; non-strings do not throw', () => {
  for (const v of [null, undefined, '']) assert.equal(esc(v), '');
  fc.assert(fc.property(fc.oneof(fc.integer(), fc.boolean(), fc.double()), (v) => assert.equal(typeof esc(v), 'string')), cfg);
});

// Lone surrogates are illegal in XML 1.0; Word rejects such a part.
const anyUtf16 = fc.string({ unit: fc.integer({ min: 0, max: 0xffff }).map((n) => String.fromCharCode(n)), maxLength: 12 });
test('INV esc: output is legal XML 1.0 text (no lone surrogates)', () => {
  fc.assert(fc.property(anyUtf16, (s) => assert.ok(esc(s).isWellFormed(), JSON.stringify(esc(s)))), cfg);
});
