import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { serverRosterFromCensus } from './panel-admin-equipos-server.mjs';

const users = [
  { user_id: 'u1', username: 'ana', rank: 'R2', clinical_name: 'Ana', sala: 'S1', last_activity_at: '2026-12-16T10:00:00.000Z' },
  { user_id: 'u2', username: 'beto', rank: 'R1', clinical_name: 'Beto', sala: 'S1' },
  { user_id: 'u3', username: 'cris', rank: 'R1', clinical_name: 'Cris', sala: 'S1' },
];
const ward = (extra) => ({
  sala: 'S1',
  clinicalOps: {
    clinical_users: users,
    teams: [{ team_id: 't1', name: 'Equipo A', sala: 'S1' }, { team_id: 't2', name: 'Viejo', sala: 'S1' }],
    team_membership: [
      { team_id: 't1', user_id: 'u1', sub_area_fraction: 'A' },
      { team_id: 't1', user_id: 'u2', sub_area_fraction: 'B' },
      { team_id: 't1', user_id: 'u3', sub_area_fraction: 'A' },
    ],
    team_membership_removals: [{ team_id: 't1', user_id: 'u2', removed_at: '2026-12-15T00:00:00.000Z' }],
    team_membership_rejoins: [{ team_id: 't1', user_id: 'u3', joined_at: '2026-12-16T00:00:00.000Z' }],
    teams_archived: [{ team_id: 't2', archived_at: '2026-12-01T00:00:00.000Z' }],
    clinical_users_deleted: [],
    ...extra,
  },
});

describe('serverRosterFromCensus', () => {
  it('drops a member who left; archived team is hidden', () => {
    const r = serverRosterFromCensus([ward()]);
    assert.deepEqual(r.teams.map((t) => t.team_id), ['t1']);
    assert.deepEqual(r.teams[0].members.map((m) => m.user_id).sort(), ['u1', 'u3']); // u2 left
  });
  it('a rejoin newer than the leave brings the member back', () => {
    const r = serverRosterFromCensus([ward({ team_membership_removals: [{ team_id: 't1', user_id: 'u3', removed_at: '2026-12-10T00:00:00.000Z' }] })]);
    assert.ok(r.teams[0].members.some((m) => m.user_id === 'u3'));
  });
  it('a deleted user is not listed', () => {
    const r = serverRosterFromCensus([ward({ clinical_users_deleted: ['u1'] })]);
    assert.ok(!r.users.some((u) => u.user_id === 'u1'));
  });
  it('a ward that cannot be read is named and not filled', () => {
    const r = serverRosterFromCensus([ward(), { sala: 'S2', error: 'Sin sala activa este mes.' }, { sala: 'S3', clinicalOps: { enc: 1, iv: 'x', ct: 'y' } }]);
    assert.deepEqual(r.wardErrors.map((w) => w.sala), ['S2', 'S3']);
    assert.equal(r.teams.length, 1);
  });
});
