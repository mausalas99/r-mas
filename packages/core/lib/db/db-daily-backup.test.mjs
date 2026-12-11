// Daily encrypted copy of the clinical DB. One test per failure in the list
// written before the code (F1-F11). Synthetic data, temp folders only.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDbManager } from './db-manager.mjs';
import { clinicalBackupsDir, clinicalDbPath } from './db-path.mjs';
import { readUnlockMeta } from './db-manager-unlock-meta.mjs';
import { deriveSqlcipherKeyHex } from './crypto.mjs';
import { loadNativeDatabase } from './native-load.mjs';

const mockSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from('enc:' + s).toString('base64'),
  decryptString: (s) => Buffer.from(s, 'base64').toString('utf8').replace(/^enc:/, ''),
};

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-daily-'));
  const mgr = createDbManager({ userDataPath: dir, safeStorage: mockSafe, getClientId: () => 'test' });
  const done = () => {
    mgr.lock();
    fs.rmSync(dir, { recursive: true, force: true });
  };
  return { dir, mgr, done };
}

async function keyFor(dir, passphrase) {
  return deriveSqlcipherKeyHex(passphrase, Buffer.from(readUnlockMeta(dir).kdf_salt, 'base64'));
}

/** Opens a copy read-only; returns the probe value or throws. */
function readProbe(file, keyHex) {
  const db = new (loadNativeDatabase())(file, { readonly: true, fileMustExist: true });
  try {
    if (keyHex) db.pragma(`key = "x'${keyHex}'"`);
    assert.equal(db.pragma('quick_check', { simple: true }), 'ok');
    return db.prepare("SELECT value FROM app_meta WHERE key = 'probe'").get()?.value ?? null;
  } finally {
    db.close();
  }
}

const setProbe = (mgr, value) =>
  mgr.withTransaction((db) =>
    db.prepare("INSERT INTO app_meta (key, value) VALUES ('probe', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(value)
  );

const copyPath = (dir, name) => path.join(clinicalBackupsDir(dir), name);

/** First n bytes of a file the test itself wrote, as latin1 text. */
function headBytes(file, n) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(n);
    const got = fs.readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, got).toString('latin1');
  } finally {
    fs.closeSync(fd);
  }
}

describe('daily DB backup', () => {
  it('F1: the copy holds the latest write and passes quick_check (same key as the live DB)', async () => {
    const { dir, mgr, done } = setup();
    await mgr.unlockWithPassphrase('daily-pass-phrase', { remember: false });
    await setProbe(mgr, 'v1');
    const res = await mgr.createDailyBackup({ keep: 7 });
    assert.equal(readProbe(copyPath(dir, res.name), await keyFor(dir, 'daily-pass-phrase')), 'v1');
    const list = mgr.listDailyBackups();
    assert.equal(list.length, 1);
    assert.equal(list[0].name, res.name);
    assert.ok(list[0].size > 0);
    assert.ok(!Number.isNaN(Date.parse(list[0].createdAt)));
    done();
  });

  it('F2: refuses when an open reader blocks the checkpoint, and writes no file', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    const reader = new (loadNativeDatabase())(clinicalDbPath(dir));
    reader.prepare('BEGIN').run();
    reader.prepare('SELECT count(*) FROM app_meta').get();
    await setProbe(mgr, 'after-reader');
    await assert.rejects(mgr.createDailyBackup({ keep: 7 }), (err) => err.code === 'DB_BACKUP_BUSY');
    reader.prepare('COMMIT').run();
    reader.close();
    assert.deepEqual(mgr.listDailyBackups(), []);
    done();
  });

  it('F3: a write error leaves no copy and the live DB keeps working', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    await setProbe(mgr, 'live');
    fs.mkdirSync(clinicalBackupsDir(dir), { recursive: true });
    fs.chmodSync(clinicalBackupsDir(dir), 0o500);
    try {
      await assert.rejects(mgr.createDailyBackup({ keep: 7 }));
    } finally {
      fs.chmodSync(clinicalBackupsDir(dir), 0o700);
    }
    assert.deepEqual(fs.readdirSync(clinicalBackupsDir(dir)), []);
    await setProbe(mgr, 'still-live');
    done();
  });

  it('F4: a half copy left by a crash is never listed and is removed on the next run', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    const stale = 'rplus-clinical-2026-01-01T00-00-00-000Z-v31.db.partial';
    fs.mkdirSync(clinicalBackupsDir(dir), { recursive: true });
    fs.writeFileSync(copyPath(dir, stale), 'half');
    assert.deepEqual(mgr.listDailyBackups(), []);
    await mgr.createDailyBackup({ keep: 7 });
    assert.equal(fs.existsSync(copyPath(dir, stale)), false);
    assert.equal(mgr.listDailyBackups().length, 1);
    done();
  });

  it('F5: an emptied copy is listed with size 0', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    const res = await mgr.createDailyBackup({ keep: 7 });
    fs.truncateSync(copyPath(dir, res.name), 0);
    assert.equal(mgr.listDailyBackups()[0].size, 0);
    done();
  });

  it('F6: cleanup keeps the newest N and deletes nothing it did not write', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    fs.mkdirSync(clinicalBackupsDir(dir), { recursive: true });
    const foreign = ['notes.txt', 'rplus-clinical-x.db', 'R-plus-auto-respaldo-2026-01-01-123456.json'];
    for (const f of foreign) fs.writeFileSync(copyPath(dir, f), 'keep me');
    const made = [];
    for (let i = 0; i < 4; i += 1) made.push((await mgr.createDailyBackup({ keep: 3 })).name);
    const names = mgr.listDailyBackups().map((c) => c.name);
    assert.deepEqual(names, made.slice(1).reverse());
    for (const f of foreign) assert.equal(fs.existsSync(copyPath(dir, f)), true);
    done();
  });

  it('F7: two runs at once give two distinct valid copies', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    await setProbe(mgr, 'both');
    const [a, b] = await Promise.all([mgr.createDailyBackup({ keep: 7 }), mgr.createDailyBackup({ keep: 7 })]);
    assert.notEqual(a.name, b.name);
    assert.equal(readProbe(copyPath(dir, a.name)), 'both');
    assert.equal(readProbe(copyPath(dir, b.name)), 'both');
    done();
  });

  it('F8: after a password change the copies open with the new password, not the old one', async () => {
    const { dir, mgr, done } = setup();
    await mgr.unlockWithPassphrase('original-pass-phrase', { remember: false });
    await setProbe(mgr, 'rekeyed');
    const oldKey = await keyFor(dir, 'original-pass-phrase');
    const res = await mgr.createDailyBackup({ keep: 7 });
    const junk = 'rplus-clinical-2026-01-01T00-00-00-000Z-v31.db';
    fs.writeFileSync(copyPath(dir, junk), 'not a database');
    await mgr.changePassphrase({
      currentPassphrase: 'original-pass-phrase',
      newPassphrase: 'updated-pass-phrase',
      remember: false,
    });
    const newKey = await keyFor(dir, 'updated-pass-phrase');
    assert.equal(readProbe(copyPath(dir, res.name), newKey), 'rekeyed');
    assert.throws(() => readProbe(copyPath(dir, res.name), oldKey));
    assert.equal(headBytes(copyPath(dir, junk), 14), 'not a database');
    assert.equal(fs.readdirSync(clinicalBackupsDir(dir)).filter((f) => f.endsWith('.partial')).length, 0);
    done();
  });

  it('F9: a locked DB is refused', async () => {
    const { mgr, done } = setup();
    await assert.rejects(mgr.createDailyBackup({ keep: 7 }), (err) => err.code === 'DB_LOCKED');
    done();
  });

  it('F10: a retention outside 3, 7 or 14 falls back to 7', async () => {
    const { mgr, done } = setup();
    await mgr.ensureUnlocked();
    for (let i = 0; i < 8; i += 1) await mgr.createDailyBackup({ keep: '99' });
    assert.equal(mgr.listDailyBackups().length, 7);
    done();
  });

  it('F11: a plain live DB gives a plain copy', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    await setProbe(mgr, 'plain');
    const res = await mgr.createDailyBackup({ keep: 7 });
    assert.equal(readProbe(copyPath(dir, res.name)), 'plain');
    done();
  });

  // ── Restore engine (no IPC route, no button: Nube hazard) ─────────────────
  const readLiveProbe = (mgr) => mgr.getDb().prepare("SELECT value FROM app_meta WHERE key = 'probe'").get()?.value ?? null;
  const restoreFails = (mgr, name, code) =>
    assert.rejects(mgr.restoreDailyBackup(name), (err) => (Array.isArray(code) ? code.includes(err.code) : err.code === code));
  const leftovers = (dir) => fs.readdirSync(dir).filter((f) => /\.(pre-restore\.bak|restoring)$/.test(f));

  it('R1: restore brings back the first copy; the snapshot of the live DB is gone once it opens', async () => {
    const { dir, mgr, done } = setup();
    await mgr.unlockWithPassphrase('daily-pass-phrase', { remember: false });
    await setProbe(mgr, 'first');
    const first = await mgr.createDailyBackup({ keep: 7 });
    await setProbe(mgr, 'second');
    await mgr.createDailyBackup({ keep: 7 });
    await setProbe(mgr, 'changed after both');
    await mgr.restoreDailyBackup(first.name);
    assert.equal(mgr.isUnlocked(), true);
    assert.equal(readLiveProbe(mgr), 'first');
    assert.deepEqual(leftovers(dir), []);
    assert.equal(mgr.listDailyBackups().length, 2);
    mgr.lock();
    await mgr.unlockWithPassphrase('daily-pass-phrase', { remember: false });
    assert.equal(readLiveProbe(mgr), 'first');
    done();
  });

  // Server admin PIN: the one-way flag must survive a restore of a copy made before it,
  // or a "local mode" payload would reach the local PIN again.
  it('R1b: restore keeps the one-way server PIN flag', async () => {
    const { mgr, done } = setup();
    await mgr.unlockWithPassphrase('daily-pass-phrase', { remember: false });
    const before = await mgr.createDailyBackup({ keep: 7 });
    await mgr.withTransaction((db) => db.prepare(`INSERT INTO app_meta (key, value) VALUES ('admin_pin_server', '1')`).run());
    await mgr.restoreDailyBackup(before.name);
    assert.equal(mgr.getDb().prepare("SELECT value FROM app_meta WHERE key = 'admin_pin_server'").get()?.value, '1');
    const { checkAdminPin, pinCtxFor } = await import('../admin-pin-server.mjs');
    await assert.rejects(checkAdminPin(pinCtxFor(mgr, { nube: { on: false } }), 'pin-demo-123'), /Inicia sesión en Nube/);
    done();
  });

  it('R2: a copy still on an older password is refused and the live DB is untouched', async () => {
    const { dir, mgr, done } = setup();
    await mgr.unlockWithPassphrase('original-pass-phrase', { remember: false });
    await setProbe(mgr, 'live');
    const res = await mgr.createDailyBackup({ keep: 7 });
    const kept = path.join(dir, 'old-key-copy');
    fs.copyFileSync(copyPath(dir, res.name), kept);
    await mgr.changePassphrase({ currentPassphrase: 'original-pass-phrase', newPassphrase: 'updated-pass-phrase', remember: false });
    fs.copyFileSync(kept, copyPath(dir, res.name)); // as if its rekey had failed
    await restoreFails(mgr, res.name, 'DB_BACKUP_UNREADABLE');
    assert.equal(mgr.isUnlocked(), true);
    assert.equal(readLiveProbe(mgr), 'live');
    mgr.lock();
    await mgr.unlockWithPassphrase('updated-pass-phrase', { remember: false });
    assert.equal(readLiveProbe(mgr), 'live');
    done();
  });

  it('R3: a copy from a newer schema is refused; an older one is migrated on restore', async () => {
    const { mgr, done } = setup();
    await mgr.ensureUnlocked();
    const current = mgr.getDb().prepare("SELECT value FROM app_meta WHERE key = 'schema_version'").get().value;
    const setVersion = (v) => mgr.withTransaction((db) => db.prepare("UPDATE app_meta SET value = ? WHERE key = 'schema_version'").run(v));
    await setVersion('999');
    const newer = await mgr.createDailyBackup({ keep: 7 });
    await setVersion('30');
    const older = await mgr.createDailyBackup({ keep: 7 });
    await setVersion(current);
    await setProbe(mgr, 'live');
    await restoreFails(mgr, newer.name, 'DB_BACKUP_NEWER_SCHEMA');
    assert.equal(readLiveProbe(mgr), 'live');
    await mgr.restoreDailyBackup(older.name);
    assert.equal(mgr.getDb().prepare("SELECT value FROM app_meta WHERE key = 'schema_version'").get().value, current);
    done();
  });

  it('R4: a half-written, damaged or unknown copy is refused and the live DB is untouched', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    await setProbe(mgr, 'live');
    const res = await mgr.createDailyBackup({ keep: 7 });
    const file = copyPath(dir, res.name);
    fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));
    await restoreFails(mgr, res.name, ['DB_BACKUP_DAMAGED', 'DB_BACKUP_UNREADABLE']);
    fs.writeFileSync(file, 'edited by hand');
    await restoreFails(mgr, res.name, ['DB_BACKUP_DAMAGED', 'DB_BACKUP_UNREADABLE']);
    await restoreFails(mgr, '../rplus-clinical.db', 'DB_BACKUP_NOT_FOUND');
    await restoreFails(mgr, res.name + '.partial', 'DB_BACKUP_NOT_FOUND');
    assert.equal(mgr.isUnlocked(), true);
    assert.equal(readLiveProbe(mgr), 'live');
    assert.deepEqual(leftovers(dir), []);
    done();
  });

  it('R5: files left by a restore cut short do not block the app or the next restore', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    await setProbe(mgr, 'copy');
    const res = await mgr.createDailyBackup({ keep: 7 });
    await setProbe(mgr, 'live');
    fs.writeFileSync(clinicalDbPath(dir) + '.restoring', 'half');
    fs.writeFileSync(clinicalDbPath(dir) + '.pre-restore.bak', 'half');
    mgr.lock();
    await mgr.ensureUnlocked();
    assert.equal(readLiveProbe(mgr), 'live');
    await mgr.restoreDailyBackup(res.name);
    assert.equal(readLiveProbe(mgr), 'copy');
    assert.deepEqual(leftovers(dir), []);
    done();
  });

  it('R6: no room for the snapshot of the live DB → nothing is swapped', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    const res = await mgr.createDailyBackup({ keep: 7 });
    await setProbe(mgr, 'live');
    fs.mkdirSync(clinicalDbPath(dir) + '.pre-restore.bak'); // the snapshot cannot be written
    await assert.rejects(mgr.restoreDailyBackup(res.name));
    fs.rmdirSync(clinicalDbPath(dir) + '.pre-restore.bak');
    assert.equal(mgr.isUnlocked(), true);
    assert.equal(readLiveProbe(mgr), 'live');
    done();
  });

  it('R7: a copy that fails to open (migration error) puts the live DB back', async () => {
    const { dir, mgr, done } = setup();
    await mgr.ensureUnlocked();
    const current = mgr.getDb().prepare("SELECT value FROM app_meta WHERE key = 'schema_version'").get().value;
    await mgr.withTransaction((db) => {
      db.prepare("UPDATE app_meta SET value = '30' WHERE key = 'schema_version'").run();
      db.exec("CREATE TRIGGER block_meta BEFORE UPDATE ON app_meta BEGIN SELECT RAISE(ABORT, 'synthetic migration failure'); END;");
    });
    const res = await mgr.createDailyBackup({ keep: 7 });
    await mgr.withTransaction((db) => {
      db.exec('DROP TRIGGER block_meta');
      db.prepare("UPDATE app_meta SET value = ? WHERE key = 'schema_version'").run(current);
    });
    await setProbe(mgr, 'live');
    await restoreFails(mgr, res.name, 'DB_BACKUP_RESTORE_FAILED');
    assert.equal(mgr.isUnlocked(), true);
    assert.equal(readLiveProbe(mgr), 'live');
    assert.deepEqual(leftovers(dir), []);
    done();
  });
});
