import { bindIpcHandler } from './ipc-handlers-bind.mjs';
import { readServiceConfig, wardUsage, saveServiceConfig } from './service-config-store.mjs';
import { applyClinicalWardConfig } from '../clinical-salas.mjs';
import { hasAdminAccessCode, verifyAdminAccessCode } from '../admin-access-code.mjs';
import { ADMIN_PIN_SERVER_META_KEY, getAppMeta } from './db-manager-app-meta.mjs';
import { checkAdminPin, pinCtxFor } from '../admin-pin-server.mjs';

/**
 * Ajustes › Servicio. Get also makes the saved list live in the main process
 * (the renderer calls it once after unlock). Save needs the admin code when one is set.
 * @param {import('./ipc-handlers-context.mjs').IpcHandlerContext} ctx
 */
export function registerDbServiceHandlers(ctx) {
  const { ipcMain, dbManager } = ctx;

  bindIpcHandler(ipcMain, 'db:service-config-get', async () => {
    const out = await dbManager.withTransaction((db) => ({
      config: readServiceConfig(db),
      usage: wardUsage(db),
      adminCodeSet: hasAdminAccessCode(db),
      // The one-way server-PIN flag (local read): the lock card then makes no claim about the PIN.
      adminPinServer: getAppMeta(db, ADMIN_PIN_SERVER_META_KEY) === '1',
    }));
    applyClinicalWardConfig(out.config);
    return { ok: true, ...out };
  });

  bindIpcHandler(ipcMain, 'db:service-config-save', async (payload) => {
    // Server PIN mode: Nube checks the PIN before the local save (offline → refused).
    const check = await checkAdminPin(pinCtxFor(dbManager, payload), payload.adminCode);
    if (check.mode === 'server' && !check.valid) return { ok: false, error: 'Código de administrador incorrecto.' };
    const out = await dbManager.withTransaction((db, { audit }) => {
      if (check.mode === 'local' && hasAdminAccessCode(db) && !verifyAdminAccessCode(db, payload.adminCode)) {
        return { ok: false, error: 'Código de administrador incorrecto.' };
      }
      const moves = payload.moves && typeof payload.moves === 'object' ? payload.moves : {};
      const saved = saveServiceConfig(db, { config: payload.config, moves });
      if (saved.ok) audit(ctx.getClientId(), 'service.config.save', { wards: saved.config.wards.length, moves: Object.keys(moves).length });
      return saved.ok ? { ...saved, usage: wardUsage(db) } : saved;
    });
    if (out.ok) applyClinicalWardConfig(out.config);
    return out;
  });
}
