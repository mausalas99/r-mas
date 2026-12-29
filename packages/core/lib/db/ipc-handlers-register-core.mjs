import fs from 'node:fs';
import path from 'node:path';
import { loadAllBlobs, upsertBlob, getBlob } from './clinical-blobs.mjs';
import { clinicalDbPath, clinicalUnlockMetaPath, eraseLocalClinicalFiles } from './db-path.mjs';
import { readHostState } from './host-state-persistence.mjs';
import { verifyChainRows } from './forensic-audit.mjs';
import { touchClinicalUserActivity } from './clinical-access-db.mjs';
import { seedUiTestAssignments, seedUiTestData, seedUiTestTeams, seedUiTestUser } from '../ui-test-seed.mjs';
import { listActiveTeams } from './clinical-access-teams-core.mjs';
import { listCloudOutbox, replaceCloudOutbox } from './cloud-outbox.mjs';
import { getWardDoc, listWardDocs, putWardDoc, removeWardDoc } from './ward-docs.mjs';
import {
  exportClinicalOpsSnapshot,
  exportClinicalOpsSnapshotForSala,
  mergeClinicalOpsSnapshot,
} from './clinical-ops-sync.mjs';
import {
  runLegacyMigrationIfNeeded,
  migrationPending as computeMigrationPending,
  probeMigrationNeeded,
} from './migration-probe.mjs';
import { SCHEMA_VERSION } from './schema.mjs';
import { createRequire } from 'node:module';
import { probeNativeDatabaseLoad } from './native-load.mjs';
import {
  ipcError,
  readSchemaVersion,
  buildBackupEnvelope,
  fetchAuditRows,
  DEFAULT_AUDIT_EXPORT_LIMIT,
} from './ipc-handlers-shared.mjs';
import { bindIpcHandler } from './ipc-handlers-bind.mjs';

const require = createRequire(import.meta.url);
const { probeNativeRuntime } = require('../native-runtime-probe.js');

/**
 * @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx
 * @param {Record<string, unknown>} lsSnapshot
 * @param {{ recoveryCodeToShow?: string } | void} unlockResult
 */
async function finishDbUnlockResponse(ctx, lsSnapshot, unlockResult) {
  const { dbManager } = ctx;
  const result = { ok: true, state: dbManager.getState() };
  if (unlockResult && unlockResult.recoveryCodeToShow) {
    result.recoveryCodeToShow = unlockResult.recoveryCodeToShow;
  }
  if (unlockResult && unlockResult.archivedEncryptedDb) {
    result.archivedEncryptedDb = unlockResult.archivedEncryptedDb;
  }
  try {
    const migration = await runLegacyMigrationIfNeeded({
      dbManager,
      userDataPath: ctx.userDataPath(),
      lsSnapshot,
    });
    if (migration.migrated && migration.clearKeys.length) {
      result.clearKeys = migration.clearKeys;
      result.migrated = true;
    }
  } catch (migErr) {
    result.migrationWarning =
      (migErr && migErr.message) || 'No se pudieron migrar los datos locales a la base cifrada.';
  }
  return result;
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreStatusHandlers(ctx) {
  const { ipcMain, dbManager } = ctx;

  bindIpcHandler(ipcMain, 'db:take-unlock-notice', async () => ({
    releasedPatients: dbManager.takeReleasedOnUnlock(),
  }));

  bindIpcHandler(ipcMain, 'db:status', async () => {
    const state = dbManager.getState();
    const db = dbManager.getDb();
    const ud = ctx.userDataPath();
    const dbPath = clinicalDbPath(ud);
    let schemaVersion = null;
    if (db) schemaVersion = readSchemaVersion(db);
    let hasKdfSalt = false;
    try {
      const metaPath = clinicalUnlockMetaPath(ud);
      if (fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        hasKdfSalt = !!meta.kdf_salt;
      }
    } catch {
      /* unreadable meta */
    }
    const nativeRuntime = probeNativeRuntime();
    const nativeProbe = probeNativeDatabaseLoad();
    const sqlcipherReady = nativeProbe.ok === true;
    const argon2Ready = nativeRuntime.argon2?.ok === true;
    const nativeReady = sqlcipherReady && argon2Ready;
    const nativeError = nativeReady
      ? null
      : !sqlcipherReady
        ? nativeProbe.message
        : nativeRuntime.userMessage || nativeProbe.message;
    return {
      ok: true,
      state,
      schemaVersion,
      targetSchemaVersion: SCHEMA_VERSION,
      migrationPending: computeMigrationPending(ud, db),
      dbFileExists: fs.existsSync(dbPath),
      hasKdfSalt,
      rateLimited: dbManager.isRateLimited(),
      nativeReady,
      sqlcipherReady,
      argon2Ready,
      nativeError,
      nativeFailures: nativeRuntime.failures || [],
    };
  });

  bindIpcHandler(ipcMain, 'db:migration-probe', async (payload) => {
    const lsSnapshot =
      payload.lsSnapshot && typeof payload.lsSnapshot === 'object' ? payload.lsSnapshot : {};
    const probe = probeMigrationNeeded({ userDataPath: ctx.userDataPath(), lsSnapshot });
    return { ok: true, ...probe };
  });
}

/**
 * Idempotent (checks before writing) — safe to call on every unlock.
 * Exported so main.js can call it right after unlockClinicalDbAtStartup:
 * that startup call — not this file's db:auto-unlock handler — is what
 * actually opens a fresh profile's DB for the first time (it happens
 * before the renderer exists to hit any IPC channel, so db:status already
 * reports "unlocked" and the renderer's own auto-unlock poll never fires).
 * Also called here from db:unlock/db:auto-unlock for the remaining case
 * where the DB was locked again after startup (e.g. db:lock) and reopened
 * later.
 * @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx
 */
export async function seedUiTestModeIfNeeded(ctx) {
  if (process.env.R_PLUS_UI_TEST_MODE !== '1') return;
  await ctx.dbManager.withTransaction((db) => {
    const freshPatients = !getBlob(db, 'patients');
    if (freshPatients) seedUiTestData(db);
    if (!listActiveTeams(db).length) seedUiTestTeams(db);
    if (freshPatients) seedUiTestAssignments(db);
    seedUiTestUser(db);
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreUnlockHandlers(ctx) {
  const { ipcMain, dbManager } = ctx;

  bindIpcHandler(ipcMain, 'db:unlock', async (payload) => {
    const lsSnapshot =
      payload.lsSnapshot && typeof payload.lsSnapshot === 'object' ? payload.lsSnapshot : {};
    let unlockResult;
    try {
      unlockResult = await dbManager.unlockWithPassphrase(String(payload.passphrase || ''), {
        remember: !!payload.remember,
        setup: !!payload.setup,
      });
    } catch (err) {
      return ipcError(err);
    }
    await seedUiTestModeIfNeeded(ctx);
    return finishDbUnlockResponse(ctx, lsSnapshot, unlockResult);
  });

  bindIpcHandler(ipcMain, 'db:auto-unlock', async (payload) => {
    const lsSnapshot =
      payload.lsSnapshot && typeof payload.lsSnapshot === 'object' ? payload.lsSnapshot : {};
    try {
      const unlockResult = await dbManager.ensureUnlocked();
      await seedUiTestModeIfNeeded(ctx);
      return finishDbUnlockResponse(ctx, lsSnapshot, unlockResult);
    } catch (err) {
      return ipcError(err);
    }
  });

  bindIpcHandler(ipcMain, 'db:unlock-recovery', async (payload) => {
    try {
      const unlockResult = await dbManager.unlockWithRecoveryCode(String(payload.code || ''));
      const result = { ok: true, state: dbManager.getState() };
      if (unlockResult && unlockResult.recoveryCodeToShow) {
        result.recoveryCodeToShow = unlockResult.recoveryCodeToShow;
      }
      return result;
    } catch (err) {
      return ipcError(err);
    }
  });

  bindIpcHandler(ipcMain, 'db:lock', async () => {
    dbManager.lock();
    return { ok: true, state: dbManager.getState() };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreClinicalHandlers(ctx) {
  const { ipcMain, dbManager, getClientId } = ctx;

  bindIpcHandler(ipcMain, 'db:clinical-load-all', async () => {
    const blobs = await dbManager.withTransaction((db) => {
      const loaded = loadAllBlobs(db);
      loaded.clinicalOps = JSON.stringify(exportClinicalOpsSnapshot(db));
      return loaded;
    });
    return { ok: true, blobs };
  });

  bindIpcHandler(ipcMain, 'db:clinical-save-all', async (payload) => {
    const blobs = payload.blobs && typeof payload.blobs === 'object' ? payload.blobs : {};
    const auditMeta = payload.auditMeta && typeof payload.auditMeta === 'object' ? payload.auditMeta : {};
    await dbManager.withTransaction((db, { audit }) => {
      for (const [blobKey, json] of Object.entries(blobs)) {
        if (blobKey === 'clinicalOps') continue;
        if (typeof json !== 'string') continue;
        upsertBlob(db, blobKey, json);
      }
      if (typeof blobs.clinicalOps === 'string' && blobs.clinicalOps.trim()) {
        let incoming = null;
        try {
          incoming = JSON.parse(blobs.clinicalOps);
        } catch {
          incoming = null;
        }
        if (incoming && typeof incoming === 'object') {
          mergeClinicalOpsSnapshot(db, incoming);
        }
      }
      audit(getClientId(), auditMeta.eventType || 'clinical.save_all', {
        changedKeys: Object.keys(blobs),
        ...(auditMeta.meta && typeof auditMeta.meta === 'object' ? auditMeta.meta : {}),
      });
      const actorUserId = String(payload.userId || '').trim();
      if (actorUserId) touchClinicalUserActivity(db, actorUserId, undefined, 'save');
    });
    return { ok: true };
  });

  bindIpcHandler(ipcMain, 'db:clinical-ops-export', async (payload) => {
    const sala = String(payload?.sala || '').trim();
    const snapshot = await dbManager.withTransaction((db) =>
      sala ? exportClinicalOpsSnapshotForSala(db, sala) : exportClinicalOpsSnapshot(db)
    );
    return { ok: true, snapshot };
  });

  bindIpcHandler(ipcMain, 'db:clinical-ops-merge', async (payload) => {
    const snapshot = payload.snapshot && typeof payload.snapshot === 'object' ? payload.snapshot : null;
    if (!snapshot) {
      return { ok: false, code: 'INVALID_SNAPSHOT', error: 'snapshot required' };
    }
    let mergeStats = null;
    await dbManager.withTransaction((db, { audit }) => {
      const out = mergeClinicalOpsSnapshot(db, snapshot, null, String(payload.selfUserId || ''));
      mergeStats = out && out.stats ? out.stats : null;
      audit(getClientId(), 'clinical.ops.merge', {
        exportedAt: snapshot.exportedAt || null,
      });
    });
    return { ok: true, mergeStats };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreAuditHandlers(ctx) {
  const { ipcMain, dbManager } = ctx;

  bindIpcHandler(ipcMain, 'db:audit-verify', async (payload) => {
    const mode = payload.mode === 'quick' ? 'quick' : 'full';
    const brokenAtId = await dbManager.withTransaction((db) => {
      const rows = fetchAuditRows(db, mode);
      return verifyChainRows(rows);
    });
    return {
      ok: true,
      valid: brokenAtId == null,
      brokenAtId: brokenAtId ?? null,
      mode,
    };
  });

  bindIpcHandler(ipcMain, 'db:audit-export', async (payload) => {
    const limit = Math.min(
      Math.max(Number(payload.limit) || DEFAULT_AUDIT_EXPORT_LIMIT, 1),
      5000
    );
    const entries = await dbManager.withTransaction((db) =>
      db
        .prepare(
          `SELECT id, timestamp, client_id, event_type, payload_hash, previous_hash, current_hash
           FROM forensic_audit_chain ORDER BY id DESC LIMIT ?`
        )
        .all(limit)
        .reverse()
    );
    return { ok: true, entries };
  });

  bindIpcHandler(ipcMain, 'db:audit-append', async (payload) => {
    const eventType = String(payload?.eventType || '').trim();
    if (!eventType) return { ok: false, reason: 'missing_event_type' };
    await dbManager.auditOnly(eventType, payload?.meta || {});
    return { ok: true };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreBackupHandlers(ctx) {
  const { ipcMain, dbManager, app, dialog, getClientId } = ctx;

  bindIpcHandler(ipcMain, 'db:backup-export-json', async () => {
    const result = await dbManager.withTransaction((db, { audit }) => {
      const blobs = loadAllBlobs(db);
      const hostState = readHostState(db);
      audit(getClientId(), 'clinical.backup.export', {
        format: 'json',
        blobCount: Object.keys(blobs).length,
      });
      return buildBackupEnvelope({
        blobs,
        hostState,
        appVersion: app.getVersion(),
      });
    });
    return { ok: true, envelope: result };
  });

  bindIpcHandler(ipcMain, 'db:recover-census-range-export', async () => {
    if (!dbManager.isUnlocked()) {
      return { ok: false, code: 'DB_LOCKED', error: 'Base cifrada bloqueada' };
    }
    try {
      const { buildRecoverCensusRangePayload } = await import('./recover-census-export.mjs');
      const payload = await buildRecoverCensusRangePayload(dbManager);
      await dbManager.auditOnly('clinical.recover.export', {
        patientCount: payload.entries.length,
      }, getClientId());
      return { ok: true, payload, count: payload.entries.length };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? err.message : 'recover_export_failed',
      };
    }
  });

  // Auto-respaldo: a copy of the DB file inside userData, rotated by «Retención».
  bindIpcHandler(ipcMain, 'db:daily-backup-create', async (opts) => {
    const res = await dbManager.createDailyBackup({ keep: opts?.keep });
    await dbManager.auditOnly('clinical.backup.daily', { name: res.name });
    return res;
  });
  bindIpcHandler(ipcMain, 'db:daily-backup-list', async () => ({ ok: true, copies: dbManager.listDailyBackups() }));
  // «Restaurar»: swaps the live DB for one daily copy. The renderer reloads after it.
  bindIpcHandler(ipcMain, 'db:daily-backup-restore', async (payload) => {
    const res = await dbManager.restoreDailyBackup(payload?.name);
    await dbManager.auditOnly('clinical.backup.daily_restore', { name: res.name });
    return res;
  });

  bindIpcHandler(ipcMain, 'db:backup-export-db', async () => {
    const dbPath = clinicalDbPath(ctx.userDataPath());
    if (!fs.existsSync(dbPath)) {
      return { ok: false, code: 'DB_NOT_FOUND', error: 'Clinical database file not found' };
    }
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Exportar copia de la base de datos (sin cifrar)',
      defaultPath: path.join(
        app.getPath('downloads'),
        `rplus-clinical-${new Date().toISOString().slice(0, 10)}.db`
      ),
      filters: [{ name: 'SQLite database', extensions: ['db'] }],
    });
    if (canceled || !filePath) {
      return { ok: false, canceled: true };
    }
    await dbManager.withTransaction((db, { audit }) => {
      const escaped = filePath.replace(/'/g, "''");
      try {
        db.exec(`VACUUM INTO '${escaped}'`);
      } catch {
        fs.copyFileSync(dbPath, filePath);
      }
      audit(getClientId(), 'clinical.backup.export', { format: 'db', path: path.basename(filePath) });
    });
    return { ok: true, path: filePath };
  });

  // «Borrado completo» (offline.mjs executeWipeAll), only after the typed BORRAR
  // confirm. Close the DB, erase it and R+'s own copies beside it, then relaunch
  // in the same tick: no renderer save can reopen the file in between.
  bindIpcHandler(ipcMain, 'db:wipe-local-and-relaunch', async (payload) => {
    if (!payload || payload.confirm !== 'BORRAR') return { ok: false, code: 'NOT_CONFIRMED' };
    try {
      dbManager.lock();
      eraseLocalClinicalFiles(ctx.userDataPath());
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'wipe_failed' };
    }
    app.relaunch();
    app.exit(0);
    return { ok: true };
  });

  bindIpcHandler(ipcMain, 'db:change-passphrase', async (payload) => {
    if (dbManager.getState() !== 'unlocked') {
      return ipcError(Object.assign(new Error('Database locked'), { code: 'DB_LOCKED' }));
    }
    await dbManager.changePassphrase({
      currentPassphrase: String(payload.currentPassphrase || ''),
      newPassphrase: String(payload.newPassphrase || ''),
      remember: !!payload.remember,
    });
    return { ok: true, state: dbManager.getState() };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreCloudOutboxHandlers(ctx) {
  const { ipcMain, dbManager } = ctx;

  bindIpcHandler(ipcMain, 'db:cloud-outbox-list', async () => {
    const rows = await dbManager.withTransaction((db) => listCloudOutbox(db));
    return { ok: true, rows };
  });

  bindIpcHandler(ipcMain, 'db:cloud-outbox-replace-all', async (payload) => {
    const rows = Array.isArray(payload?.rows) ? payload.rows : [];
    await dbManager.withTransaction((db) => replaceCloudOutbox(db, rows));
    return { ok: true };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbCoreWardDocsHandlers(ctx) {
  const { ipcMain, dbManager } = ctx;
  bindIpcHandler(ipcMain, 'db:ward-docs-list', async (payload) => ({
    ok: true,
    rows: await dbManager.withTransaction((db) => listWardDocs(db, payload?.kind)),
  }));
  bindIpcHandler(ipcMain, 'db:ward-docs-get', async (payload) => ({
    ok: true,
    body: await dbManager.withTransaction((db) => getWardDoc(db, payload?.kind, payload?.id)),
  }));
  bindIpcHandler(ipcMain, 'db:ward-docs-put', async (payload) => {
    await dbManager.withTransaction((db) => putWardDoc(db, payload));
    return { ok: true };
  });
  bindIpcHandler(ipcMain, 'db:ward-docs-remove', async (payload) => {
    await dbManager.withTransaction((db) => removeWardDoc(db, payload?.kind, payload?.id));
    return { ok: true };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
export function registerDbCoreHandlers(ctx) {
  registerDbCoreStatusHandlers(ctx);
  registerDbCoreUnlockHandlers(ctx);
  registerDbCoreClinicalHandlers(ctx);
  registerDbCoreCloudOutboxHandlers(ctx);
  registerDbCoreWardDocsHandlers(ctx);
  registerDbCoreAuditHandlers(ctx);
  registerDbCoreBackupHandlers(ctx);
}
