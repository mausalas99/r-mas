/**
 * Ajustes › Servicio: plain data for the screen (rows, counts, change lines) and
 * the patient move a ward retirement needs. No DOM here.
 */
import { diffServiceConfig } from '../../../lib/clinical-ward-config.mjs';
import { resolvePatientSala } from '../../../lib/clinical-scope/patient-sala.mjs';

/** @param {object[]} patients @returns {Record<string, number>} */
export function patientCountsByWard(patients) {
  const counts = {};
  for (const p of patients || []) {
    if (!p || p.isDemo) continue;
    const sala = resolvePatientSala(p);
    if (sala) counts[sala] = (counts[sala] || 0) + 1;
  }
  return counts;
}

/** @param {string} id @param {Record<string, { users: number, teams: number }>} usage @param {Record<string, number>} patientCounts */
export function wardInUse(id, usage, patientCounts) {
  const u = usage?.[id];
  return !!(patientCounts?.[id] || u?.users || u?.teams);
}

/**
 * @param {import('../../../lib/clinical-ward-config.mjs').ServiceConfig} draft
 * @param {import('../../../lib/clinical-ward-config.mjs').ServiceConfig} saved
 * @param {Record<string, { users: number, teams: number }>} usage
 * @param {Record<string, number>} patientCounts
 */
export function wardRows(draft, saved, usage, patientCounts) {
  const before = new Map(saved.wards.map((w) => [w.id, w]));
  const rows = draft.wards.map((w) => {
    const old = before.get(w.id);
    let status = '';
    if (!old) status = 'Nueva';
    else if (w.retired && !old.retired) status = 'Se retira';
    else if (!w.retired && old.retired) status = 'Vuelve';
    else if (old.label !== w.label) status = 'Renombrada';
    return {
      ...w,
      status,
      patients: patientCounts?.[w.id] || 0,
      users: usage?.[w.id]?.users || 0,
      teams: usage?.[w.id]?.teams || 0,
    };
  });
  return {
    wards: rows.filter((r) => !r.retired && r.kind !== 'rotacion'),
    rotations: rows.filter((r) => !r.retired && r.kind === 'rotacion'),
    retired: rows.filter((r) => r.retired),
  };
}

const GUARD = { sala: 'como sala', aparte: 'con letras A a D', rotacion: 'como rotación' };

/**
 * One plain line per change, for the save bar and the import preview.
 * @param {import('../../../lib/clinical-ward-config.mjs').ServiceConfig} saved
 * @param {import('../../../lib/clinical-ward-config.mjs').ServiceConfig} draft
 * @param {Record<string, string>} [moves]
 */
export function changeLines(saved, draft, moves = {}) {
  const label = (id) => draft.wards.find((w) => w.id === id)?.label || id;
  return diffServiceConfig(saved, draft).map((c) => {
    if (c.type === 'service') return `El servicio se llama «${c.to || 'sin nombre'}».`;
    if (c.type === 'add') return `Nueva: ${c.to}.`;
    if (c.type === 'rename') return `«${c.from}» pasa a llamarse «${c.to}».`;
    if (c.type === 'retire') return moves[c.id] ? `Se retira «${c.from}». Su gente pasa a «${label(moves[c.id])}».` : `Se retira «${c.from}».`;
    if (c.type === 'restore') return `Vuelve «${c.to}».`;
    return `«${label(c.id)}» reparte la guardia ${GUARD[c.to] || c.to}.`;
  });
}

/**
 * Point each patient of a retired ward at its new ward. Returns how many moved.
 * Same edit as changing the ward in the patient form; the caller persists.
 * @param {object[]} patients @param {Record<string, string>} moves
 */
export function movePatients(patients, moves) {
  let moved = 0;
  for (const p of patients || []) {
    if (!p || p.isDemo) continue;
    const to = moves[resolvePatientSala(p)];
    if (to) {
      p.sala = to;
      moved += 1;
    }
  }
  return moved;
}

/**
 * Servicio lock (owner 2026-12-11: "have it ask for admin code whenever someone tries to enter
 * that screen"). `prompt` checks the code in the main process and resolves to it, or to null on
 * cancel; a wrong code keeps the prompt open. The code lives in memory only and goes with the save.
 * @param {() => Promise<string|null>} prompt
 */
export async function unlockService(prompt) {
  const code = (await prompt()) || null;
  return { code, cancelled: !code };
}

/** Leaving the section or closing Ajustes locks it again. */
export function relockService() {
  return { code: null, cancelled: false };
}
