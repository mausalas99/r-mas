import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAspNetHiddenFields, parseSearchFormControls, isRegistroSearchMode, pageIndicatesNoSearchResults } from './portal-html.mjs';

// Synthetic markup only.
const page = '<input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="abc" />'
  + '<select name="Drop1"><option value="NOMBRE">N</option><option selected="selected" value="REGISTRO">R</option></select>';

test('search page: hidden fields and search mode are read', () => {
  assert.equal(parseAspNetHiddenFields(page).__VIEWSTATE, 'abc');
  assert.equal(isRegistroSearchMode(parseSearchFormControls(page)), true);
  assert.equal(pageIndicatesNoSearchResults('<span>SIN COINCIDENCIAS</span>'), true);
});
