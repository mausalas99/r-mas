import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// Only the Nube runtime is faked: the refresh, the missing count and the DB reads are the real ones.
registerHooks({
  resolve(spec, ctx, next) {
    if (spec.endsWith('/panel-conexion-runtime.mjs')) {
      return { url: 'data:text/javascript,export const getSharedNubeRuntime = () => globalThis.fakeNubeRuntime;', shortCircuit: true };
    }
    if (spec.endsWith('/cloud-sync/autostart.mjs')) {
      return { url: 'data:text/javascript,export const autostartCloudSyncIfConfigured = async () => null;', shortCircuit: true };
    }
    return next(spec, ctx);
  },
});

let teams = [{ team_id: 't1', name: 'EQUIPO DEMO UNO' }];
globalThis.window = {
  electronAPI: {
    dbClinicalLoadAll() {},
    dbClinicalTeamsList: async () => ({ ok: true, teams }),
    dbClinicalScopeContext: async () => ({
      ok: true,
      context: { teams, assignments: [{ patient_id: 'demo-missing', team_id: 't1' }] },
    }),
  },
};

const { clinicalSessionContext } = await import('../clinical-session-context.mjs');
const { setCloudRoomConnected } = await import('../features/cloud-sync/nube-sync-policy.mjs');
const { refreshClinicalPatientListForScope } = await import('./census-nube-pull.mjs');

test('a refresh that pulls missing patients ends, and reads the DB again after the pull', async () => {
  clinicalSessionContext.user = { user_id: 'r4', rank: 'R4', username: 'demo' };
  setCloudRoomConnected(true);
  let cycles = 0;
  globalThis.fakeNubeRuntime = {
    syncCycle: async () => {
      cycles += 1;
      teams = [...teams, { team_id: 't2', name: 'EQUIPO DEMO DOS' }];
    },
  };
  const ended = await Promise.race([
    refreshClinicalPatientListForScope({ allowLanPull: true }).then(() => true),
    new Promise((resolve) => { setTimeout(() => resolve(false), 1500); }),
  ]);
  assert.equal(cycles, 1, 'the pull ran');
  assert.equal(ended, true, 'the refresh waits on itself and never ends');
  assert.deepEqual(clinicalSessionContext.teams.map((t) => t.team_id), ['t1', 't2']);
});
