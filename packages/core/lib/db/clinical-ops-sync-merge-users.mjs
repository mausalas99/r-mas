import { appendClinicalUserActivityLog, touchClinicalUserActivity, getDeletedUserIds } from './clinical-access-db.mjs';
import { isValidUsernameFormat, normalizeUsername } from './clinical-username.mjs';

export function isLanStubUsername(raw) {
  const handle = normalizeUsername(raw || '');
  return /^peer_[a-z0-9_]+$/.test(handle);
}

/** @param {import('better-sqlite3').Database} db @param {string} userId */
export function stubUsernameForLanUserId(db, userId) {
  const uid = String(userId || '').trim();
  const compact = uid.replace(/-/g, '').toLowerCase();
  let base = ('peer_' + compact.slice(0, 20)).replace(/[^a-z0-9_]/g, 'x');
  if (!isValidUsernameFormat(base)) base = 'peer_' + compact.slice(0, 8).replace(/[^a-z0-9]/g, 'x') || 'peer_user';
  let candidate = base;
  let n = 2;
  while (
    db.prepare(`SELECT 1 AS ok FROM users WHERE username = ? COLLATE NOCASE AND user_id <> ?`).get(
      candidate,
      uid
    )
  ) {
    candidate = base.slice(0, 28) + '_' + String(n);
    n += 1;
  }
  return candidate;
}

function resolveMergeUserHandle(db, row) {
  const uid = String(row?.user_id || '');
  let handle = normalizeUsername(row?.username || '');
  const clinicalName = String(row?.clinical_name || '').trim();
  if (handle && isValidUsernameFormat(handle)) return { uid, handle };
  // A real @usuario is required: no peer_* stub for rows that lack one.
  if (!clinicalName) return null;
  const existingRow = db.prepare(`SELECT username FROM users WHERE user_id = ?`).get(uid);
  handle = normalizeUsername(existingRow?.username || '');
  if (!isValidUsernameFormat(handle) || isLanStubUsername(handle)) return null;
  return { uid, handle };
}

/**
 * Admin power is local-only in sync (server admin PIN plan, docs/core/33-server-admin-pin.md):
 * a pulled row never touches is_program_admin and never raises a rank to 'Admin'.
 * Not MIN(local, incoming): a stale computer must not demote an admin either.
 * @param {string|null|undefined} localRank rank stored here, or null for a new row
 */
function syncedRank(incomingRank, localRank) {
  const rank = String(incomingRank || 'R1');
  if (rank !== 'Admin' || localRank === 'Admin') return rank;
  return localRank || 'R1';
}

// COALESCE: an incoming row without a name or ward never empties a stored one.
function applyClinicalUserRowUpdate(db, userId, row, handle) {
  const local = db.prepare('SELECT rank FROM users WHERE user_id = ?').get(userId);
  db.prepare(
    `UPDATE users SET username = ?, rank = ?, clinical_name = COALESCE(?, clinical_name), sala = COALESCE(?, sala)
     WHERE user_id = ?`
  ).run(
    handle,
    syncedRank(row.rank, local?.rank),
    row.clinical_name || null,
    row.sala || null,
    userId
  );
  if (row.last_activity_at) {
    touchClinicalUserActivity(db, userId, String(row.last_activity_at), 'sync');
  }
}

function mergeClinicalUserByHandle(db, row, handle, stats) {
  const byHandle = db
    .prepare(`SELECT user_id FROM users WHERE username = ? COLLATE NOCASE`)
    .get(handle);
  if (!byHandle) return false;
  const targetId = String(byHandle.user_id);
  if (targetId === String(row?.user_id || '')) return false;
  const local = db.prepare('SELECT rank FROM users WHERE user_id = ?').get(targetId);

  db.prepare(
    `UPDATE users SET rank = ?, clinical_name = COALESCE(?, clinical_name), sala = COALESCE(?, sala)
     WHERE user_id = ?`
  ).run(
    syncedRank(row.rank, local?.rank),
    row.clinical_name || null,
    row.sala || null,
    targetId
  );
  if (row.last_activity_at) {
    touchClinicalUserActivity(db, targetId, String(row.last_activity_at), 'sync');
  }
  stats.updated += 1;
  return true;
}

export function mergeClinicalUsers(db, incomingRows) {
  const stats = { inserted: 0, updated: 0, upgradedFromStub: 0 };
  for (const row of incomingRows || []) {
    const resolved = resolveMergeUserHandle(db, row);
    if (!resolved) continue;
    const { uid, handle } = resolved;
    if (mergeClinicalUserByHandle(db, row, handle, stats)) continue;

    const existing = db
      .prepare(`SELECT user_id, username FROM users WHERE user_id = ?`)
      .get(uid);
    if (existing) {
      const wasStub = isLanStubUsername(existing.username);
      applyClinicalUserRowUpdate(db, uid, row, handle);
      stats.updated += 1;
      if (wasStub && !isLanStubUsername(handle)) stats.upgradedFromStub += 1;
      continue;
    }

    db.prepare(
      `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala, is_program_admin, last_activity_at)
       VALUES (?, ?, '', ?, '', '', ?, ?, 0, ?)`
    ).run(
      uid,
      handle,
      syncedRank(row.rank, null),
      row.clinical_name ?? null,
      row.sala ?? null,
      row.last_activity_at ? String(row.last_activity_at) : null
    );
    // Seed the Historial log too — the UPDATE paths get it via touchClinicalUserActivity.
    if (row.last_activity_at) appendClinicalUserActivityLog(db, uid, String(row.last_activity_at), 'sync');
    stats.inserted += 1;
  }
  return stats;
}

function collectIncomingReferencedUserIds(incoming) {
  const needed = new Set();
  const add = (uid) => {
    const id = String(uid || '').trim();
    if (id) needed.add(id);
  };
  const addFromRows = (rows, field) => {
    for (const row of rows || []) add(row?.[field]);
  };
  addFromRows(incoming?.team_membership, 'user_id');
  for (const row of incoming?.teams || []) {
    add(row?.created_by);
    add(row?.leader_user_id);
  }
  addFromRows(incoming?.team_guardia_today, 'user_id');
  addFromRows(incoming?.active_guardias, 'covering_user_id');
  return needed;
}

/**
 * 6.5.6 peers export teams/membership but not clinical_users — stub missing user_ids
 * so FK team_membership → users does not abort the whole LAN merge.
 *
 * @param {import('better-sqlite3').Database} db
 * @param {object} incoming
 * @returns {number} stubs created
 */
export function ensureStubUsersReferenced(db, incoming, deletedSet = null) {
  const tombstones = deletedSet || new Set(getDeletedUserIds(db));
  const needed = collectIncomingReferencedUserIds(incoming);
  if (!needed.size) return 0;

  const insert = db.prepare(
    `INSERT OR IGNORE INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala, is_program_admin)
     VALUES (?, ?, '', 'R1', '', '', NULL, NULL, 0)`
  );

  let created = 0;
  for (const uid of needed) {
    if (tombstones.has(uid)) continue;
    const exists = db.prepare(`SELECT 1 AS ok FROM users WHERE user_id = ?`).get(uid);
    if (exists) continue;
    insert.run(uid, stubUsernameForLanUserId(db, uid));
    created += 1;
  }
  return created;
}
