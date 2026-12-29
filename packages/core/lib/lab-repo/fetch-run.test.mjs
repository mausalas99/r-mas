import test from 'node:test';
import assert from 'node:assert/strict';
import { runLabRepoFetch } from './fetch-run.mjs';

// Synthetic patients only.
const REG = '9000015-1';
const FOREIGN = '9000099-9';
const report = (exp) => `Expediente:\t${exp}\tSolicitud:\t1\nNombre:\tDEMO\n`;

function run(replies, rowRegistro = REG) {
  let calls = 0;
  const deps = {
    createTempRunDir: () => '',
    deleteTempRunDir: () => {},
    retryDelayMs: 0,
    searchByRegistro: async () => ({
      rows: [{ fechaSolicitud: '2026-01-10 08:00', registro: rowRegistro, folio: 'F1', tipo: 'BH' }],
    }),
    fetchReportTextForRow: async () => {
      const reply = replies[Math.min(calls++, replies.length - 1)];
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
  return runLabRepoFetch({ registro: REG, desde: new Date(2026, 0, 1), hasta: new Date(2026, 0, 31) }, deps)
    .then((out) => ({ ...out, calls }));
}

test('a report of another patient is asked again and the right one is kept', async () => {
  const out = await run([report(FOREIGN), report(REG)]);
  assert.equal(out.calls, 2);
  assert.deepEqual(out.studies.map((s) => s.text), [report(REG)]);
});

test('a right report is asked once, also with another suffix', async () => {
  assert.equal((await run([report(REG)])).calls, 1);
  assert.equal((await run([report('9000015-2')])).calls, 1);
  assert.equal((await run([report('9000015')])).calls, 1);
});

test('a report that stays foreign is still returned, so the mix guard shows it', async () => {
  const out = await run([report(FOREIGN)]);
  assert.equal(out.calls, 3);
  assert.deepEqual(out.studies.map((s) => s.text), [report(FOREIGN)]);
});

test('a failed retry keeps the foreign report for the mix guard', async () => {
  const out = await run([report(FOREIGN), new Error('lab-repo-http-500')]);
  assert.deepEqual(out.studies.map((s) => s.text), [report(FOREIGN)]);
  assert.deepEqual(out.errors, []);
});
