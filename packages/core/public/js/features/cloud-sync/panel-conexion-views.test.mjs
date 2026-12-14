import test from 'node:test';
import assert from 'node:assert/strict';
import { viewAfterRedraw } from './panel-conexion-views.mjs';

test('a redraw keeps the view the user opened', () => {
  for (const view of ['equipo', 'cuenta', 'mobile', 'nube', 'options', 'admin']) {
    assert.equal(viewAfterRedraw(view, true), view);
  }
});

test('a redraw with nothing open goes home', () => {
  for (const view of [undefined, '', 'status']) assert.equal(viewAfterRedraw(view, true), 'status');
});

test('a caller that cannot remount the view keeps only Administración', () => {
  assert.equal(viewAfterRedraw('equipo', false), 'status');
  assert.equal(viewAfterRedraw('admin', false), 'admin');
});
