/**
 * Torre HU sidebar: patients grouped by team, with one-tap handout of the post-call team's
 * patients. Pure data; patients-list.mjs gathers the inputs and does the assignment.
 */
import { isOnCallToday } from '../../../lib/clinical-scope/cycle-letters.mjs';
import { resolvePatientCensusTeamId } from './patients-clinical-filter.mjs';

const TORRE = 'Torre HU';
const letterOf = (t) => String(t.sub_area_fraction || t.name || '').trim().toUpperCase();

/**
 * @returns {null | { patients: object[], groups: {key: string, title: string, ids: string[]}[],
 *   actions: Map<string, {to?: {teamId: string, letter: string}[], undo?: {teamId: string, label: string}}> }}
 *   null = this user or census does not use Torre HU grouping.
 */
export function buildTorreGroups({ userSala, patients, teams, assignments, now, moved }) {
  if (String(userSala || '').trim() !== TORRE) return null;
  const torre = (teams || [])
    .filter((t) => t.service === TORRE || t.sala === TORRE)
    .sort((a, b) => letterOf(a).localeCompare(letterOf(b)));
  if (!torre.length) return null;

  // Post = on call yesterday. R1 is a literal: Torre HU uses the shared A–D cycle for every rank.
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const post = torre.find((t) => isOnCallToday(t, 'R1', yesterday));
  const ordered = post ? [post, ...torre.filter((t) => t !== post)] : torre;

  const buckets = new Map(ordered.map((t) => [String(t.team_id), []]));
  const none = [];
  const actions = new Map();
  const targets = torre
    .filter((t) => t !== post)
    .map((t) => ({ teamId: String(t.team_id), letter: letterOf(t) }));

  for (const p of patients) {
    const id = String(p.id);
    const teamId = resolvePatientCensusTeamId(p, torre, assignments, now);
    (buckets.get(teamId) || none).push(p);
    const was = moved.get(id);
    if (was && was.to === teamId) {
      const from = torre.find((t) => String(t.team_id) === was.from);
      actions.set(id, {
        undo: { teamId: was.from, label: from ? 'Deshacer · venía de ' + letterOf(from) : 'Deshacer' },
      });
    } else if (!buckets.has(teamId) || (post && teamId === String(post.team_id))) {
      actions.set(id, { to: targets });
    }
  }

  const groups = ordered.map((t) => ({
    key: String(t.team_id),
    title: (t === post ? 'Postguardia · ' : '') + 'Equipo ' + letterOf(t),
    rows: buckets.get(String(t.team_id)),
  }));
  if (none.length) groups.push({ key: 'none', title: 'Sin equipo', rows: none });

  return {
    patients: groups.flatMap((g) => g.rows),
    groups: groups.map(({ key, title, rows }) => ({ key, title, ids: rows.map((p) => String(p.id)) })),
    actions,
  };
}
