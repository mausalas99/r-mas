import test from 'node:test';
import assert from 'node:assert/strict';
import { quickExportLabel } from './quick-output.mjs';

test('export button names the format set in Ajustes', () => {
  assert.equal(quickExportLabel('docx'), 'Exportar paciente (Word)');
  assert.equal(quickExportLabel('html'), 'Exportar paciente (HTML)');
  assert.equal(quickExportLabel('TXT'), 'Exportar paciente (TXT)');
  assert.equal(quickExportLabel(undefined), 'Exportar paciente (Word)');
  assert.equal(quickExportLabel('pdf'), 'Exportar paciente (Word)');
});
