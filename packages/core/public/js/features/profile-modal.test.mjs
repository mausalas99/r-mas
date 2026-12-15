import test from 'node:test';
import assert from 'node:assert/strict';
import { doctorOptionList } from './profile-modal.mjs';

const people = [{ name: 'Dr. Ana', rank: 'R4' }];

test('nothing saved: pick starts empty, not on a team member', () => {
  assert.deepEqual(doctorOptionList(people, '')[0], { value: '', label: 'Elige tu nombre' });
});

test('no team and nothing saved: says so', () => {
  assert.deepEqual(doctorOptionList([], '')[0], { value: '', label: 'Sin equipo en Nube' });
});

test('saved name stays selectable, no empty option', () => {
  const list = doctorOptionList(people, 'Dra. Vieja');
  assert.deepEqual(list[0], { value: 'Dra. Vieja', label: 'Dra. Vieja' });
  assert.ok(!list.some((o) => o.value === ''));
});

