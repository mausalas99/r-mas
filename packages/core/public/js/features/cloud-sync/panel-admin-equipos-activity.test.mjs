import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { foldCensusActivity, isEditingNow } from './panel-admin-equipos-activity.mjs';

describe('foldCensusActivity', () => {
  const census = [
    {
      entityVersions: {
        'entries/p1/note': { updatedAt: '2026-12-16T15:00:00.000Z', actorId: 'u1' },
        'entries/p1/fields': { updatedAt: '2026-12-16T16:00:00.000Z', actorId: 'u1' }, // archive: not care
      },
      clinicalOps: { clinical_users: [{ user_id: 'u2', last_activity_at: '2026-12-16T14:00:00.000Z' }] },
    },
  ];
  const users = [
    { user_id: 'u1', last_activity_at: '2026-12-10T00:00:00.000Z' },
    { user_id: 'u2', last_activity_at: '' },
    { user_id: 'u3', last_activity_at: '' },
  ];
  it('takes the newest clinical write and the room copy of another sala', () => {
    const [a, b, c] = foldCensusActivity(users, census);
    assert.equal(a.last_activity_at, '2026-12-16T15:00:00.000Z');
    assert.equal(a.last_edit_at, '2026-12-16T15:00:00.000Z');
    assert.equal(b.last_activity_at, '2026-12-16T14:00:00.000Z');
    assert.equal(b.last_edit_at, '');
    assert.equal(c.last_activity_at, '');
  });
  it('keeps local rows when the census is empty', () => {
    assert.equal(foldCensusActivity(users, [])[0].last_activity_at, '2026-12-10T00:00:00.000Z');
  });
});

describe('isEditingNow', () => {
  const now = Date.parse('2026-12-16T12:00:00.000Z');
  it('is true within 15 min only', () => {
    assert.equal(isEditingNow('2026-12-16T11:50:00.000Z', now), true);
    assert.equal(isEditingNow('2026-12-16T11:30:00.000Z', now), false);
    assert.equal(isEditingNow('', now), false);
  });
  it('ignores a stamp from a clock set ahead', () => {
    assert.equal(isEditingNow('2026-12-16T12:03:00.000Z', now), true); // small skew
    assert.equal(isEditingNow('2026-12-16T18:00:00.000Z', now), false);
  });
});
