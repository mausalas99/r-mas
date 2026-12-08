import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eraseLocalClinicalFiles } from './db-path.mjs';

test('erases the clinical DB and every copy R+ keeps beside it, nothing else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-wipe-'));
  const mine = [
    'rplus-clinical.db', 'rplus-clinical.db-wal', 'rplus-clinical.db-shm', 'rplus-clinical.meta.json',
    'rplus-clinical.db.pre-rekey.bak', 'rplus-clinical.db.pre-migration-2026-01-01T00-00-00-v14.bak',
  ];
  for (const f of mine) fs.writeFileSync(path.join(dir, f), 'x');
  fs.mkdirSync(path.join(dir, 'rplus-clinical-encrypted-backup-2026-01-01'));
  fs.writeFileSync(path.join(dir, 'rplus-clinical-encrypted-backup-2026-01-01', 'rplus-clinical.db'), 'x');
  const kept = ['Local Storage', 'module-active-pointer.json', 'cloud-sync-remember.json', 'my-rplus-clinical.db'];
  for (const f of kept) fs.writeFileSync(path.join(dir, f), 'x');

  const removed = eraseLocalClinicalFiles(dir);

  assert.deepEqual(removed.sort(), [...mine, 'rplus-clinical-encrypted-backup-2026-01-01'].sort());
  assert.deepEqual(fs.readdirSync(dir).sort(), kept.sort());
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a missing userData folder erases nothing and does not throw', () => {
  assert.deepEqual(eraseLocalClinicalFiles(path.join(os.tmpdir(), 'rplus-wipe-missing-' + Date.now())), []);
});
