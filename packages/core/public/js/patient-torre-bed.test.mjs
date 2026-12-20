import test from 'node:test';
import assert from 'node:assert/strict';
import { clinicalSessionContext } from './clinical-session-context.mjs';
import { splitTorreCama, withTorreCamaPart, bedParts } from './patient-torre-bed.mjs';

test('cama «2-1» is room 2, bed 1; a plain «11» is a room with no bed', () => {
  assert.deepEqual(splitTorreCama('2-1'), { room: '2', bed: '1' });
  assert.deepEqual(splitTorreCama('11'), { room: '11', bed: '' });
  assert.deepEqual(splitTorreCama(undefined), { room: '', bed: '' });
});

test('changing one part keeps the other', () => {
  assert.equal(withTorreCamaPart('2-1', 'room', '3'), '3-1');
  assert.equal(withTorreCamaPart('2-1', 'bed', ''), '2');
  assert.equal(withTorreCamaPart('11', 'bed', '2'), '11-2');
  assert.equal(withTorreCamaPart(withTorreCamaPart('', 'bed', '1'), 'room', '4'), '4-1');
});

test('bed text: Piso, Cto. and Cama only for a Torre user and a floor number', () => {
  const p = { cuarto: '4', cama: '2-1' };
  assert.deepEqual(bedParts(p), ['Cto. 4', 'Cama 2-1']);
  clinicalSessionContext.user = { sala: 'Torre HU' };
  assert.deepEqual(bedParts(p), ['Piso 4', 'Cto. 2', 'Cama 1']);
  assert.deepEqual(bedParts({ cuarto: '4', cama: '11' }), ['Piso 4', 'Cto. 11']);
  assert.deepEqual(bedParts(p, { labels: false }), ['4', '2', '1']);
  assert.deepEqual(bedParts({ cuarto: '207', cama: '4' }), ['Cto. 207', 'Cama 4']);
  assert.deepEqual(bedParts({}), []);
  clinicalSessionContext.user = null;
});
