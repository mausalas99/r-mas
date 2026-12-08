import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLabSetWithinMobileHistoryWindow, parseLabSetFechaToMs } from './lab-mobile-history-window.mjs';

const now = new Date(2026, 9, 6, 12);

test('old lab set leaves the mobile window, old culture set stays', () => {
  const labs = { id: 'a', fecha: '20/09/2026', resLabs: ['QS\tCr 1.3*'] };
  const cultivo = { id: 'b', fecha: '20/09/2026', resLabs: ['UROCULTIVO POR SONDA 18/09: ESCHERICHIA COLI\nATB R: CIPRO | S: MEM'] };
  const sitio = { id: 'c', fecha: '20/09/2026', resLabs: ['PUNTA DE CATETER 18/09: SIN CRECIMIENTO'] };
  assert.equal(isLabSetWithinMobileHistoryWindow(labs, now), false);
  assert.equal(isLabSetWithinMobileHistoryWindow(cultivo, now), true);
  assert.equal(isLabSetWithinMobileHistoryWindow(sitio, now), true);
});

test('lab set date: no year is never in the future, impossible day is rejected', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2027, 0, 2, 12).getTime() });
  assert.equal(parseLabSetFechaToMs('30/12'), new Date(2026, 11, 30).getTime());
  assert.equal(parseLabSetFechaToMs('31/02/2026'), null);
  assert.equal(parseLabSetFechaToMs('2026-02-31'), null);
  assert.equal(parseLabSetFechaToMs('2026-12-30'), new Date(2026, 11, 30).getTime());
});
