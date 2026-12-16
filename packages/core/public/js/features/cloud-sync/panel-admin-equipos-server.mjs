import { isEncryptedEnvelope } from './crypto.mjs';
import { normalizeUsername } from '../../clinical-username.mjs';
import { mergeLastActivityIso } from '../../../../lib/clinical-user-activity.mjs';

/** The row of a pair with the newer stamp (a tie keeps the first). */
function newerBy(field, a, b) {
  return !a || String(b?.[field] || '') > String(a?.[field] || '') ? b : a;
}

/** @param {Map<string, object>} map @param {object[]|undefined} rows @param {(r: object) => string} keyOf @param {string} [stamp] */
function collect(map, rows, keyOf, stamp) {
  for (const row of rows || []) {
    const key = keyOf(row);
    if (key) map.set(key, stamp ? newerBy(stamp, map.get(key), row) : map.get(key) || row);
  }
}

const pair = (r) => (r?.team_id && r?.user_id ? `${r.team_id}\0${r.user_id}` : '');
const idOf = (field) => (r) => String(r?.[field] || '').trim();

/** A leave counts unless a rejoin of the same pair is strictly newer (same rule as the app). */
function isLeft(removal, rejoin) {
  return !!removal && !(rejoin?.joined_at && String(rejoin.joined_at) > String(removal.removed_at || ''));
}

/** @param {Array<{ sala: string, clinicalOps?: object|null, error?: string }>} census */
function readableDocs(census) {
  const wardErrors = [];
  const docs = [];
  for (const room of census || []) {
    const ops = room?.clinicalOps;
    if (room?.error) wardErrors.push({ sala: room.sala, message: String(room.error) });
    else if (!ops || isEncryptedEnvelope(ops)) wardErrors.push({ sala: room?.sala, message: 'Cerrada: esta computadora no puede abrirla.' });
    else docs.push(ops);
  }
  return { docs, wardErrors };
}

/** The user of each id, newest activity kept, one row across wards. @param {object[]} docs */
function usersAcrossWards(docs) {
  const users = new Map();
  for (const d of docs) {
    for (const u of d.clinical_users || []) {
      const id = idOf('user_id')(u);
      const prev = users.get(id);
      if (id) users.set(id, { ...(prev || {}), ...u, last_activity_at: mergeLastActivityIso(prev?.last_activity_at, u.last_activity_at) || '' });
    }
  }
  return users;
}

/**
 * Teams, members and users of the whole network, from the decrypted census
 * (what the other computers hold in each ward's room), never the admin's own
 * database. Wards that cannot be read come back in `wardErrors`.
 * @param {Array<{ sala: string, clinicalOps?: object|null, error?: string }>} census
 * @returns {{ users: object[], teams: object[], wardErrors: Array<{ sala: string, message: string }> }}
 */
export function serverRosterFromCensus(census) {
  const { docs, wardErrors } = readableDocs(census);
  const teams = new Map(), member = new Map(), removed = new Map(), rejoined = new Map();
  const gone = new Set(), archived = new Set();
  for (const d of docs) {
    collect(teams, d.teams, idOf('team_id'));
    collect(member, d.team_membership, pair, 'cycle_set_at');
    collect(removed, d.team_membership_removals, pair, 'removed_at');
    collect(rejoined, d.team_membership_rejoins, pair, 'joined_at');
    (d.clinical_users_deleted || []).forEach((id) => gone.add(String(id)));
    (d.teams_archived || []).forEach((t) => archived.add(String(t?.team_id || '')));
  }
  const rosterUsers = [...usersAcrossWards(docs).values()].filter((u) => !gone.has(String(u.user_id)) && normalizeUsername(u.username || ''));
  const byId = new Map(rosterUsers.map((u) => [String(u.user_id), u]));
  const membersOf = (teamId) =>
    [...member.entries()]
      .filter(([k, m]) => m.team_id === teamId && byId.has(String(m.user_id)) && !isLeft(removed.get(k), rejoined.get(k)))
      .map(([, m]) => {
        const u = byId.get(String(m.user_id));
        return { team_id: m.team_id, user_id: m.user_id, sub_area_fraction: m.sub_area_fraction ?? null, username: u.username, rank: u.rank, clinical_name: u.clinical_name };
      });
  const rosterTeams = [...teams.values()]
    .filter((t) => !archived.has(String(t.team_id)))
    .map((t) => ({ ...t, members: membersOf(t.team_id) }));
  return { users: rosterUsers.map((u) => ({ ...u, activity_history: [] })), teams: rosterTeams, wardErrors };
}
