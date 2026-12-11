#!/usr/bin/env node
/**
 * Shard plan for the GitHub matrix (shard-plan.json: one list of scenario names per shard, balanced by the
 * measured seconds). Three checks:
 *   node scripts/e2e/shard-plan.mjs check          every scenario (but nube-staging*) is in exactly one shard
 *   node scripts/e2e/shard-plan.mjs verify DIR     DIR/**\/summary.tsv from all shards: every scenario once, all exit 0;
 *                                                  prints a table (also to $GITHUB_STEP_SUMMARY)
 *   node scripts/e2e/shard-plan.mjs phi DIR        scan the logs in DIR for hospital / patient data before an upload
 * A new scenario: add its name to the lightest shard in shard-plan.json.
 * The LAST list is the mac-only list: tours that cannot pass on a Linux runner (run by the «mac tours» job, or on
 * the owner's Mac with `npm run e2e -- --shard=N/N`, N = number of lists). `verify` reports them as «no result» when
 * the mac job produced nothing (no Mac runner free), not as red. A mac tour that ran and failed is red.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { findHits } from '../check-no-phi.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const plan = JSON.parse(fs.readFileSync(path.join(HERE, 'shard-plan.json'), 'utf8'));
const onDisk = fs.readdirSync(HERE).filter((f) => f.endsWith('.e2e.mjs')).map((f) => f.replace('.e2e.mjs', '')).filter((n) => !n.startsWith('nube-staging')).sort();
const planned = plan.flat();
const problems = [];
for (const n of onDisk) if (planned.filter((p) => p === n).length !== 1) problems.push(`${n}: in ${planned.filter((p) => p === n).length} shards, must be 1`);
for (const n of planned) if (!onDisk.includes(n)) problems.push(`${n}: in shard-plan.json but no such scenario`);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}

const [cmd, dir] = process.argv.slice(2);
if (cmd === 'check') {
  for (const p of problems) console.error(p);
  console.log(problems.length ? '' : `shard-plan.json ok: ${onDisk.length} scenarios in ${plan.length} shards`);
  process.exit(problems.length ? 1 : 0);
} else if (cmd === 'verify') {
  const rows = walk(dir).filter((f) => f.endsWith('summary.tsv')).flatMap((f) => fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split('\t')));
  const seen = new Map(rows.map((r) => [r[0], r]));
  const macOnly = plan[plan.length - 1];
  const noMac = [];
  for (const n of onDisk) if (!seen.has(n)) (macOnly.includes(n) ? noMac : problems).push(macOnly.includes(n) ? n : `${n}: no result (shard missing or cancelled)`);
  const table = ['| scenario | result | checks | seconds |', '|---|---|---|---|'];
  for (const [n, code, count, sec] of [...seen.values()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (code !== '0') problems.push(`${n}: red`);
    table.push(`| ${n} | ${code === '0' ? 'pass' : '**FAIL**'} | ${count} | ${sec} |`);
  }
  const head = problems.length ? `## E2E gate: RED (${problems.length})\n${problems.map((p) => `- ${p}`).join('\n')}` : `## E2E gate: all ${seen.size} scenarios that ran are green`;
  const warn = noMac.length ? `\n> **mac tours: no result** (${noMac.join(', ')}). No Mac runner was free. Run them on the Mac: \`npm run e2e -- --shard=${plan.length}/${plan.length}\`.\n` : '';
  const text = `${head}\n${warn}\n${table.join('\n')}\n`;
  if (noMac.length) console.log(`::warning::mac tours: no result (${noMac.join(', ')})`);
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  process.exit(problems.length ? 1 : 0);
} else if (cmd === 'phi') {
  // Synthetic registros (70xxxxx-x) are the demo patients: strip them so the expediente rule does not fire on them.
  const diff = (fs.existsSync(dir) ? walk(dir) : []).map((f) => `+++ b/${f}\n@@ -0,0 +1 @@\n${fs.readFileSync(f, 'utf8').split('\n').map((l) => `+${l.replace(/\b70\d{5}-\d\b/g, 'REG')}`).join('\n')}`).join('\n');
  const hits = findHits(diff);
  for (const h of hits) console.error(h);
  process.exit(hits.length ? 1 : 0);
} else {
  console.error('usage: shard-plan.mjs check | verify DIR | phi DIR');
  process.exit(2);
}
