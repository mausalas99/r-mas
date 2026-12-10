#!/usr/bin/env node
/**
 * The release gate on this machine: the cheap checks, then every UI tour in parallel. One command.
 *
 *   npm run e2e:gate                  # checks + all tours, 4 at a time
 *   npm run e2e:gate -- --jobs=3      # tours at a time
 *   npm run e2e:gate -- --no-checks   # tours only
 *   npm run e2e:gate -- --retry-red   # rerun each red tour alone once; a rerun that passes is marked "rerun"
 *                                     # in summary.tsv and still makes the exit code 1 (it failed under load)
 *
 * Takes the heavy-run lock (.tmp/heavy-run.lock) and waits if another session holds it. Stops at once if the
 * lid is closed or the display is off (tours crawl then), or if any tracked file changes under it.
 * Writes .tmp/release-gate-<time>/: summary.tsv (name, exit, count, seconds, kind), one log per step and tour,
 * load.tsv (load average and free memory every 30 s). Exit code 0 only if every step and every tour is green.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const jobs = Math.max(1, Number(args.find((a) => a.startsWith('--jobs='))?.slice(7)) || 4);
const OUT = path.join(REPO, '.tmp', `release-gate-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const LOCK = path.join(REPO, '.tmp/heavy-run.lock');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => { const l = `${new Date().toTimeString().slice(0, 8)} ${m}`; console.log(l); fs.appendFileSync(path.join(OUT, 'progress.log'), l + '\n'); };
const rows = [];
const row = (name, code, count, seconds, kind = 'first') => { rows.push([name, code, count, seconds, kind]); fs.writeFileSync(path.join(OUT, 'summary.tsv'), rows.map((r) => r.join('\t')).join('\n') + '\n'); };

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(path.dirname(LOCK), { recursive: true });

// ── lock: another session's release recheck goes first ──────────────────────
const me = `release-gate ${process.pid}`;
while (true) {
  try { fs.mkdirSync(LOCK); break; } catch { say('heavy-run lock is held, waiting'); await sleep(20000); }
}
fs.writeFileSync(path.join(LOCK, 'owner'), `${me} ${new Date().toString()}\n`);
const drop = () => { try { if (fs.readFileSync(path.join(LOCK, 'owner'), 'utf8').startsWith(me)) fs.rmSync(LOCK, { recursive: true, force: true }); } catch { /* already gone */ } };
process.on('exit', drop);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));

// ── guards ───────────────────────────────────────────────────────────────────
const sh = (cmd, a) => { try { return execFileSync(cmd, a, { cwd: REPO, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }); } catch { return ''; } };
const treeHash = () => crypto.createHash('md5').update(sh('git', ['status', '--short'])).update(sh('git', ['diff', 'HEAD'])).digest('hex');
const treeAtStart = treeHash();
const awake = () => {
  if (process.platform !== 'darwin') return true;
  if (/"AppleClamshellState" = Yes/.test(sh('ioreg', ['-r', '-k', 'AppleClamshellState', '-d', '4']))) return 'lid closed';
  const last = sh('pmset', ['-g', 'log']).split('\n').filter((l) => /Display is turned (on|off)/.test(l)).pop() || '';
  return /turned off/.test(last) ? 'display off' : true;
};
const stop = (why) => { say(`STOPPED: ${why}`); process.exit(5); };
const guard = (where) => {
  const a = awake();
  if (a !== true) stop(`${a} (${where})`);
  if (treeHash() !== treeAtStart) stop(`tracked files changed under the run (${where})`);
};
const waitLoad = async () => { while (os.loadavg()[0] >= 20) { say(`load ${os.loadavg()[0].toFixed(1)} >= 20, waiting`); await sleep(30000); } };

// ── load sampler ─────────────────────────────────────────────────────────────
fs.writeFileSync(path.join(OUT, 'load.tsv'), 'time\tload1\tmem_free_pct\n');
const memFree = () => (sh('memory_pressure', ['-Q']).match(/free percentage: (\d+)%/) || [])[1] || '-';
const sampler = setInterval(() => fs.appendFileSync(path.join(OUT, 'load.tsv'), `${new Date().toTimeString().slice(0, 8)}\t${os.loadavg()[0].toFixed(2)}\t${memFree()}\n`), 30000);
sampler.unref();

// ── steps ────────────────────────────────────────────────────────────────────
const npm = (script, extra = []) => ['npm', ['run', '-s', script, ...extra]];
async function step(name, cmd, cmdArgs) {
  guard(`before ${name}`);
  const t0 = Date.now();
  const log = path.join(OUT, `${name}.log`);
  const r = spawnSync(cmd, cmdArgs, { cwd: REPO, stdio: ['ignore', fs.openSync(log, 'w'), fs.openSync(log, 'a')] });
  row(name, r.status ?? 1, '-', Math.round((Date.now() - t0) / 1000));
  say(`${name} exit=${r.status}`);
  return r.status === 0;
}

let red = false;
if (!flag('no-checks')) {
  const checks = [
    ['build-ui', ...npm('build:ui')], ['lint', ...npm('lint')], ['metrics', ...npm('metrics:check')], ['templates', ...npm('check:templates')],
    ['shard-plan', 'node', ['scripts/e2e/shard-plan.mjs', 'check']], ['npm-test', 'npm', ['test']],
  ];
  for (const [n, c, a] of checks) { await waitLoad(); if (!(await step(n, c, a))) { red = true; break; } }
  if (!red) {
    await waitLoad();
    const w = path.join(REPO, 'packages/core/cloud/sync-worker');
    red = !(await step('worker-tests', 'sh', ['-c', `cd "${w}" && node --test "src/**/*.test.*js"`]));
  }
}
if (red) { say('a check is red: tours not started'); process.exit(1); }

// ── tours ────────────────────────────────────────────────────────────────────
await waitLoad();
const runAll = ['scripts/e2e/run-all.mjs', `--jobs=${jobs}`, `--log-dir=${path.join(OUT, 'tours')}`];
say(`tours: ${jobs} at a time`);
// run-all prints one line per tour as it ends; a tree or lid guard runs next to it.
const guardTimer = setInterval(() => { const a = awake(); if (a !== true) { say(`STOPPED: ${a}`); process.exit(5); } if (treeHash() !== treeAtStart) { say('STOPPED: tracked files changed under the run'); process.exit(5); } }, 60000);
const t0 = Date.now();
const child = spawn(process.execPath, runAll, { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
const toursLog = fs.createWriteStream(path.join(OUT, 'run-all.log'));
for (const s of [child.stdout, child.stderr]) s.on('data', (b) => { toursLog.write(b); process.stdout.write(b); });
const code = await new Promise((res) => child.on('close', res));
clearInterval(guardTimer);
const secs = Math.round((Date.now() - t0) / 1000);
const results = JSON.parse(fs.readFileSync(path.join(REPO, 'e2e-artifacts/summary.json'), 'utf8'));
for (const t of results) row(t.name, t.ok ? 0 : 1, `${t.passed}/${t.total}`, t.seconds);
say(`tours done in ${Math.round(secs / 60)} min, ${results.filter((t) => !t.ok).length} red`);

// ── red tours: rerun alone once, to tell "fails under load" from "broken" ───
let stillRed = results.filter((t) => !t.ok).map((t) => t.name);
if (flag('retry-red') && stillRed.length) {
  const kept = fs.readFileSync(path.join(REPO, 'e2e-artifacts/summary.json'), 'utf8');
  for (const n of [...stillRed]) {
    await waitLoad();
    const t1 = Date.now();
    const r = spawnSync(process.execPath, ['scripts/e2e/run-all.mjs', '--jobs=1', '--no-build', n], { cwd: REPO, encoding: 'utf8' });
    fs.writeFileSync(path.join(OUT, `${n}.rerun.log`), `${r.stdout}${r.stderr}`);
    row(n, r.status ?? 1, (r.stdout.match(/\d+\/\d+ checks? passed|\d+\/\d+ +\d+s/) || ['-'])[0], Math.round((Date.now() - t1) / 1000), 'rerun');
    say(`rerun ${n} alone: exit=${r.status}`);
  }
  fs.writeFileSync(path.join(REPO, 'e2e-artifacts/summary.json'), kept);
}
if (treeHash() !== treeAtStart) stop('tracked files changed under the run (end)');
const bad = rows.filter((r) => r[4] === 'first' && r[1] !== 0).length;
say(bad || code ? `RED: ${bad} red. See ${path.relative(REPO, OUT)}/summary.tsv` : `ALL GREEN. ${path.relative(REPO, OUT)}/summary.tsv`);
process.exit(bad || code ? 1 : 0);
