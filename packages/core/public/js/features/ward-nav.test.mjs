import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { wardNavState } from './ward-nav.mjs';

const base = { tab: 'nota', normal: true, cards: false, home: false, icMode: false, icBoard: false };
const st = (over) => wardNavState({ ...base, ...over });

describe('wardNavState', () => {
  const look = (over) => { const x = st(over); return [x.look, x.tabs.join(' '), x.active, x.back]; };
  const LAB = 'pedidos infecciones';

  it('a patient open beside the list: the bar is the patient', () => {
    assert.deepEqual(look({}), ['', '', '', false]);
    assert.deepEqual(look({ tab: 'med' }), ['', '', '', false]);
  });

  it('Laboratorio has the ward tabs after its own', () => {
    assert.deepEqual(look({ tab: 'lab' }), ['lab', LAB, '', false]);
    assert.deepEqual(look({ tab: 'lab', page: 'pedidos' }), ['lab', LAB, 'pedidos', false]);
  });

  it('Agenda and Servicio show only the way back and their name', () => {
    assert.deepEqual(look({ tab: 'agenda' }), ['solo', 'agenda', 'agenda', true]);
    assert.deepEqual(look({ tab: 'lab', page: 'servicio' }), ['solo', 'servicio', 'servicio', true]);
  });

  it('cards: the board has Camas and the ward tabs, whatever area is behind', () => {
    const home = { cards: true, home: true };
    assert.deepEqual(look(home), ['board', 'camas ' + LAB, 'camas', false]);
    assert.deepEqual(look({ ...home, tab: 'lab', page: 'infecciones' }), ['board', 'camas ' + LAB, 'infecciones', false]);
    assert.deepEqual(look({ ...home, tab: 'agenda' }), ['solo', 'camas agenda', 'agenda', false]);
    assert.equal(st({ cards: true, tab: 'agenda' }).back, true, 'opened from a patient');
  });

  it('Interconsulta: the board shows the row, its labs keep the patient bar', () => {
    const ic = { icMode: true, icBoard: true };
    assert.deepEqual(look(ic), ['board', 'camas ' + LAB, 'camas', false]);
    assert.deepEqual(look({ ...ic, tab: 'lab' }), ['lab', LAB, '', false]);
    assert.deepEqual(look({ ...ic, tab: 'agenda' }), ['solo', 'camas agenda', 'agenda', false]);
    assert.equal(st({ icMode: true }).look, '');
  });

  it('Guardia has no ward row', () => {
    assert.equal(st({ normal: false, tab: 'agenda' }).look, '');
    assert.equal(st({ normal: false, tab: 'lab' }).look, '');
  });
});
