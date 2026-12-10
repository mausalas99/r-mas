import fs from 'node:fs';
import path from 'node:path';

/** @param {string} userData */
export function clinicalDbPath(userData) {
  return path.join(userData, 'rplus-clinical.db');
}

/** Plaintext bootstrap metadata (KDF salt, optional wrapped DEK) for cold-start unlock. */
export function clinicalUnlockMetaPath(userData) {
  return path.join(userData, 'rplus-clinical.meta.json');
}

/**
 * «Borrado completo»: remove the clinical DB and every copy R+ itself keeps
 * beside it in userData — WAL/SHM, unlock meta, .pre-rekey.bak,
 * .pre-migration-*.bak, rplus-clinical-encrypted-backup-<ts>/. All share the
 * `rplus-clinical` prefix (db-path.mjs, db-manager-unlock-meta.mjs,
 * db-manager-auth-unlock-flows.mjs). Copies the user saved elsewhere stay.
 * The caller must close the DB first.
 * @param {string} userDataPath
 * @returns {string[]} the names removed
 */
export function eraseLocalClinicalFiles(userDataPath) {
  let names;
  try {
    names = fs.readdirSync(userDataPath);
  } catch {
    return [];
  }
  const removed = names.filter((n) => n.startsWith('rplus-clinical'));
  for (const n of removed) fs.rmSync(path.join(userDataPath, n), { recursive: true, force: true });
  return removed;
}

/** Daily copies of the clinical DB (Auto-respaldo). The `rplus-clinical` prefix puts it under «Borrado completo». */
export function clinicalBackupsDir(userData) {
  return path.join(userData, 'rplus-clinical-backups');
}
