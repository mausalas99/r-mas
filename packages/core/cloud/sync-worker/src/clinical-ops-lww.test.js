// Leave and rejoin rows keep the NEWEST stamp per (team, user): the first stamp ever
// stored must not win for ever (2026-12-10: a 1 Dec leave beat every later rejoin).
// Same rule as the desktop merge (lib/db/clinical-ops-sync-merge-utils.mjs) and the
// renderer pull fold (public/js/features/cloud-sync/pull-apply-state.mjs).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mergeClinicalOpsLww } from './clinical-ops-lww.js';

const T = 'team-1';
const U = 'user-1';
const rem = (at) => ({ team_id: T, user_id: U, removed_at: at });
const rej = (at) => ({ team_id: T, user_id: U, joined_at: at });

describe('mergeClinicalOpsLww leave/rejoin stamps', () => {
  it('a: a newer rejoin replaces the stored one', () => {
    const out = mergeClinicalOpsLww(
      { team_membership_rejoins: [rej('2026-12-01T12:35:36.000Z')] },
      { team_membership_rejoins: [rej('2026-12-10T20:03:45.123Z')] }
    );
    assert.deepEqual(out.team_membership_rejoins, [rej('2026-12-10T20:03:45.123Z')]);
  });

  it('b: a newer leave replaces the stored one (a leave after a rejoin)', () => {
    const out = mergeClinicalOpsLww(
      { team_membership_removals: [rem('2026-12-01T21:56:57.000Z')] },
      { team_membership_removals: [rem('2026-12-10T20:10:00.000Z')] }
    );
    assert.deepEqual(out.team_membership_removals, [rem('2026-12-10T20:10:00.000Z')]);
  });

  it('c: an older incoming stamp does not replace the stored one', () => {
    const out = mergeClinicalOpsLww(
      { team_membership_removals: [rem('2026-12-10T20:10:00.000Z')], team_membership_rejoins: [rej('2026-12-10T20:03:45.123Z')] },
      { team_membership_removals: [rem('2026-12-01T21:56:57.000Z')], team_membership_rejoins: [rej('2026-12-01T12:35:36.000Z')] }
    );
    assert.deepEqual(out.team_membership_removals, [rem('2026-12-10T20:10:00.000Z')]);
    assert.deepEqual(out.team_membership_rejoins, [rej('2026-12-10T20:03:45.123Z')]);
  });

  it('other pairs and a row with no stamp are kept as before', () => {
    const other = { team_id: T, user_id: 'user-2', removed_at: '2026-12-02T00:00:00.000Z' };
    const out = mergeClinicalOpsLww(
      { team_membership_removals: [rem('2026-12-01T21:56:57.000Z'), other] },
      { team_membership_removals: [{ team_id: T, user_id: U }] }
    );
    assert.deepEqual(out.team_membership_removals, [rem('2026-12-01T21:56:57.000Z'), other]);
  });
});

describe('mergeClinicalOpsLww teams', () => {
  it('a late push with an old team row does not undo a newer team edit', () => {
    const staged = { team_id: 't1', rotation_active: 0, updated_at: '2026-12-01T00:00:00.000Z' };
    const active = { team_id: 't1', rotation_active: 1, updated_at: '2026-12-16T00:00:00.000Z' };
    assert.deepEqual(mergeClinicalOpsLww({ teams: [active] }, { teams: [staged] }).teams, [active]);
    assert.deepEqual(mergeClinicalOpsLww({ teams: [staged] }, { teams: [active] }).teams, [active]);
    // created_at is each device's first sight of the team: it never beats a real edit.
    const seenLate = { ...staged, created_at: '2026-12-20T00:00:00.000Z' };
    assert.deepEqual(mergeClinicalOpsLww({ teams: [seenLate] }, { teams: [active] }).teams, [active]);
  });
});
