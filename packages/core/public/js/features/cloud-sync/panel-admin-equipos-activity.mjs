import { mergeLastActivityIso } from '../../../../lib/clinical-user-activity.mjs';
import { clinicalActivityKind } from './panel-admin-html.mjs';

/** A clinical write this recent shows «Editando ahora». */
export const EDITING_MS = 15 * 60 * 1000;

/** A stamp further ahead than this is a wrong device clock, not an edit. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** @param {string|null|undefined} iso @param {number} [nowMs] */
export function isEditingNow(iso, nowMs = Date.now()) {
  const age = nowMs - new Date(String(iso || '')).getTime();
  return Number.isFinite(age) && age >= -CLOCK_SKEW_MS && age <= EDITING_MS;
}

/** @param {Map<string, string>} map @param {unknown} id @param {unknown} iso */
function keepNewest(map, id, iso) {
  const key = String(id || '');
  if (key && iso) map.set(key, mergeLastActivityIso(map.get(key), String(iso)) || '');
}

/** @param {object} room @param {Map<string, string>} edit @param {Map<string, string>} seen */
function readRoom(room, edit, seen) {
  for (const [key, v] of Object.entries(room?.entityVersions || {})) {
    if (clinicalActivityKind(key, key.split('/')[1] || '')) keepNewest(edit, v?.actorId, v?.updatedAt);
  }
  for (const u of room?.clinicalOps?.clinical_users || []) keepNewest(seen, u?.user_id, u?.last_activity_at);
}

/**
 * The admin's local roster only learns another sala's activity at app start.
 * The decrypted network census holds every sala's room now: take from it each
 * user's newest clinical write (`entityVersions` actor = clinical user id) and
 * the `last_activity_at` stored in that room's team list.
 * @param {object[]} clinicalUsers
 * @param {object[]} census one row per sala: `entityVersions`, `clinicalOps`
 */
export function foldCensusActivity(clinicalUsers, census) {
  const edit = new Map();
  const seen = new Map();
  for (const room of census || []) readRoom(room, edit, seen);
  return (clinicalUsers || []).map((u) => {
    const id = String(u?.user_id || '');
    const last_edit_at = edit.get(id) || '';
    const merged = mergeLastActivityIso(mergeLastActivityIso(u.last_activity_at, seen.get(id)), last_edit_at);
    return { ...u, last_activity_at: merged || u.last_activity_at || '', last_edit_at };
  });
}
