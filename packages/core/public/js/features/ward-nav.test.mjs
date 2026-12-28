import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { wardNavState } from './ward-nav.mjs';

const base = { tab: 'nota', normal: true, cards: false, home: false, icMode: false, icBoard: false };
const st = (over) => wardNavState({ ...base, ...over });

describe('wardNavState', () => {
  it('a patient open beside the list: the bar is the patient', () => {
    assert.equal(st({}).on, false);
    assert.equal(st({ tab: 'lab' }).on, false);
  });

  it('list view: a ward screen goes back to the patient, with no Camas tab', () => {
    assert.deepEqual(st({ tab: 'agenda' }), { ward: 'agenda', on: true, active: 'agenda', back: true, camas: false });
  });

  it('cards view: the board is Camas, a ward screen over it goes back by Camas', () => {
    assert.deepEqual(st({ cards: true, home: true }), { ward: '', on: true, active: 'camas', back: false, camas: true });
    assert.deepEqual(st({ cards: true, home: true, tab: 'agenda' }), { ward: 'agenda', on: true, active: 'agenda', back: false, camas: true });
    assert.equal(st({ cards: true, tab: 'agenda' }).back, true, 'opened from a patient');
  });

  it('Interconsulta: the board shows the row, its labs keep the patient bar', () => {
    const ic = { icMode: true, icBoard: true };
    assert.equal(st(ic).active, 'camas');
    assert.equal(st({ ...ic, tab: 'lab' }).on, false);
    assert.equal(st({ ...ic, tab: 'agenda' }).back, false);
    assert.equal(st({ icMode: true }).on, false);
  });

  it('Guardia has no ward row', () => {
    assert.equal(st({ normal: false, tab: 'agenda' }).on, false);
  });
});
