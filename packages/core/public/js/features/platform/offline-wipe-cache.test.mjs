import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// UI review 2026-12-07, A-02: «Solo caché y temporales» deleted the
// pre-import backup and the auto-backup list. R+ has no real cache, so the
// option is gone. Only «Borrado completo», behind the typed BORRAR, deletes.
const offline = fs.readFileSync(new URL('./offline.mjs', import.meta.url), 'utf8');
const root = fs.readFileSync(new URL('../../../partials/modals/root.html', import.meta.url), 'utf8');

test('the wipe dialog has no cache option', () => {
  assert.doesNotMatch(root, /wipeCacheConfirmed|rpc-wipe-step-cache/);
});

test('no wipe path outside the full wipe deletes a backup key', () => {
  assert.doesNotMatch(offline, /rpc-preimport-|rpc-auto-backup-/);
});
