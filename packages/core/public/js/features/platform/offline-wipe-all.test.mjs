import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// «Borrado completo» promises "R+ se reiniciará vacío". Patients, notes and
// labs live in userData/rplus-clinical.db, so clearing rpc-* localStorage keys
// is not enough: executeWipeAll must hand the typed word to main, which erases
// the DB (db:wipe-local-and-relaunch). Found 2026-12-07 by e2e:backup-restore;
// that spec checks the behavior end to end, the erase itself is in
// lib/db/db-path-wipe.test.mjs.
const src = fs.readFileSync(new URL('./offline.mjs', import.meta.url), 'utf8');
const start = src.indexOf('function executeWipeAll(');
const body = src.slice(start, src.indexOf('\nfunction ', start + 1));

test('full wipe asks main to erase the clinical database, with the typed word', () => {
  assert.match(body, /electronAPI\.wipeLocalDataAndRelaunch\(typed\)/);
});

test('the erase call comes after the BORRAR check, never before it', () => {
  assert.ok(body.indexOf("typed !== 'BORRAR'") < body.indexOf('wipeLocalDataAndRelaunch('));
});
