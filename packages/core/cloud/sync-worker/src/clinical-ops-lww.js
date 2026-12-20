/**
 * clinicalOps is a whole-doc room field. Join/profile pushes must not wipe
 * peer patient_team_assignment / membership that the sender has not pulled yet.
 */

function rowKey(row, fields) {
  if (!row || typeof row !== 'object') return '';
  const parts = [];
  for (let i = 0; i < fields.length; i += 1) {
    const part = String(row[fields[i]] || '').trim();
    if (!part) return '';
    parts.push(part);
  }
  return parts.join('\0');
}

// A patient moved to no team is a row with team_id '' — keep it (emptyOk), and key it by
// effective_at like the desktop table so a later re-assign to the same team is not dropped.
function assignmentKey(row) {
  if (!row || typeof row !== 'object') return '';
  const pid = String(row.patient_id || '').trim();
  const at = String(row.effective_at || '').trim();
  if (!pid || !at || row.team_id == null) return '';
  return [pid, String(row.team_id).trim(), at].join('\0');
}

function unionRows(localRows, incomingRows, keyFields, keyOf = (row) => rowKey(row, keyFields)) {
  const map = new Map();
  for (const row of localRows || []) {
    const key = keyOf(row);
    if (key) map.set(key, { ...row });
  }
  for (const row of incomingRows || []) {
    const key = keyOf(row);
    if (key && !map.has(key)) map.set(key, { ...row });
  }
  return [...map.values()];
}

/**
 * Leave / rejoin rows: one per (team, user), the newest stamp wins (incoming on a tie).
 * Text compare of ISO stamps: every writer uses toISOString-style UTC with ms and Z.
 * Keep in sync with the desktop's mergeMembershipPairRows
 * (lib/db/clinical-ops-sync-merge-utils.mjs) and the renderer pull fold
 * (public/js/features/cloud-sync/pull-apply-state.mjs). A plain union kept the first
 * stamp ever stored, so one old leave beat every later rejoin (2026-12-10).
 */
function newestStampRows(localRows, incomingRows, stampField) {
  const map = new Map();
  for (const row of [...(localRows || []), ...(incomingRows || [])]) {
    const key = rowKey(row, ['team_id', 'user_id']);
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || String(row[stampField] || '') >= String(prev[stampField] || '')) map.set(key, { ...row });
  }
  return [...map.values()];
}

/**
 * Membership rows: union, but an incoming row replaces the stored one when its
 * cycle letter is newer (cycle_set_at). Keep in sync with the desktop's
 * mergeTeamMembership (lib/db/clinical-ops-sync-merge-membership.mjs) and the
 * renderer pull fold (public/js/features/cloud-sync/pull-apply-state.mjs).
 */
function cycleIsNewer(stored, incoming) {
  if (!incoming?.sub_area_fraction) return false;
  if (!stored?.sub_area_fraction) return true;
  return String(incoming.cycle_set_at || '') > String(stored.cycle_set_at || '');
}

function mergeMembershipRows(localRows, incomingRows) {
  const map = new Map();
  for (const row of localRows || []) {
    const key = rowKey(row, ['team_id', 'user_id']);
    if (key) map.set(key, { ...row });
  }
  for (const row of incomingRows || []) {
    const key = rowKey(row, ['team_id', 'user_id']);
    if (key && (!map.has(key) || cycleIsNewer(map.get(key), row))) map.set(key, { ...row });
  }
  return [...map.values()];
}

/** Newest edit stamp, never created_at (it differs per device) — same rule as teamRowVersion in lib/db/clinical-ops-merge-primitives.cjs. */
function teamVersion(row) {
  return [row?.archived_at, row?.updated_at].map((v) => String(v || '').trim()).sort().pop() || '';
}

/** Teams: an incoming row older than the stored one (a device that missed an edit) loses. */
function mergeTeamRows(localRows, incomingRows) {
  const stored = new Map((localRows || []).map((row) => [String(row?.team_id || '').trim(), teamVersion(row)]));
  const fresh = (incomingRows || []).filter(
    (row) => teamVersion(row) >= (stored.get(String(row?.team_id || '').trim()) || '')
  );
  return mergeById(localRows, fresh, 'team_id');
}

function mergeById(localRows, incomingRows, idField) {
  const map = new Map();
  for (const row of localRows || []) {
    const id = String(row?.[idField] || '').trim();
    if (id) map.set(id, { ...row });
  }
  for (const row of incomingRows || []) {
    const id = String(row?.[idField] || '').trim();
    if (id) map.set(id, { ...row });
  }
  return [...map.values()];
}

/**
 * @param {unknown} prev
 * @param {unknown} incoming
 */
export function mergeClinicalOpsLww(prev, incoming) {
  if (!incoming || typeof incoming !== 'object') {
    return prev && typeof prev === 'object' ? prev : null;
  }
  if (!prev || typeof prev !== 'object') return incoming;
  const local = /** @type {Record<string, unknown>} */ (prev);
  const next = /** @type {Record<string, unknown>} */ (incoming);
  return {
    ...local,
    ...next,
    teams: mergeTeamRows(local.teams, next.teams),
    clinical_users: mergeById(local.clinical_users, next.clinical_users, 'user_id'),
    patient_team_assignment: unionRows(
      local.patient_team_assignment,
      next.patient_team_assignment,
      [],
      assignmentKey
    ),
    team_membership: mergeMembershipRows(local.team_membership, next.team_membership),
    team_membership_removals: newestStampRows(local.team_membership_removals, next.team_membership_removals, 'removed_at'),
    team_membership_rejoins: newestStampRows(local.team_membership_rejoins, next.team_membership_rejoins, 'joined_at'),
  };
}
