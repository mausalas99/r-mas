import test from 'node:test';
import assert from 'node:assert/strict';
import {
  reportsByExpediente,
  summarizeMixRefusal,
  mixCountPart,
  mixNoticeText,
  isSharedMixExpediente,
} from './lab-bulk-preview-rules.mjs';
import { buildBulkLabPreview } from '../lab-bulk-paste.mjs';
import { gas } from '../../../scripts/e2e/some-fixtures.mjs';

// Synthetic only.
const rep = (exp) => ({ ok: true, expediente: exp });
const mixed = (name, own, shared) => ({
  status: 'mixed-expediente',
  patientName: name,
  okReportCount: 0,
  canProcess: false,
  expedientes: [own, shared],
  reports: [rep(own), rep(own), rep(own), rep(shared), rep(shared), { ok: false, error: 'x' }],
});
const BLOCKS = [mixed('DEMO UNO', 'A', 'B'), mixed('DEMO TRES', 'C', 'B')];

test('reportsByExpediente counts readable reports per number, skips noise', () => {
  assert.deepEqual(reportsByExpediente(BLOCKS[0]), [{ exp: 'A', count: 3 }, { exp: 'B', count: 2 }]);
});

test('refusal counts readable reports inside refused blocks and finds the shared number', () => {
  const s = summarizeMixRefusal(BLOCKS);
  assert.equal(s.patients, 2);
  assert.equal(s.reports, 10);
  assert.deepEqual(s.shared, [{ exp: 'B', names: ['DEMO UNO', 'DEMO TRES'] }]);
  assert.equal(isSharedMixExpediente(BLOCKS, 'B'), true);
  assert.equal(isSharedMixExpediente(BLOCKS, 'A'), false);
});

test('count line part and notice, shared number', () => {
  assert.equal(mixCountPart(BLOCKS), '2 pacientes sin guardar (10 reportes)');
  const n = mixNoticeText(BLOCKS);
  assert.equal(n.title, 'El expediente B aparece en 2 pacientes (DEMO UNO y DEMO TRES). Por seguridad no se guardó ningún reporte de esos pacientes.');
  assert.equal(n.next, 'Qué hacer: revisa en el censo a quién pertenece cada expediente y pega de nuevo solo sus reportes.');
});

test('notice without a shared number, one patient', () => {
  const one = [mixed('DEMO UNO', 'A', 'B')];
  assert.equal(mixCountPart(one), '1 paciente sin guardar (5 reportes)');
  assert.equal(mixNoticeText(one).title, 'Este paciente trae 2 expedientes distintos. Por seguridad no se guardó ningún reporte de ese paciente.');
  assert.equal(mixNoticeText(BLOCKS.slice(0, 1).concat([mixed('DEMO DOS', 'C', 'D')])).title.startsWith('Cada uno de estos 2 pacientes'), true);
});

test('normal state: no refusal, nothing changes', () => {
  const ok = [{ status: 'ok', okReportCount: 2, reports: [rep('A'), rep('A')], expedientes: ['A'] }];
  assert.equal(summarizeMixRefusal(ok), null);
  assert.equal(mixCountPart(ok), '');
  assert.equal(mixNoticeText(ok), null);
  assert.equal(mixCountPart([]), '');
});

test('real reader output: shared number in two refused blocks', () => {
  const pt = (id, registro) => ({ id, registro });
  const census = (reg) => [pt('p1', '9100001'), pt('p2', '9100003'), pt('x', '9100002')].find((p) => p.registro === reg) || null;
  const reps = (exp, n) => Array.from({ length: n }, (_, i) => gas({ exp, name: 'DEMO' }, `Dec ${10 + i} 2026 8:00AM`, '7.31')).join('\n');
  const text = reps('9100001', 3) + '\n' + reps('9100002', 2) + '\n--- PACIENTE ---\n' + reps('9100003', 3) + '\n' + reps('9100002', 2);
  const blocks = buildBulkLabPreview(text, { findPatientByRegistro: census });
  assert.equal(mixCountPart(blocks), '2 pacientes sin guardar (10 reportes)');
  assert.equal(summarizeMixRefusal(blocks).shared[0].exp, '9100002');
});

test('joinNamesEs: A, A y B, A, B y C', async () => {
  const { joinNamesEs } = await import('./lab-bulk-preview-rules.mjs');
  assert.equal(joinNamesEs(['A']), 'A');
  assert.equal(joinNamesEs(['A', 'B']), 'A y B');
  assert.equal(joinNamesEs(['A', 'B', 'C']), 'A, B y C');
  const three = [mixed('U', 'A', 'B'), mixed('V', 'C', 'B'), mixed('W', 'D', 'B')];
  assert.match(mixNoticeText(three).title, /\(U, V y W\)/);
});

test('count line: refused only drops the zero parts', async () => {
  const { renderPreviewSummary } = await import('./lab-bulk-preview-modal.mjs');
  const withNoise = BLOCKS.map((b, i) => ({ ...b, reports: b.reports.concat(i ? [] : [{ ok: false }, { ok: false }]) }));
  assert.equal(renderPreviewSummary(withNoise), '2 pacientes sin guardar (10 reportes) · 4 omitidos');
  assert.equal(renderPreviewSummary(BLOCKS), '2 pacientes sin guardar (10 reportes) · 2 omitidos');
});

test('count line: ready + refused says what the ready part counts; normal state unchanged', async () => {
  const { renderPreviewSummary } = await import('./lab-bulk-preview-modal.mjs');
  const ready = { status: 'ok', canProcess: true, patient: { id: 'p' }, okReportCount: 4, setsAfterMerge: 2, reports: [rep('Z')] };
  assert.equal(renderPreviewSummary([ready, BLOCKS[0]]), '1 paciente sin guardar (5 reportes) · 1 paciente listo · 4 reportes · 2 conjuntos · 1 omitido');
  assert.equal(renderPreviewSummary([ready]), '1 paciente listo · 4 reportes · 2 conjuntos');
  assert.equal(renderPreviewSummary([{ status: 'parse-errors', okReportCount: 0, reports: [{ ok: false }] }]), '0 reportes · 0 conjuntos · 1 omitido');
});
