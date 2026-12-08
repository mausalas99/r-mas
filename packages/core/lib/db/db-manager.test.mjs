import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createDbManager } from './db-manager.mjs';
import { SCHEMA_VERSION } from './schema.mjs';
import { ensureClinicalUser, claimUsername } from './clinical-access-users.mjs';
import { createTeam } from './clinical-access-teams-core.mjs';
import { assignPatientToTeam } from './clinical-access-assignments.mjs';
import { archiveRotationAndTeams } from './clinical-access-rotation.mjs';
import { loadNativeDatabase } from './native-load.mjs';

const KEY_A = 'ab'.repeat(32);
const KEY_B = 'cd'.repeat(32);

const mockSafe = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from('enc:' + s).toString('base64'),
  decryptString: (s) => Buffer.from(s, 'base64').toString('utf8').replace(/^enc:/, ''),
};

describe('db-manager', () => {
  function makeUserDataDir() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-dbmgr-'));
  }

  function createManager(userDataPath) {
    return createDbManager({
      userDataPath,
      safeStorage: mockSafe,
      getClientId: () => 'test-client',
    });
  }

  it('ensureUnlocked opens db without passphrase (encryption deferred)', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    const res = await mgr.ensureUnlocked();
    assert.equal(res.ok, true);
    assert.equal(mgr.isUnlocked(), true);
    mgr.lock();
    const again = await mgr.ensureUnlocked();
    assert.equal(again.ok, true);
    assert.equal(mgr.isUnlocked(), true);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('unlock surfaces patients released from archived teams once', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.ensureUnlocked();
    const db = mgr.getDb();
    const user = ensureClinicalUser(db, { clientId: 'adm', rank: 'R4' });
    claimUsername(db, { userId: user.userId, username: 'adm' });
    const team = createTeam(db, {
      name: 'Equipo X', service: 'Sala', onCallDayIndex: 0, sala: 'Sala 2', createdBy: user.userId,
    });
    assignPatientToTeam(db, { patientId: 'p1', teamId: team.team_id, effectiveAt: '2026-08-01' });
    archiveRotationAndTeams(db);
    mgr.lock();
    await mgr.ensureUnlocked();
    assert.equal(mgr.takeReleasedOnUnlock(), 1);
    assert.equal(mgr.takeReleasedOnUnlock(), 0);
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('concurrent ensureUnlocked calls share one in-flight unlock and both resolve ok', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    const [a, b] = await Promise.all([mgr.ensureUnlocked(), mgr.ensureUnlocked()]);
    assert.equal(a.ok, true);
    assert.equal(b.ok, true);
    assert.equal(mgr.getState(), 'unlocked');
    assert.ok(mgr.getDb());
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('unlock opens db and isUnlocked true', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    assert.equal(mgr.isUnlocked(), false);
    assert.equal(mgr.getState(), 'locked');
    await mgr.unlockWithPassphrase('test-passphrase', { remember: false });
    assert.equal(mgr.isUnlocked(), true);
    assert.equal(mgr.getState(), 'unlocked');
    assert.ok(mgr.getDb());
    mgr.lock();
    assert.equal(mgr.isUnlocked(), false);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('changePassphrase rekeys database and updates remember-me metadata', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('original-pass-phrase', { remember: true });
    await mgr.changePassphrase({
      currentPassphrase: 'original-pass-phrase',
      newPassphrase: 'updated-pass-phrase',
      remember: true,
    });
    mgr.lock();
    await mgr.unlockWithPassphrase('updated-pass-phrase', { remember: false });
    assert.equal(mgr.isUnlocked(), true);
    await assert.rejects(
      () => mgr.unlockWithPassphrase('original-pass-phrase', { remember: false }),
      (err) => err.code === 'DB_UNLOCK_FAILED'
    );
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('changePassphrase rejects wrong current passphrase', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('good-pass-phrase', { remember: false });
    await assert.rejects(
      () =>
        mgr.changePassphrase({
          currentPassphrase: 'wrong-pass-phrase',
          newPassphrase: 'another-pass-phrase',
          remember: false,
        }),
      (err) => err.code === 'DB_PASSPHRASE_MISMATCH'
    );
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('setup mode replaces a prior failed bootstrap with a new passphrase', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('first-pass-phrase', { remember: false });
    mgr.lock();
    await mgr.unlockWithPassphrase('new-pass-phrase-ok', { remember: false, setup: true });
    assert.equal(mgr.isUnlocked(), true);
    mgr.lock();
    await mgr.unlockWithPassphrase('new-pass-phrase-ok', { remember: false });
    assert.equal(mgr.isUnlocked(), true);
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('unlocks existing v1 schema and migrates to current', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('migrate-pass-phrase', { remember: false });
    mgr.getDb().prepare("UPDATE app_meta SET value = '1' WHERE key = 'schema_version'").run();
    mgr.lock();
    await mgr.unlockWithPassphrase('migrate-pass-phrase', { remember: false });
    assert.equal(mgr.isUnlocked(), true);
    const db = mgr.getDb();
    const v = db
      .prepare("SELECT value FROM app_meta WHERE key = 'schema_version'")
      .get();
    assert.equal(v.value, String(SCHEMA_VERSION));
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name);
    assert.ok(tables.includes('rotation_cycles'));
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('unlockWithRecoveryCode accepts per-install code after setup', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    const unlockRes = await mgr.unlockWithPassphrase('recovery-pass', { remember: false });
    assert.ok(unlockRes && unlockRes.ok);
    assert.ok(unlockRes.recoveryCodeToShow);
    mgr.lock();
    const recoveryRes = await mgr.unlockWithRecoveryCode(unlockRes.recoveryCodeToShow);
    assert.ok(recoveryRes && recoveryRes.ok);
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('withTransaction rolls back when fn throws after blob insert and audit', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('rollback-pass', { remember: false });

    const auditBefore = mgr
      .getDb()
      .prepare('SELECT COUNT(*) AS c FROM forensic_audit_chain')
      .get().c;

    await assert.rejects(
      () =>
        mgr.withTransaction((db, { audit }) => {
          db.prepare(
            `INSERT INTO clinical_blob (namespace, blob_key, json, updated_at)
             VALUES ('desktop', ?, ?, ?)`
          ).run('patients', '[]', new Date().toISOString());
          audit('test-client', 'clinical.patients.save', { action: 'test' });
          throw new Error('abort transaction');
        }),
      /abort transaction/
    );

    const blobCount = mgr.getDb().prepare('SELECT COUNT(*) AS c FROM clinical_blob').get().c;
    const auditAfter = mgr
      .getDb()
      .prepare('SELECT COUNT(*) AS c FROM forensic_audit_chain')
      .get().c;
    assert.equal(blobCount, 0);
    assert.equal(auditAfter, auditBefore);
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const bakFiles = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.bak'));

  it('changePassphrase leaves no backup copy after a good rekey', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('original-pass-phrase', { remember: false });
    await mgr.changePassphrase({
      currentPassphrase: 'original-pass-phrase',
      newPassphrase: 'updated-pass-phrase',
      remember: false,
    });
    assert.deepEqual(bakFiles(tmpDir), []);
    mgr.lock();
    await mgr.unlockWithPassphrase('updated-pass-phrase', { remember: false });
    assert.equal(mgr.isUnlocked(), true);
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('changePassphrase restores the old database when it fails after the rekey', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.unlockWithPassphrase('original-pass-phrase', { remember: false });
    await mgr.withTransaction((db) =>
      db.prepare("INSERT INTO app_meta (key, value) VALUES ('probe', 'kept')").run()
    );
    const db = mgr.getDb();
    const realPragma = db.pragma.bind(db);
    db.pragma = (sql, ...rest) => {
      const out = realPragma(sql, ...rest);
      if (String(sql).startsWith('rekey')) throw new Error('simulated crash after rekey');
      return out;
    };
    await assert.rejects(
      () =>
        mgr.changePassphrase({
          currentPassphrase: 'original-pass-phrase',
          newPassphrase: 'updated-pass-phrase',
          remember: false,
        }),
      (err) => err.code === 'DB_REKEY_FAILED' && /simulated crash/.test(err.cause.message)
    );
    assert.equal(mgr.isUnlocked(), true);
    assert.deepEqual(bakFiles(tmpDir), []);
    mgr.lock();
    await mgr.unlockWithPassphrase('original-pass-phrase', { remember: false });
    const probe = mgr.getDb().prepare("SELECT value FROM app_meta WHERE key = 'probe'").get();
    assert.equal(probe.value, 'kept');
    mgr.lock();
    await assert.rejects(
      () => mgr.unlockWithPassphrase('updated-pass-phrase', { remember: false }),
      (err) => err.code === 'DB_UNLOCK_FAILED'
    );
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('withTransaction queued before lock fails with DB_LOCKED, not a closed-handle error', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.ensureUnlocked();
    const pending = mgr.withTransaction((db) =>
      db.prepare("INSERT INTO app_meta (key, value) VALUES ('late', 'x')").run()
    );
    mgr.lock();
    await assert.rejects(pending, (err) => err.code === 'DB_LOCKED');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('copies the database before a schema migration and keeps the last 3 copies', async () => {
    const tmpDir = makeUserDataDir();
    const mgr = createManager(tmpDir);
    await mgr.ensureUnlocked();
    assert.deepEqual(bakFiles(tmpDir), []);
    for (let i = 0; i < 4; i += 1) {
      mgr.getDb().prepare("UPDATE app_meta SET value = '30' WHERE key = 'schema_version'").run();
      mgr.lock();
      await mgr.ensureUnlocked();
    }
    const baks = bakFiles(tmpDir);
    assert.equal(baks.length, 3);
    assert.ok(baks.every((f) => /^rplus-clinical\.db\.pre-migration-.+-v30\.bak$/.test(f)));
    mgr.lock();
    await mgr.ensureUnlocked();
    assert.equal(bakFiles(tmpDir).length, 3);
    mgr.lock();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});

// Guards the on-disk format: a bsmc/Electron bump must not change the default cipher,
// or every existing encrypted patient DB stops unlocking. Synthetic data only.
it('default cipher, key, rekey and reopen round-trip', () => {
  const Database = loadNativeDatabase();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rplus-cipher-'));
  const file = path.join(dir, 'x.db');
  const open = (key) => {
    const db = new Database(file);
    db.pragma(`key = "x'${key}'"`);
    return db;
  };
  try {
    let db = open(KEY_A);
    assert.equal(db.pragma('cipher', { simple: true }), 'chacha20');
    assert.equal(db.pragma('kdf_iter', { simple: true }), '64007');
    db.exec("create table p(n text); insert into p values ('paciente sintético')");
    db.pragma(`rekey = "x'${KEY_B}'"`);
    db.close();

    db = open(KEY_B);
    assert.equal(db.prepare('select n from p').get().n, 'paciente sintético');
    db.close();

    db = open(KEY_A);
    assert.throws(() => db.prepare('select n from p').get(), /not a database/i);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
