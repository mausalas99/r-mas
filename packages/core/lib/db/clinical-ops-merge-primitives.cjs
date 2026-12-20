'use strict';

// Shared by clinical-ops-bundle-merge.cjs (require, CommonJS) and
// clinical-ops-sync-merge-utils.mjs (import, ESM — Node can import a CJS
// module from ESM, but not the reverse, so the shared source lives here).

function indexBy(rows, key) {
  const map = new Map();
  for (const row of rows || []) {
    if (row && row[key] != null) map.set(String(row[key]), row);
  }
  return map;
}

function pickLastWriteRow(localRow, incomingRow, tsField) {
  if (!localRow) return incomingRow || null;
  if (!incomingRow) return localRow;
  const a = String(localRow[tsField] || '');
  const b = String(incomingRow[tsField] || '');
  return b >= a ? incomingRow : localRow;
}

// created_at is left out: each device stamps its own when it first stores an old team
// (insertTeamRow), so an untouched copy would beat a real edit made before that.
function teamRowVersion(row) {
  if (!row) return '';
  const stamps = [row.archived_at, row.updated_at]
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  return stamps.sort().pop() || '';
}

function pickTeamMergeWinner(localRow, incomingRow) {
  if (!localRow) return incomingRow || null;
  if (!incomingRow) return localRow;
  const a = teamRowVersion(localRow);
  const b = teamRowVersion(incomingRow);
  return b >= a ? incomingRow : localRow;
}

function membershipPairKey(row) {
  const teamId = String(row?.team_id || '').trim();
  const userId = String(row?.user_id || '').trim();
  if (!teamId || !userId) return '';
  return `${teamId}\0${userId}`;
}

function mergeTeamsArchivedRows(localRows, incomingRows) {
  const map = new Map();
  for (const row of [...(localRows || []), ...(incomingRows || [])]) {
    const teamId = String(row?.team_id || '').trim();
    const archivedAt = String(row?.archived_at || '').trim();
    if (!teamId || !archivedAt) continue;
    const prev = map.get(teamId);
    if (!prev || archivedAt >= String(prev.archived_at || '')) {
      map.set(teamId, { team_id: teamId, archived_at: archivedAt });
    }
  }
  return [...map.values()];
}

module.exports = {
  indexBy,
  pickLastWriteRow,
  teamRowVersion,
  pickTeamMergeWinner,
  membershipPairKey,
  mergeTeamsArchivedRows,
};
