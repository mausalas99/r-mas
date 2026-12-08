import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterNewEventualidades } from './merge-eventualidades.mjs';

describe('filterNewEventualidades', () => {
  const opening = 'Paciente sintetico con dolor toracico. '.repeat(5);

  it('keeps two same-day events that share the first 160 characters', () => {
    assert.ok(opening.length > 160);
    const first = { at: '2026-01-02T08:00:00Z', text: opening + 'Se inicia nitroglicerina.' };
    const second = { at: '2026-01-02T20:00:00Z', text: opening + 'Se suspende nitroglicerina.' };
    const { toAdd, skipped } = filterNewEventualidades([first], [second]);
    assert.equal(skipped, 0);
    assert.deepEqual(toAdd, [second]);
  });

  it('still skips the same event again, ignoring case and outer spaces', () => {
    const entry = { at: '2026-01-02T08:00:00Z', text: opening + 'fin' };
    const again = { at: '2026-01-02T09:00:00Z', text: '  ' + (opening + 'FIN').toLowerCase() + ' ' };
    const { toAdd, skipped } = filterNewEventualidades([entry], [again]);
    assert.equal(skipped, 1);
    assert.deepEqual(toAdd, []);
  });
});
