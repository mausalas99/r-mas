import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3-multiple-ciphers';
import { applyMigrations, readSchemaVersion } from './schema.mjs';
import { getWardDoc, listWardDocs, putWardDoc, removeWardDoc } from './ward-docs.mjs';

function open() {
  const db = new Database(':memory:');
  applyMigrations(db);
  return db;
}

describe('ward_docs', () => {
  it('a record goes in, changes, lists by kind and goes away', () => {
    const db = open();
    assert.equal(readSchemaVersion(db), 34);
    putWardDoc(db, { kind: 'pedido', id: 'p1', body: { labs: ['BH'] } });
    putWardDoc(db, { kind: 'pedido', id: 'p1', body: { labs: ['BH', 'QS'], otro: 'Ñandú' } });
    putWardDoc(db, { kind: 'aviso', id: 'p1', body: { k: 'K' } });
    assert.deepEqual(listWardDocs(db, 'pedido').map((d) => [d.id, d.body]), [['p1', { labs: ['BH', 'QS'], otro: 'Ñandú' }]]);
    assert.deepEqual(getWardDoc(db, 'aviso', 'p1'), { k: 'K' });
    removeWardDoc(db, 'pedido', 'p1');
    assert.deepEqual(listWardDocs(db, 'pedido'), []);
    assert.equal(getWardDoc(db, 'pedido', 'p1'), null);
  });

  it('refuses a record with no kind, id or body', () => {
    const db = open();
    assert.throws(() => putWardDoc(db, { kind: '', id: 'a', body: {} }), /bad kind/);
    assert.throws(() => putWardDoc(db, { kind: 'x', id: ' ', body: {} }), /bad id/);
    assert.throws(() => putWardDoc(db, { kind: 'x', id: 'a', body: null }), /bad body/);
  });
});
