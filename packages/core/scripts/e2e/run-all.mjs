#!/usr/bin/env node
/**
 * Run the E2E scenarios, JOBS at a time, and print one summary line per scenario.
 * Each slot gets its own local Worker port block (E2E_PORT_OFFSET). Every scenario
 * gets its own in-memory clipboard (E2E_FAKE_CLIPBOARD=1, see fake-clipboard.mjs),
 * except the ones in REAL_CLIPBOARD: they use the OS clipboard and run one at a time.
 * Longest scenarios (from the last timings.json) start first.
 *
 *   npm run e2e                     # build, then every *.e2e.mjs
 *   npm run e2e -- patients vpo     # only these (names without .e2e.mjs)
 *   npm run e2e -- --no-build       # skip the renderer / Worker page builds
 *   npm run e2e -- --repeat=5 x     # each scenario 5 times, pass count per scenario
 *   npm run e2e -- --jobs=1         # one at a time (A11Y_UPDATE=1 forces this)
 *   npm run e2e -- --real-clipboard # every scenario on the OS clipboard, one at a time (CI shard: one tour per machine)
 *   npm run e2e -- --shard=2/9      # only the scenarios of shard 2 in shard-plan.json (names given too: the overlap)
 *   npm run e2e -- --log-dir=DIR    # write every scenario's full log to DIR (default: red ones only, e2e-artifacts/red-logs)
 * E2E_TOUR_TIMEOUT_S (default 5400): a scenario running longer is killed and counted red.
 *
 * Before running: builds the renderer (build:ui + bundle) and the Worker's
 * static pages (cloud/sync-pages/public, needed by `wrangler dev`), and checks
 * that the sync Worker's own wrangler is installed. On Linux with no DISPLAY
 * each scenario runs under xvfb-run.
 *
 * Writes e2e-artifacts/summary.json and summary.tsv (name, exit, count, seconds). Exit code 0 only if every scenario passed.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '../../../..');
const CORE = path.join(REPO, 'packages/core');
const WRANGLER = path.join(CORE, 'cloud/sync-worker/node_modules/.bin/wrangler');

const args = process.argv.slice(2);
const noBuild = args.includes('--no-build');
const wanted = args.filter((a) => !a.startsWith('--'));
// nube-staging* hit the shared staging Worker (STAGING_URL etc.): run them by hand.
const named = fs.readdirSync(HERE).filter((f) => f.endsWith('.e2e.mjs')).map((f) => f.replace(/\.e2e\.mjs$/, '')).sort();
const all = named.filter((n) => !n.startsWith('nube-staging'));
const unknown = wanted.filter((w) => !named.includes(w));
if (unknown.length) {
  console.error(`Unknown scenario(s): ${unknown.join(', ')}\nAvailable: ${named.join(', ')}`);
  process.exit(2);
}
const shardArg = args.find((a) => a.startsWith('--shard='))?.slice(8);
let scenarios = wanted.length ? wanted : all;
if (shardArg) {
  const [i, n] = shardArg.split('/').map(Number);
  const plan = JSON.parse(fs.readFileSync(path.join(HERE, 'shard-plan.json'), 'utf8'));
  if (plan.length !== n || !plan[i - 1]) { console.error(`--shard=${shardArg} does not match shard-plan.json (${plan.length} shards)`); process.exit(2); }
  scenarios = scenarios.filter((s) => plan[i - 1].includes(s));
  if (!scenarios.length) { console.log(`Shard ${shardArg}: no scenario to run.`); process.exit(0); }
}

function run(cmd, cmdArgs, opts = {}) {
  return spawnSync(cmd, cmdArgs, { cwd: REPO, stdio: 'inherit', ...opts });
}

if (!noBuild) {
  for (const script of ['build-ui.mjs', 'bundle-renderer.mjs', 'build-cloud-mobile.mjs', 'build-cloud-interno.mjs']) {
    const res = run(process.execPath, [path.join(CORE, 'scripts', script)], { stdio: 'pipe', encoding: 'utf8' });
    if (res.status !== 0) {
      console.error(`${res.stdout || ''}${res.stderr || ''}\nBuild step ${script} failed.`);
      process.exit(1);
    }
  }
}
if (!fs.existsSync(WRANGLER)) {
  console.error('The Nube scenarios need the sync Worker\'s wrangler: run `npm ci` in packages/core/cloud/sync-worker.');
  process.exit(1);
}

const headless = process.platform === 'linux' && !process.env.DISPLAY;
// Baseline re-record is a read-modify-write of one file: keep it serial.
const jobs = process.env.A11Y_UPDATE ? 1 : Math.max(1, Number(args.find((a) => a.startsWith('--jobs='))?.slice(7)) || 5);
const TIMINGS = path.join(REPO, 'e2e-artifacts/timings.json');
let timings = {};
try { timings = JSON.parse(fs.readFileSync(TIMINGS, 'utf8')); } catch { /* first run */ }
// The one tour that keeps testing the real OS clipboard and the real paste key. It shares the system
// clipboard, so it runs alone in its lane. Every other scenario uses its own fake clipboard.
const REAL_CLIPBOARD = new Set(['paste-smart']);
const realClipboard = (name) => args.includes('--real-clipboard') || REAL_CLIPBOARD.has(name);
const locksOf = (name) => (realClipboard(name) ? ['clipboard'] : []);
const TOUR_TIMEOUT_MS = (Number(process.env.E2E_TOUR_TIMEOUT_S) || 5400) * 1000;
const LOG_DIR = args.find((a) => a.startsWith('--log-dir='))?.slice(10);
const RED_LOGS = path.join(REPO, 'e2e-artifacts/red-logs');
fs.rmSync(RED_LOGS, { recursive: true, force: true });
const startedSlots = new Set();
const repeat = Math.max(1, Number(args.find((a) => a.startsWith('--repeat='))?.slice(9)) || 1);
const pending = Array.from({ length: repeat }, () => scenarios).flat().sort((a, b) => (timings[b] || 0) - (timings[a] || 0)).map((name) => ({ name, locks: locksOf(name) }));
const held = new Set();
const freeSlots = Array.from({ length: jobs }, (_, i) => i);
const results = [];

async function runOne(name, slot) {
  const file = path.join(HERE, `${name}.e2e.mjs`);
  // Stagger the first scenario of each slot: five Electron launches at once can trip the 60 s launch timeout.
  if (!startedSlots.has(slot)) { startedSlots.add(slot); await new Promise((r) => setTimeout(r, slot * 10000)); }
  const started = Date.now();
  const [cmd, cmdArgs] = headless ? ['xvfb-run', ['-a', process.execPath, file]] : [process.execPath, [file]];
  const env = { ...process.env, E2E_PORT_OFFSET: String(slot * 10), E2E_FAKE_CLIPBOARD: realClipboard(name) ? '0' : '1' };
  const child = spawn(cmd, cmdArgs, { cwd: REPO, env, detached: true });
  let out = '';
  let timedOut = false;
  // Live copy, written as it arrives, so a running tour shows where it is. Never printed or uploaded: CI uploads only
  // summary.tsv and red-logs/ (e2e-tours.yml), and with no --log-dir this lands in e2e-artifacts/live/.
  const liveDir = path.join(LOG_DIR || path.join(REPO, 'e2e-artifacts'), 'live');
  fs.mkdirSync(liveDir, { recursive: true });
  const live = fs.createWriteStream(path.join(liveDir, `${name}.log`), { flags: 'a' });
  live.write(`== ${name} started ${new Date().toISOString()}\n`);
  child.stdout.on('data', (b) => { out += b; live.write(b); });
  child.stderr.on('data', (b) => { out += b; live.write(b); });
  // detached: the scenario and its Electron apps are one process group, killed together.
  const timer = setTimeout(() => { timedOut = true; try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }, TOUR_TIMEOUT_MS);
  return new Promise((resolve) => child.on('close', (code) => {
    clearTimeout(timer);
    live.end();
    if (timedOut) out += `\nFAIL  killed after ${TOUR_TIMEOUT_MS / 1000} s (E2E_TOUR_TIMEOUT_S)\n`;
    const tally = out.match(/(\d+)\/(\d+) checks passed/);
    const failed = out.split('\n').filter((l) => l.startsWith('FAIL')).map((l) => l.slice(6, 1500)); // a crash line holds the page state and the click's call log
    const ok = code === 0 && !timedOut;
    const r = { name, ok, passed: tally ? +tally[1] : 0, total: tally ? +tally[2] : 0, seconds: Math.round((Date.now() - started) / 1000), failed };
    results.push(r);
    const logDir = LOG_DIR || (ok ? '' : RED_LOGS);
    if (logDir) { fs.mkdirSync(logDir, { recursive: true }); fs.writeFileSync(path.join(logDir, `${name}.log`), out); }
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(18)} ${String(r.passed).padStart(3)}/${String(r.total).padEnd(3)} ${String(r.seconds).padStart(4)}s`);
    for (const f of failed) console.log(`        ${f}`);
    if (!tally && !ok) console.log(`        ${out.trim().split('\n').slice(-3).join(' | ').slice(0, 300)}`);
    resolve();
  }));
}

const wallStart = Date.now();
await new Promise((allDone) => {
  const fill = () => {
    if (!pending.length && freeSlots.length === jobs) return allDone();
    while (freeSlots.length) {
      const i = pending.findIndex((p) => p.locks.every((l) => !held.has(l)));
      if (i < 0) break;
      const [{ name, locks }] = pending.splice(i, 1);
      const slot = freeSlots.shift();
      locks.forEach((l) => held.add(l));
      runOne(name, slot).then(() => { locks.forEach((l) => held.delete(l)); freeSlots.push(slot); fill(); });
    }
  };
  fill();
});
results.sort((a, b) => a.name.localeCompare(b.name));
if (repeat > 1) for (const n of scenarios) console.log(`${n}: ${results.filter((x) => x.name === n && x.ok).length}/${repeat} runs passed`);

fs.mkdirSync(path.join(REPO, 'e2e-artifacts'), { recursive: true });
fs.writeFileSync(path.join(REPO, 'e2e-artifacts/summary.json'), JSON.stringify(results, null, 2) + '\n');
fs.writeFileSync(path.join(REPO, 'e2e-artifacts/summary.tsv'), results.map((x) => `${x.name}\t${x.ok ? 0 : 1}\t${x.passed}/${x.total}\t${x.seconds}`).join('\n') + '\n');
const bad = results.filter((x) => !x.ok);
for (const r of results) timings[r.name] = r.seconds;
fs.writeFileSync(TIMINGS, JSON.stringify(timings, null, 2) + '\n');
// Throwaway dirs a killed run left behind. Only rplus-e2e-* dirs untouched for 24 h: far past any live tour
// (E2E_TOUR_TIMEOUT_S kills one at 90 min), so a second run-all running now keeps its dirs.
for (const d of fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('rplus-e2e-'))) {
  try { const p = path.join(os.tmpdir(), d); const s = fs.lstatSync(p); if (s.isDirectory() && Date.now() - s.mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* gone or busy: skip */ }
}
console.log(`\n${results.length - bad.length}/${results.length} scenarios passed in ${Math.round((Date.now() - wallStart) / 60000)} min (${jobs} at a time).`);
process.exit(bad.length ? 1 : 0);
