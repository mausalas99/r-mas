import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBestCloudMobileRoom } from './resolve-active-room.mjs';

// Day 1: the new month's room is empty, last month's is full. The iPad must not go back.
test('picks the newest month even when it is empty', () => {
  const rooms = [
    { id: 'nov', turnKey: '2026-11', revision: 900, storageBytes: 5e6 },
    { id: 'dec', turnKey: '2026-12', revision: 0, storageBytes: 100 },
  ];
  assert.equal(pickBestCloudMobileRoom(rooms).id, 'dec');
});

test('among rooms of the newest month, the busiest wins', () => {
  const rooms = [
    { id: 'a', turnKey: '2026-12', revision: 3 },
    { id: 'b', turnKey: '2026-12', revision: 9 },
    { id: 'old', turnKey: '2026-11', revision: 99 },
  ];
  assert.equal(pickBestCloudMobileRoom(rooms).id, 'b');
});

test('rooms without turnKey (manual or old Worker) still sort by activity', () => {
  assert.equal(pickBestCloudMobileRoom([{ id: 'x', revision: 1 }, { id: 'y', revision: 5 }]).id, 'y');
  assert.equal(pickBestCloudMobileRoom([]), null);
});
