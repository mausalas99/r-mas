import {
  resolveBootstrapClinicalUser,
  fetchActiveGuardias,
  fetchOrphanActiveGuardias,
  resolveActiveGuardia,
  upsertActiveGuardia,
  upsertRotationCycle,
  getActiveRotationCycle,
  archiveRotationAndTeams,
  migrateLinkedTeamPatients,
  releaseArchivedTeamPatients,
  fetchIncomingAssignments,
  getClinicalScopeContext,
  runRotationMonthTick,
  effectiveTeamSala,
  getTeamById,
} from './clinical-access-db.mjs';
import { getClinicalProfile } from './clinical-access-users.mjs';
import { canConfigureRotation } from './clinical-privileges.mjs';
import { stampRotationNuevaAt } from './clinical-ops-sync.mjs';
import { bindIpcHandler } from './ipc-handlers-bind.mjs';

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbGuardiaReadHandlers(ctx) {
  const { ipcMain, dbManager, getClientId } = ctx;

  bindIpcHandler(ipcMain, 'db:clinical-access-bootstrap', async (payload) => {
    const result = await dbManager.withTransaction((db, { audit }) => {
      const user = resolveBootstrapClinicalUser(db, {
        clientId: String(payload.clientId || getClientId()),
        rank: String(payload.rank || 'R1'),
        preferredUserId: payload.preferredUserId ? String(payload.preferredUserId) : undefined,
        preferredUsername: payload.preferredUsername
          ? String(payload.preferredUsername)
          : undefined,
      });
      const guardias = fetchActiveGuardias(db, user.userId);
      const orphans = fetchOrphanActiveGuardias(db, user.userId);
      audit(getClientId(), 'clinical.access.bootstrap', {
        userId: user.userId,
        guardiaCount: guardias.length,
      });
      return { user, guardias, orphans };
    });
    return { ok: true, ...result };
  });

  bindIpcHandler(ipcMain, 'db:clinical-scope-context', async (payload) => {
    const context = await dbManager.withTransaction((db) =>
      getClinicalScopeContext(db, payload.userId ? String(payload.userId) : undefined)
    );
    return { ok: true, context };
  });

  bindIpcHandler(ipcMain, 'db:guardia-census', async (payload) => {
    const result = await dbManager.withTransaction((db) => {
      const userId = payload.userId ? String(payload.userId) : null;
      const guardias = fetchActiveGuardias(db, userId || undefined);
      const orphans = fetchOrphanActiveGuardias(db, userId || undefined);
      return { guardias, orphans };
    });
    return { ok: true, ...result };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbGuardiaMutationHandlers(ctx) {
  const { ipcMain, dbManager, getClientId } = ctx;

  bindIpcHandler(ipcMain, 'db:guardia-resolve', async (payload) => {
    const row = await dbManager.withTransaction((db, { audit }) => {
      const res = resolveActiveGuardia(db, {
        patientId: payload.patientId ? String(payload.patientId) : undefined,
        guardiaId: payload.guardiaId ? String(payload.guardiaId) : undefined,
      });
      if (res.resolved) {
        audit(getClientId(), 'entrega.resolve', {
          patientId: res.patient_id,
          guardiaId: res.guardia_id,
        });
      }
      return res;
    });
    return { ok: true, ...row };
  });

  bindIpcHandler(ipcMain, 'db:guardia-upsert', async (payload) => {
    const guardia = await dbManager.withTransaction((db, { audit }) => {
      const row = upsertActiveGuardia(db, {
        patientId: String(payload.patientId || ''),
        coveringUserId: String(payload.coveringUserId || ''),
        sourceTeamId: String(payload.sourceTeamId || ''),
        guardiaId: payload.guardiaId ? String(payload.guardiaId) : undefined,
        isCritical: payload.isCritical,
        pendientesJson: payload.pendientesJson,
        vitalsFrequency: payload.vitalsFrequency,
        lastVitalsCheck: payload.lastVitalsCheck ? String(payload.lastVitalsCheck) : undefined,
      });
      audit(getClientId(), 'entrega.assign', {
        patientId: row.patient_id,
        guardiaId: row.guardia_id,
        coveringUserId: row.covering_user_id,
      });
      return row;
    });
    return { ok: true, guardia };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
function registerDbGuardiaRotationHandlers(ctx) {
  const { ipcMain, dbManager, getClientId } = ctx;

  bindIpcHandler(ipcMain, 'db:rotation-cycle-get', async () => {
    const cycle = await dbManager.withTransaction((db) => getActiveRotationCycle(db));
    return { ok: true, cycle: cycle ?? null };
  });

  bindIpcHandler(ipcMain, 'db:rotation-cycle-upsert', async (payload) => {
    const cycle = await dbManager.withTransaction((db) =>
      upsertRotationCycle(db, {
        monthEndAt: String(payload.monthEndAt || ''),
        effectiveAt: String(payload.effectiveAt || ''),
        previewDays: payload.previewDays ?? 2,
        createdBy: payload.createdBy ? String(payload.createdBy) : undefined,
      })
    );
    return { ok: true, cycle };
  });

  bindIpcHandler(ipcMain, 'db:rotation-nueva', async (payload) => {
    const userId = String(payload.userId || '');
    return dbManager.withTransaction((db, { audit }) => {
      // Rank comes from this DB row, never from the renderer payload.
      // ponytail: main has no signed-in session, so userId is still renderer-supplied.
      if (!canConfigureRotation(userId ? getClinicalProfile(db, userId) : null)) {
        audit(getClientId(), 'rotation.nueva.denied', { userId: userId || null });
        return {
          ok: false,
          code: 'FORBIDDEN',
          error: 'Solo R4 o un administrador del programa puede iniciar una nueva rotación.',
        };
      }
      const now = new Date().toISOString();
      archiveRotationAndTeams(db, { stampIso: now });
      const migration = migrateLinkedTeamPatients(db, now);
      releaseArchivedTeamPatients(db, now);
      stampRotationNuevaAt(db, now);
      audit(getClientId(), 'rotation.nueva', { userId });
      return { ok: true, migratedPatients: migration.migrated };
    });
  });

  // Day-1 tick: promote staged teams whose month began, move this device's user into
  // their team for the new month (leaving the old ones), archive emptied old teams.
  bindIpcHandler(ipcMain, 'db:rotation-month-tick', async (payload) => {
    const userId = String(payload?.userId || '');
    return dbManager.withTransaction((db, { audit }) => {
      const res = runRotationMonthTick(db, userId);
      const salaOf = (teamId) => {
        const team = getTeamById(db, teamId);
        return team ? effectiveTeamSala(db, team) : '';
      };
      const salas = [
        ...new Set(
          [...res.promoted, ...res.left.map((t) => t.team_id), ...res.teams.map((t) => t.team_id), ...res.archived]
            .map(salaOf)
            .filter(Boolean)
        ),
      ];
      if (res.changed) {
        audit(getClientId(), 'rotation.month_tick', {
          userId: userId || null,
          month: res.month,
          promoted: res.promoted.length,
          left: res.left.length,
          archived: res.archived.length,
          migratedPatients: res.migratedPatients,
          releasedPatients: res.releasedPatients,
        });
      }
      return { ok: true, ...res, salas };
    });
  });

  bindIpcHandler(ipcMain, 'db:rotation-incoming-assignments', async () => {
    const assignments = await dbManager.withTransaction((db) =>
      fetchIncomingAssignments(db, new Date().toISOString())
    );
    return { ok: true, assignments };
  });
}

/** @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx */
export function registerDbGuardiaHandlers(ctx) {
  registerDbGuardiaReadHandlers(ctx);
  registerDbGuardiaMutationHandlers(ctx);
  registerDbGuardiaRotationHandlers(ctx);
}
