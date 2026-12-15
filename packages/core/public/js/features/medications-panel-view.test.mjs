import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMedRecetaListModel } from './medications-panel-rows.mjs';
import { MED_NOW, MED_PATIENT } from './medications-panel-view-scenarios.mjs';

test('an empty list gives no model', () => {
  assert.equal(buildMedRecetaListModel(MED_PATIENT, { items: [] }, MED_NOW), null);
});
