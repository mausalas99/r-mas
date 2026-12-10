import fs from 'node:fs';
import path from 'node:path';
import { clinicalBackupsDir, clinicalDbPath, clinicalUnlockMetaPath } from './db-path.mjs';
import { SCHEMA_VERSION } from './schema-primitives.mjs';
import { loadNativeDatabase } from './native-load.mjs';

export function readUnlockMeta(userDataPath) {
  const filePath = clinicalUnlockMetaPath(userDataPath);
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

export function writeUnlockMeta(userDataPath, data) {
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.writeFileSync(clinicalUnlockMetaPath(userDataPath), JSON.stringify(serializeUnlockMeta(data)));
}

export function removeClinicalDbFiles(userDataPath) {
  const base = clinicalDbPath(userDataPath);
  for (const suffix of ['', '-wal', '-shm']) {
    const filePath = suffix ? base + suffix : base;
    if (!fs.existsSync(filePath)) continue;
    try {
      fs.unlinkSync(filePath);
    } catch {
      /* file may be locked */
    }
  }
}

/**
 * Moves the clinical DB files and the unlock meta into a timestamped folder in userData
 * instead of deleting them, so an old encrypted DB can still be recovered by hand.
 * @returns {string} the backup folder
 */
export function archiveClinicalDbFiles(userDataPath) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dir = path.join(userDataPath, `rplus-clinical-encrypted-backup-${stamp}`);
  fs.mkdirSync(dir, { recursive: true });
  const base = clinicalDbPath(userDataPath);
  for (const filePath of [base, base + '-wal', base + '-shm', clinicalUnlockMetaPath(userDataPath)]) {
    if (fs.existsSync(filePath)) fs.renameSync(filePath, path.join(dir, path.basename(filePath)));
  }
  return dir;
}

export function removeUnlockMetaFile(userDataPath) {
  const filePath = clinicalUnlockMetaPath(userDataPath);
  if (!fs.existsSync(filePath)) return;
  try {
    fs.unlinkSync(filePath);
  } catch (_e) { void _e; }
}

export function serializeUnlockMeta(data) {
  const safe = { ...data };
  if (safe.wrapped_dek != null && typeof safe.wrapped_dek !== 'string') {
    if (Buffer.isBuffer(safe.wrapped_dek)) {
      safe.wrapped_dek = safe.wrapped_dek.toString('base64');
    } else {
      safe.wrapped_dek = String(safe.wrapped_dek);
    }
  }
  return safe;
}

/**
 * Copies the clinical DB file to `dir/name` and keeps only the newest `keep` files whose
 * names match `pattern` (names sort by time). The copy is written as `<name>.partial`,
 * fsynced, checked by `verify`, then renamed, so a crash never leaves a half copy under a
 * final name; stale partials of the same pattern are removed. Deletes nothing else.
 * The caller folds the WAL into the main file first.
 * @param {string} userDataPath
 * @param {{ dir: string, name: string, pattern: RegExp, keep: number, verify?: (file: string) => void }} opts
 * @returns {string} the copy path
 */
export function copyClinicalDbRotating(userDataPath, { dir, name, pattern, keep, verify }) {
  fs.mkdirSync(dir, { recursive: true });
  const finalPath = path.join(dir, name);
  const partial = finalPath + '.partial';
  try {
    fs.copyFileSync(clinicalDbPath(userDataPath), partial, fs.constants.COPYFILE_EXCL);
    const fd = fs.openSync(partial, 'r+');
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    verify?.(partial);
    fs.renameSync(partial, finalPath);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    throw err;
  }
  const names = fs.readdirSync(dir);
  for (const stale of names.filter((f) => f.endsWith('.partial') && pattern.test(f.slice(0, -'.partial'.length)))) {
    fs.rmSync(path.join(dir, stale), { force: true });
  }
  for (const old of names.filter((f) => pattern.test(f)).sort().slice(0, -keep)) {
    fs.rmSync(path.join(dir, old), { force: true });
  }
  return finalPath;
}

/** Throws unless the DB file opens with `keyHex` (none for a plain DB) and passes quick_check. */
export function assertDbFileOpens(file, keyHex) {
  const probe = new (loadNativeDatabase())(file, { readonly: true, fileMustExist: true });
  try {
    if (keyHex) probe.pragma(`key = "x'${keyHex}'"`);
    const result = probe.pragma('quick_check', { simple: true });
    if (result !== 'ok') throw new Error(`quick_check: ${result}`);
  } finally {
    probe.close();
  }
}

/** File-safe ISO stamp that sorts by time: 2026-12-08T10-15-00-000Z. */
export const fileStamp = (ms = Date.now()) => new Date(ms).toISOString().replace(/[:.]/g, '-');

/** Copies the clinical DB beside itself before a schema migration; keeps the newest `keep`. */
export function snapshotClinicalDbBeforeMigration(userDataPath, fromVersion, keep = 3) {
  const base = path.basename(clinicalDbPath(userDataPath));
  copyClinicalDbRotating(userDataPath, {
    dir: userDataPath,
    name: `${base}.pre-migration-${fileStamp()}-v${fromVersion}.bak`,
    pattern: /^rplus-clinical\.db\.pre-migration-.+-v\d+\.bak$/,
    keep,
  });
}

// ── Auto-respaldo: daily copies in userData/rplus-clinical-backups/, same encryption
// as the live DB, rotated by «Retención». No restore yet: a restore would push old
// Manejo to Nube (fingerprint index lives outside the DB).

/** Exact names R+ writes; cleanup and the list touch nothing else. */
const COPY_NAME = /^rplus-clinical-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z-v(\d+)\.db$/;
const RETENTIONS = [3, 7, 14];

function backupError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Writes one copy. Runs in one synchronous block, so no write lands between the
 * checkpoint and the copy.
 * @param {{ db: import('better-sqlite3').Database, userDataPath: string, keyHex: string | null, keep: unknown }} args
 * @returns {{ ok: true, name: string, createdAt: string }}
 */
export function createDailyBackupFile({ db, userDataPath, keyHex, keep }) {
  const [ck] = db.pragma('wal_checkpoint(PASSIVE)');
  if (ck && (ck.busy || ck.log !== ck.checkpointed)) {
    throw backupError('DB_BACKUP_BUSY', 'The database is busy; the copy would miss recent changes');
  }
  const dir = clinicalBackupsDir(userDataPath);
  let ms = Date.now();
  while (fs.existsSync(path.join(dir, copyName(ms)))) ms += 1;
  const name = copyName(ms);
  copyClinicalDbRotating(userDataPath, {
    dir,
    name,
    pattern: COPY_NAME,
    keep: RETENTIONS.includes(Number(keep)) ? Number(keep) : 7,
    verify: (file) => assertDbFileOpens(file, keyHex),
  });
  return { ok: true, name, createdAt: new Date(ms).toISOString() };
}

const copyName = (ms) => `rplus-clinical-${fileStamp(ms)}-v${SCHEMA_VERSION}.db`;

/**
 * @param {string} userDataPath
 * @returns {{ name: string, createdAt: string, schemaVersion: number, size: number }[]} newest first
 */
export function listDailyBackups(userDataPath) {
  const dir = clinicalBackupsDir(userDataPath);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    const m = COPY_NAME.exec(name);
    if (!m) continue;
    let size = 0;
    try {
      size = fs.statSync(path.join(dir, name)).size;
    } catch (_e) { void _e; }
    out.push({ name, createdAt: `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`, schemaVersion: Number(m[6]), size });
  }
  return out.sort((a, b) => (a.name < b.name ? 1 : -1));
}

/** Full path of a daily copy, or null unless `name` is an exact copy name that exists. */
export function dailyBackupPath(userDataPath, name) {
  if (!COPY_NAME.test(String(name || ''))) return null;
  const file = path.join(clinicalBackupsDir(userDataPath), name);
  return fs.existsSync(file) ? file : null;
}

/**
 * After a passphrase change: rekey every copy to the new key, each through a partial
 * file that is checked before it replaces the copy. A copy that fails keeps its old key.
 * @returns {{ rekeyed: string[], failed: string[] }}
 */
export function rekeyDailyBackups(userDataPath, oldKeyHex, newKeyHex, Database) {
  const dir = clinicalBackupsDir(userDataPath);
  const result = { rekeyed: [], failed: [] };
  for (const { name } of listDailyBackups(userDataPath)) {
    const file = path.join(dir, name);
    const partial = file + '.partial';
    try {
      fs.copyFileSync(file, partial);
      const conn = new Database(partial);
      try {
        conn.pragma(`key = "x'${oldKeyHex}'"`);
        conn.pragma(`rekey = "x'${newKeyHex}'"`);
      } finally {
        conn.close();
      }
      assertDbFileOpens(partial, newKeyHex);
      fs.renameSync(partial, file);
      result.rekeyed.push(name);
    } catch {
      fs.rmSync(partial, { force: true });
      result.failed.push(name);
    }
  }
  return result;
}
