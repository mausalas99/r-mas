/** A synced row that is "me" never changes my name or my ward; a missing value never empties a stored one. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations } from './schema.mjs';
import { exportClinicalOpsSnapshot, mergeClinicalOpsSnapshot } from './clinical-ops-sync.mjs';

function open(rows) {
  const db = new Database(':memory:');
  applyMigrations(db);
  const add = db.prepare(
    `INSERT INTO users (user_id, username, password_hash, rank, public_key, encrypted_private_key, clinical_name, sala, is_program_admin)
     VALUES (?, ?, '', ?, '', '', ?, ?, ?)`
  );
  for (const r of rows) add.run(r.id, r.handle, r.rank || 'R1', r.name ?? null, r.sala ?? null, r.admin ? 1 : 0);
  return db;
}
const row = (db, id) =>
  db.prepare('SELECT username, clinical_name, rank, sala, is_program_admin FROM users WHERE user_id = ?').get(id);
const ME = { id: 'u-me', handle: 'demo_uno', name: 'Uno Demo', sala: 'Sala 1', rank: 'R3', admin: 1 };
const incoming = (...users) => ({ clinical_users: users });

describe('my own row on this computer', () => {
  for (const [how, user_id] of [['same id', 'u-me'], ['same @usuario, other id', 'u-other']]) {
    it(`${how}: a wrong name and ward from another computer do not reach it`, () => {
      const db = open([ME]);
      const before = row(db, 'u-me');
      for (const username of ['demo_uno', '@Demo_Uno ']) {
        mergeClinicalOpsSnapshot(
          db,
          incoming({ user_id, username, clinical_name: 'Dos Demo', sala: 'Sala 2', rank: 'R3' }),
          null,
          'u-me'
        );
        assert.deepEqual(row(db, 'u-me'), before);
      }
    });

    it(`${how}: an empty name and ward do not empty it`, () => {
      const db = open([ME]);
      const before = row(db, 'u-me');
      mergeClinicalOpsSnapshot(db, incoming({ user_id, username: 'demo_uno', clinical_name: null, sala: null, rank: 'R3' }), null, 'u-me');
      assert.deepEqual(row(db, 'u-me'), before);
    });

    it(`${how}: my own change stays after a stale copy comes back`, () => {
      const db = open([{ ...ME, name: 'Mal Puesto', sala: null }]);
      db.prepare('UPDATE users SET clinical_name = ?, sala = ? WHERE user_id = ?').run('Uno Demo', 'Sala 1', 'u-me');
      for (let i = 0; i < 3; i += 1) {
        mergeClinicalOpsSnapshot(db, incoming({ user_id, username: 'demo_uno', clinical_name: 'Mal Puesto', sala: 'Sala 2', rank: 'R3' }), null, 'u-me');
      }
      assert.deepEqual(row(db, 'u-me'), { username: 'demo_uno', clinical_name: 'Uno Demo', rank: 'R3', sala: 'Sala 1', is_program_admin: 1 });
    });
  }

  it('my rank still syncs (an admin sets it from another computer)', () => {
    const db = open([{ ...ME, rank: 'R1' }]);
    mergeClinicalOpsSnapshot(db, incoming({ user_id: 'u-other', username: 'demo_uno', clinical_name: 'X', rank: 'R2' }), null, 'u-me');
    assert.equal(row(db, 'u-me').rank, 'R2');
  });
});

describe('every other user', () => {
  for (const [how, user_id] of [['same id', 'u-2'], ['same @usuario, other id', 'u-other']]) {
    it(`${how}: a missing name or ward keeps the stored one; a real one still syncs`, () => {
      const db = open([ME, { id: 'u-2', handle: 'demo_dos', name: 'Dos Demo', sala: 'Sala 1' }]);
      for (const missing of [null, undefined, '']) {
        mergeClinicalOpsSnapshot(db, incoming({ user_id, username: 'demo_dos', clinical_name: missing, sala: missing, rank: 'R1' }), null, 'u-me');
        assert.equal(row(db, 'u-2').clinical_name, 'Dos Demo');
        assert.equal(row(db, 'u-2').sala, 'Sala 1');
      }
      mergeClinicalOpsSnapshot(db, incoming({ user_id, username: 'demo_dos', clinical_name: 'Dos Nuevo', sala: 'Sala 2', rank: 'R1' }), null, 'u-me');
      assert.equal(row(db, 'u-2').clinical_name, 'Dos Nuevo');
      assert.equal(row(db, 'u-2').sala, 'Sala 2');
    });
  }
});

it('an already damaged computer: it does not heal alone; one correction holds and then repairs the other copies', () => {
  const mine = open([{ ...ME, name: 'Dos Demo', sala: null }]); // damaged
  const theirs = open([
    { ...ME, id: 'u-me-there', name: 'Dos Demo', sala: null, admin: 0 }, // damaged copy of me
    { id: 'u-2', handle: 'demo_dos', name: 'Dos Demo', sala: 'Sala 1' },
  ]);
  const sync = () => {
    mergeClinicalOpsSnapshot(mine, exportClinicalOpsSnapshot(theirs), null, 'u-me');
    mergeClinicalOpsSnapshot(theirs, exportClinicalOpsSnapshot(mine), null, 'u-2');
  };
  sync();
  assert.equal(row(mine, 'u-me').clinical_name, 'Dos Demo');
  mine.prepare('UPDATE users SET clinical_name = ?, sala = ? WHERE user_id = ?').run('Uno Demo', 'Sala 1', 'u-me');
  sync();
  sync();
  assert.deepEqual([row(mine, 'u-me').clinical_name, row(mine, 'u-me').sala], ['Uno Demo', 'Sala 1']);
  assert.deepEqual([row(theirs, 'u-me-there').clinical_name, row(theirs, 'u-me-there').sala], ['Uno Demo', 'Sala 1']);
  assert.equal(row(theirs, 'u-2').clinical_name, 'Dos Demo');
});

for (const stub of ['peer_before', 'peer_zafter']) {
  it(`a copy repaired by its owner is not overwritten by this computer's own old row (${stub})`, () => {
    // This computer also holds a stub with the owner's real id, from a team membership.
    const stubRow = { id: 'u-me', handle: stub, name: 'Uno Demo' };
    const wrongCopy = { id: 'u-me-there', handle: 'demo_uno', name: 'Dos Demo', sala: 'Sala 1' };
    const db = open(stub === 'peer_before' ? [stubRow, wrongCopy] : [wrongCopy, stubRow]);
    mergeClinicalOpsSnapshot(db, incoming({ user_id: 'u-me', username: 'demo_uno', clinical_name: 'Uno Demo', sala: 'Sala 1', rank: 'R3' }), null, 'u-2');
    assert.equal(row(db, 'u-me-there').clinical_name, 'Uno Demo');
  });
}

describe('my own @usuario on this computer', () => {
  const me = (db) => row(db, 'u-me').username;
  const pull = (db, ...rows) => mergeClinicalOpsSnapshot(db, incoming(...rows), null, 'u-me');

  it('a synced row with my id and another @usuario does not rename me; rank still syncs', () => {
    const db = open([ME]);
    pull(db, { user_id: 'u-me', username: 'demo_dos', clinical_name: 'Dos Demo', sala: 'Sala 2', rank: 'R4' });
    assert.deepEqual(row(db, 'u-me'), { username: 'demo_uno', clinical_name: 'Uno Demo', rank: 'R4', sala: 'Sala 1', is_program_admin: 1 });
  });

  it('that row does not touch the real person with that @usuario, nor move my teams to them', () => {
    const db = open([ME, { id: 'u-2', handle: 'demo_dos', name: 'Dos Demo', sala: 'Sala 1' }]);
    const before = row(db, 'u-2');
    db.prepare("INSERT INTO teams (team_id, name, service, sala, created_by, on_call_day_index) VALUES ('t-1', 'Demo', 'Sala', 'Sala 1', 'u-me', 0)").run();
    mergeClinicalOpsSnapshot(
      db,
      { clinical_users: [{ user_id: 'u-me', username: 'demo_dos', clinical_name: 'Uno Demo', sala: 'Sala 1', rank: 'R3' }], team_membership: [{ team_id: 't-1', user_id: 'u-me', sub_area_fraction: 'A1' }] },
      null,
      'u-me'
    );
    assert.deepEqual(row(db, 'u-2'), before);
    assert.deepEqual(db.prepare('SELECT user_id FROM team_membership').all(), [{ user_id: 'u-me' }]);
  });

  it('a temporary lc_ or peer_ handle of mine still takes the real @usuario', () => {
    for (const handle of ['lc_demo_pc', 'peer_demo']) {
      const db = open([{ ...ME, handle }]);
      pull(db, { user_id: 'u-me', username: 'demo_uno', clinical_name: 'Uno Demo', rank: 'R3' });
      assert.equal(me(db), 'demo_uno');
    }
  });

  it('two computers of one person with two @usuario: each keeps its own; a third one shows the last copy that arrived', () => {
    const one = open([ME]);
    const two = open([{ ...ME, handle: 'demo_uno_b' }]);
    const third = open([{ id: 'u-3', handle: 'demo_tres', name: 'Tres Demo', sala: 'Sala 1' }]);
    const seen = [];
    for (let i = 0; i < 3; i += 1) {
      mergeClinicalOpsSnapshot(one, exportClinicalOpsSnapshot(two), null, 'u-me');
      mergeClinicalOpsSnapshot(two, exportClinicalOpsSnapshot(one), null, 'u-me');
      for (const from of [one, two]) {
        mergeClinicalOpsSnapshot(third, exportClinicalOpsSnapshot(from), null, 'u-3');
        seen.push(me(third));
      }
      assert.deepEqual([me(one), me(two)], ['demo_uno', 'demo_uno_b']);
    }
    assert.deepEqual(new Set(seen), new Set(['demo_uno', 'demo_uno_b']));
    assert.equal(third.prepare('SELECT count(*) AS n FROM users').get().n, 2, 'still one person there');
  });
});
