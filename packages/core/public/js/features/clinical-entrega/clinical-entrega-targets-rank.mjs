import { isOnCallToday, salaOnCallR1, salaOnCallR2 } from '../../clinico-access.mjs';
import { clinicalSessionContext } from '../../clinical-access-runtime.mjs';
import { mergeSalaGuardiaTodayRows, uniqueByUserId } from './clinical-entrega-util.mjs';

/** @param {object[]} all @param {object[]} teamList @param {Date} now */
export function listEntregaTargetsR3(all, teamList, now) {
  const suggestedIds = new Set();
  teamList.forEach((team) => {
    if (!isOnCallToday(team, 'R3', now)) return;
    (team.members || []).forEach((m) => {
      if (m?.user_id) suggestedIds.add(String(m.user_id));
    });
  });
  const targets = all.filter((u) => suggestedIds.has(u.user_id));
  return {
    flow: 'r3_suggest',
    targets: targets.length ? uniqueByUserId(targets) : all,
  };
}

/** Every R1 on call today in these wards. @param {object[]} all @param {object[]} teamList @param {string[]} salas @param {Date} now */
function onCallR1Users(all, teamList, salas, now) {
  const today = mergeSalaGuardiaTodayRows(teamList, clinicalSessionContext.salaGuardiaToday || []);
  const ids = new Set(
    salas.flatMap((sala) => salaOnCallR1(teamList, sala, now, today)).map((r) => String(r.user_id))
  );
  return all.filter((u) => u.rank === 'R1' && ids.has(u.user_id));
}

/** @param {object[]} joinedTeams */
const salasOf = (joinedTeams) => [
  ...new Set(joinedTeams.map((t) => String(t.sala || '').trim()).filter(Boolean)),
];

/** @param {object[]} all @param {object[]} teamList @param {object[]} joinedTeams @param {Date} now */
export function listEntregaTargetsR2(all, teamList, joinedTeams, now) {
  const r2GuardiaIds = new Set(salaOnCallR2(teamList, now).map((r) => r.user_id));
  const r2GuardiaUsers = all.filter((u) => r2GuardiaIds.has(u.user_id));
  const r4s = all.filter((u) => u.rank === 'R4');
  const base = [...r2GuardiaUsers, ...r4s];
  if (!base.length) return { flow: 'r2_handoff', targets: all };
  // R1s last: the first entry is the fallback suggestion.
  const targets = uniqueByUserId([...base, ...onCallR1Users(all, teamList, salasOf(joinedTeams), now)]);
  return { flow: 'r2_handoff', targets };
}

/**
 * @param {object[]} all
 * @param {object[]} teamList
 * @param {object[]} joinedTeams
 * @param {Date} now
 */
export function listEntregaTargetsR1(all, teamList, joinedTeams, now) {
  const onCallTargets = onCallR1Users(all, teamList, salasOf(joinedTeams).slice(0, 1), now);

  const joinedIds = new Set(joinedTeams.map((t) => String(t.team_id)));
  const fractions = new Set(
    joinedTeams.map((t) => String(t.sub_area_fraction || '').trim()).filter(Boolean)
  );
  const peerTargets = all.filter((u) => {
    if (u.rank !== 'R1') return false;
    return teamList.some((team) => {
      const member = (team.members || []).some((m) => String(m.user_id) === u.user_id);
      if (!member) return false;
      if (joinedIds.has(String(team.team_id))) return true;
      const frac = String(team.sub_area_fraction || '').trim();
      return frac && fractions.has(frac);
    });
  });
  const targets = uniqueByUserId([...onCallTargets, ...peerTargets]);
  return { flow: 'r1', targets: targets.length ? targets : all };
}
