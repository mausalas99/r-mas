# E2E speed research (2026-12-10)

Question: what would truly make the UI tours faster? Research only. No code, test or config was changed. Read only.

## 1. Short answer

- A clean full pass is **10,440 s (174 min)**. This matches the "2.5 to 3 hours" you see.
- The tours already have a parallel runner: `npm run e2e` (`packages/core/scripts/e2e/run-all.mjs`). It runs up to 5 tours at once, with a port block per slot. The release scripts in `.tmp/final-gate-*` do not use it. They run one tour at a time.
- The real wall is not the number of cores. It is **one shared system clipboard**. 11 tours use the clipboard. Together they take 4,887 s (81 min). The runner runs them one at a time.
- The biggest single tour is **`lab-paste-rules` (2,347 s)**, not `nube-sync` (1,642 s). This was not in your facts.
- Fixed waits are only 5% of all time. Cutting them does not help much.

## 2. Part 1: where the time goes

Source: `.tmp/final-gate*/summary.tsv`. For each tour I took the fastest passing run (exit 0, all checks passed). 58 tours. The sum is 10,440 s.

| Item | Number |
|---|---|
| Full pass, 58 tours | 10,440 s (174 min) |
| Top 5 tours | 5,647 s = 54% of total |
| Top 10 tours | 7,116 s = 68% of total |
| Tours that start a local Worker | 21 (24 files import `nube-worker.mjs`, 3 of them are `nube-staging*`) |
| Time of the Worker tours | 3,441 s |
| Time of the 11 clipboard tours | 4,887 s |

Top 10:

| Tour | Seconds | Checks | Note |
|---|---|---|---|
| lab-paste-rules | 2,347 | 266 | 1 app launch, 2,226 lines, clipboard |
| nube-sync | 1,642 | 204 | Worker, 3 to 5 devices |
| stress-layout | 618 | 676 | light shard |
| stress-layout-dark | 540 | 821 | dark shard (a 4-line wrapper of the same file) |
| stress-data | 500 | 56 | |
| stress-sync | 392 | 32 | |
| stress-exports | 356 | 59 | clipboard |
| speed | 265 | 7 | |
| lab-trends | 239 | | clipboard |
| pendientes | 217 | 86 | |

Warning on noise: the same tour changes a lot between runs. `vpo` took 165 s in two runs and 1,153 s in one (about 7 times slower). `lab-paste-rules` took 337 s (failed run), 775 s (failed), and 2,347 to 2,350 s (passed, 3 runs). I think the slow runs are laptop load from other sessions. I could not prove it.

Risk: the gate script kills a tour at 2,400 s (`.tmp/final-gate-4b/fns.sh:12`). `lab-paste-rules` passes at 2,347 to 2,350 s. That is 50 s from the kill.

### 2.1 Fixed waits, launches, real work

I could not split by timestamps. The tour logs have no timestamps. The harness writes per-step timings to `e2e-artifacts/<name>/<run>/report.json`, but I may not read that folder. So the "real work" part is a remainder, not a measurement.

| Tour | `waitForTimeout` calls | Fixed ms | Share of tour | App launches in file |
|---|---|---|---|---|
| nube-sync | 33 | 172,700 | 10% of 1,642 s | 16 `launch`/`launchDevice` calls, 5 Worker restarts (`stopWorker` then `startWorker`) |
| lab-paste-rules | 45 | 21,950 | 1% of 2,347 s | 1 |
| stress-layout (and dark) | 19 | 10,670 | 2% | 1 |
| stress-data | 11 | 5,700 | 1% | 2 |
| stress-sync | 14 | 24,750 | 6% | 0 in file (uses helpers) |
| stress-exports | 7 | 4,900 | 1% | 1 |
| All 61 tour files | 512 | 537,820 | 5% of 10,440 s | |

Big single waits in `nube-sync`: 30,000 ms at lines 689 and 805, 20,000 ms at lines 713 and 1409, 10,000 ms at line 1067, 8,000 ms at lines 491 and 681. The "backoff caps" part (lines 884 to 914) already uses a fake clock (`page.clock.fastForward`), so it does not wait real minutes.

The rest of each tour (90% or more) is real work: app launch, Worker start, sign-up, sync cycles, `until(...)` polls (155 in `nube-sync`), and many checks. `lab-paste-rules` has 266 checks in 2,347 s: 8.8 s per check, with only 22 s of fixed waits. I do not know what is slow in it. It needs a profile (see option 4).

### 2.2 Can two tours run at once today? What blocks it

Yes. `run-all.mjs` does it (default 5 at once, `--jobs=N`). Each slot gets `E2E_PORT_OFFSET = slot * 10` (`run-all.mjs:83`).

What is already isolated (no block):
- userData folder: `mkdtemp` per profile (`harness.mjs:47-48`). Downloads: `mkdtemp` (`harness.mjs:49`).
- Worker data folder: `mkdtemp` per process (`nube-worker.mjs:30`, `--persist-to` at line 46).
- Worker port: `8790 + offset*10 + random(60)` (`nube-worker.mjs:24`). A block of 100 per slot. A random pick has no retry on clash. Small risk.
- Electron single-instance lock (`packages/im/main.js:48`): the Electron docs say the lock is scoped to the userData folder, so separate folders do not clash.

What blocks parallel runs:

| # | Block | Where | Effect |
|---|---|---|---|
| 1 | Clipboard lock: tours that mention `clipboard` run one at a time | `run-all.mjs:68-73` | 11 tours, 4,887 s in one lane. Floor of a parallel run is 81 min |
| 2 | LAN ports 3791 to 3802 (12 ports) but slot step is 10 | `harness.mjs:93`, `run-all.mjs:83`, `launchDevice` calls such as `nube-sync.e2e.mjs:1250` (3800, 3801) | Slot 0 port 3801 equals slot 1 port 3791+10. A clash is possible if `nube-sync` runs beside a tour with a device on 3791 or 3792. Fix: step 20. I did not confirm that the app really binds this port (my search of the app code for `R_PLUS_LAN_HTTP_PORT` found nothing) |
| 3 | `A11Y_UPDATE=1` forces 1 job (baseline file is read-modify-write) | `run-all.mjs:64` | Only when you re-record the a11y baseline |
| 4 | Heavy-run lock folder `.tmp/heavy-run.lock` | Not in code. It is a rule between Claude sessions (`docs/core/20-claude-code-handoff.md`, 2026-12-08 15:50) and `fns.sh:1` (`take`) | The release script runs one tour per lock, so tours are serial by design. This is the rule that makes a full pass 174 min |
| 5 | `waitload` pauses a tour while load average is 20 or more | `fns.sh:7` | Adds idle time only on a very busy Mac |
| 6 | Laptop: 10 cores, 16 GB RAM, load 4.8 at the time I looked | `sysctl` | `nube-sync` opens 2 to 3 Electron apps plus wrangler. 5 slots of that is heavy. This is your lag |

### 2.3 Can `nube-sync` be split?

It is one file of 1,510 lines, one Worker, one chain of state (devices A, A2, B, C, D, E, F, G, H, J and patients P1 to P12). Most phases need the state of the phase before. Example: the team-unassign block (line 1033) says "The offline section deleted P4: put it back".

| Part | Lines | Needs from before |
|---|---|---|
| Sign-up, A to B sync, Datos, VPO, offline, restart, recovery, delete | about 170 to 800 | Itself |
| E, F, G blocks (late joiner, no key, clinicalOps) | 628 to 790 | P1 to P5, rooms from before |
| "gaps" block with device J, fake clock, backoff caps | 790 to 915 | Patients and room from before |
| "Offline for real" (H) and team unassign | 917 to 1120 | A2, B, P1, P4 |
| Admin panel | 1122 to 1240 | Rooms and patients from before |
| **Merge block (own Sala 2 room, own devices k and l)** | **1245 to 1510** | **Nothing.** The file says "own Sala 2 room, own devices k + l". It signs up its own users (lines 1250 to 1256) |

So there is one clean cut at line 1245: a tour of about 265 lines (18% of the file). By line share that is about 300 s (guess). The other 1,245 lines stay one chain, about 1,340 s. Cutting further needs a shared "world setup" helper that sign-ups and seeds P1 to P12 for each part. That costs about 30 to 60 s per part (guess) and rewrites the file. Gain: the longest lane falls from 1,642 s to about 1,340 s. Small. Do this only after the clipboard block is gone.

### 2.4 Is there a map from source files to tours?

Partly. `docs/wiki/04-feature-map.md` has, for each domain, a **Run** list and an **Also run** list of tours. It is hand-written and by domain, not by file path. Example, Laboratorio: Run = `labs-to-docx`, `lab-paste-rules`, `lab-patient-switch`, `lab-repo-update`, `paste-smart`. There is no script that turns a changed file into tours. Nothing in `scripts/ci` does it. Note: the map says "CI does not run e2e", but `ci.yml` runs `e2e-labs-to-docx`. The map is a little old.

Recheck cost today for a lab change, from the map (one at a time):
- "Run" set: 28 + 2,347 + 41 + 98 + 86 = 2,600 s (43 min). Without `lab-paste-rules`: 253 s (4 min).
- "Also run" set: 1,616 s (27 min).

## 3. Part 2: outside research

Playwright and Electron
- Playwright Test runs files in parallel in separate worker processes; tests in one file run in order; `--workers` sets the count (the CLI page says default is 50% of CPU cores). https://playwright.dev/docs/test-parallel and https://playwright.dev/docs/test-cli
- `--shard=x/y` splits by file (or by test with `fullyParallel`), and a GitHub Actions matrix example is given. https://playwright.dev/docs/test-sharding
- R+ tours are plain Node scripts, not `@playwright/test` files. So these flags do not apply unless you migrate. `run-all.mjs` already plays that role.
- Playwright's Electron support is marked "experimental"; the docs say nothing about parallel apps or user data folders. https://playwright.dev/docs/api/class-electron
- Electron: the single-instance lock is scoped to the userData folder, so parallel apps with separate folders are fine. https://www.electronjs.org/docs/latest/api/app

Test selection by changed files
- Jest: `--onlyChanged` needs a static dependency graph (no dynamic requires); `--findRelatedTests <files>` runs tests that cover those files. https://jestjs.io/docs/cli
- Vitest: `vitest related <files>` and `--changed` work with static imports, not dynamic ones. https://vitest.dev/guide/cli.html
- Playwright `--only-changed` selects test files changed in git; the docs do not say it follows dependencies. https://playwright.dev/docs/test-cli
- All of these use the import graph. A UI tour reaches the app through a browser window and dynamic imports, so the graph cannot link source file to tour. For a 58-tour suite the small, honest answer is a hand-kept map (path prefix to domain to tours). R+ already has the domain lists in the feature map. Not found: a small JS tool that maps source to Electron UI tours.
- Test-pyramid advice: keep end-to-end tests to a minimum and push checks down to faster tests. https://martinfowler.com/articles/practical-test-pyramid.html

"E2E swarm"
- "Swarm testing" (Groce et al., ISSTA 2012) means random test configurations that each leave out some features. It finds more bugs. The paper says speed from parallel is not the goal. https://www.cefns.nau.edu/~adg326/issta12.pdf
- "Agent swarm" testing means several AI agents that explore an app, or split roles (one writes tests, one runs, one reviews). A Jan 2026 preprint reports gains in test validity, self-reported. A practitioner report says a scoped run can still take about 25 min. https://arxiv.org/abs/2601.02454 , https://dzone.com/articles/agent-of-agents-enhancing-software-testing
- Fit for R+: a swarm adds coverage (new bugs), not speed, for a fixed regression suite. On one laptop the limit is Electron apps and the clipboard, not "more brains". It does not shorten a release gate.

Running the shards off the laptop (GitHub Actions)
- Public repo: standard hosted runners are free. Private repo: included credit is $12 (Free), $18 (Pro or Team) a month; macOS 3 or 4 core is $0.062 per minute; Linux 2-core is $0.006. https://docs.github.com/en/billing/managing-billing-for-your-products/about-billing-for-github-actions
- Limits: 6 hours per job; 256 matrix jobs; at most **5 macOS jobs at once** on every plan except Enterprise (50). https://docs.github.com/en/actions/reference/limits
- Specs: `macos-latest` is arm64 M1, 3 vCPU, 7 GB. https://docs.github.com/en/actions/reference/runners/github-hosted-runners
- In this repo: `gh repo view` says `isPrivate: false` for the GitHub remote. Please confirm that on purpose, for a medical app. The existing job `e2e-labs-to-docx` (`.github/workflows/ci.yml:44`) says 7 to 10 min total, of which about 3 to 5 min is `npm ci`.
- A second local Mac works the same as a CI shard, but I have no data on your hardware.

Cutting fixed waits
- Playwright says to use web-first assertions and auto-waiting, not one-time checks. https://playwright.dev/docs/best-practices
- `page.clock` (`install`, `fastForward`, `runFor`) replaces real waits for timers. https://playwright.dev/docs/clock . `nube-sync` already uses it for the backoff block.
- The ceiling is low: all fixed waits in all tours are 538 s of 10,440 s (5%).

## 4. The e2e runner (https://github.com/e2e-inc/e2e)

Facts come from its README (https://github.com/e2e-inc/e2e) and a third-party review (https://testdino.com/blog/e2e-testerarmy). I did not install or run it.

| Your question | What I found |
|---|---|
| Can it drive Electron? | README: "Electron engine, experimental: an Electron app's windows through Chromium's accessibility tree." Main engines are Playwright browsers and mobile simulators. Its example list has no Electron app. R+ tours also use main-process calls (`app.evaluate`, clipboard), the Worker's D1 (`d1Query`), `stopWorker`, and `page.clock`. I could not confirm that the Electron engine offers these. A browser route (serve the renderer with a mocked preload, like `packages/core/scripts/ui-test-mock-nube-server.mjs`) would test the UI but not the real Electron app, SQLCipher, or IPC. |
| Speed | `agent.act` steps replay from `.e2e/cache` with no model call. `agent.assert`, `agent.waitFor`, `agent.extract` call a model on every run, even in replay. Budgets: act 25 model calls or 120 s; assert 2 calls or 30 s. Demo: second run had 0 model calls for acts and about 700 tokens for asserts. Seconds per step: not stated. Local workers default to half of the cores; CI default is 1. **Proven:** replay avoids model calls for acts. **Guess:** a replayed 204-check tour is not faster than today's script. Locator checks run at Playwright speed, so no gain. Each model-judged check adds model wait (the one number given: under 2 s with thinking off), so 204 of them add at least 7 min. Time is mostly app and Worker work, which a runner cannot shrink. |
| Cost, key, data | Bring your own key or subscription (OpenAI, OpenRouter, Vercel gateway, local model). Claude plans are not supported, so a Claude model needs an API key. Dollar cost per run: not stated. Demo first run: 10 model calls, 38.5k tokens. Sent to the model: a redacted text snapshot of roles, names, text and states; a masked screenshot only if vision is on; the assert judge sees the instruction and current screen. Telemetry sent to the vendor: CLI usage only, no test or app content (README). You said model calls on synthetic patient data are fine. I did not rank it down for that. |
| Determinism | README says a release-gate suite must give the same result every run, and points to locator checks and cached act replays for that. Agent steps are not fully deterministic: verdict can be pass, fail, blocked, or `ASSERTION_INCONCLUSIVE`. CI default is 1 retry, and a retry never uses the cache. Stale cache hands the step to the live agent unless `--strict-cache` (then it fails). Reported flake sample in the review: score 76, 2 failed and 2 flaky of 9 runs on one demo test. Pre-1.0: "APIs and config can still change." |
| Best fit | **Run next to the tours, not instead.** Use it for a pre-release exploratory bug bash on synthetic patients. Reason: it does not make the suite faster, it is experimental on Electron, a rewrite of 58 tours (about 10,000 lines of scripted checks) is weeks of work, and a pass that depends on a model is a weaker gate than a scripted assertion. It can find bugs the scripts do not look for. |

## 5. Part 3: ranked options

Times are ideal wall-clock from the Part 1 numbers (no slowdown from load). Real runs on this laptop will be slower; I guess 1.2 to 1.5 times at 3 to 5 parallel Electron sets. "Recheck" = typical single-area change.

| # | Option | Full pass | Recheck | Effort | Risk |
|---|---|---|---|---|---|
| 1 | Use the runner that exists: `npm run e2e -- --jobs=3` (step ports by 20 first) | 4,887 s = **81 min** (from 174) | same as today | 1 to 2 hours | Laptop load: 3 Electron sets, not 5. Port clash fixed by step 20. Nothing to pay |
| 2 | Changed-files to tours script from the feature map | same | **2 to 10 min** for most areas; labs change is 4 min without `lab-paste-rules`, 43 min with it | 0.5 to 1 day | A wrong map misses a break. Keep the full pass before release |
| 3 | Remove the clipboard lock (in-memory clipboard in test builds), then `--jobs=4` or 5 | 10,440 / 4 = 2,610 s = **44 min**; 5 jobs: 2,347 s floor = **39 min** | labs change in 3 jobs: about 20 min | 1 to 2 days | Tours stop touching the real OS clipboard, so paste is tested less for real. Needs one tour kept on the real clipboard |
| 4 | Profile `lab-paste-rules` and `nube-sync`, fix slow parts, cut `nube-sync` at line 1245 | If `lab-paste-rules` falls to 800 s (guess) and with option 3 at 4 jobs: (10,440 - 1,547) / 4 = 2,223 s = **37 min** | labs change drops by up to 25 min | 1 to 3 days | Cause unknown. May be app slowness (a real bug) or the harness |
| 5 | GitHub Actions matrix on `macos-latest`, 5 jobs, one tour group each | about 2,347 s for the longest job + about 5 min setup = **45 min** (ideal), likely 60 to 70 min on a 3 vCPU runner (guess) | about 10 to 15 min (setup dominates) | 1 to 2 days | Free if the repo stays public; at private rates 5 jobs x 45 min x $0.062 = about $14 a pass, which uses the whole monthly credit. Max 5 macOS jobs at once. Laptop load: none. Natives (SQLCipher) and Worker tools must install per job |
| 6 | Cut fixed waits (`waitForTimeout` to polls or fake clock) | 10,440 - 538 = 9,900 s = **165 min** serial | under 1 min | 2 to 4 days | Flaky tours if a wait hid a real race |
| 7 | e2e runner (agentic), as a bug bash next to the tours | no gain | no gain | 0.5 day pilot; weeks to replace | Experimental Electron engine, needs an API key for Claude models, pass is less repeatable |

Combined (options 1, then 3 and 4): about 37 to 44 min for a full pass, from 174.

### What I would do first

1. **Option 1** (use `run-all.mjs --jobs=3`, step the ports by 20). It is hours of work, costs nothing, and roughly halves the pass. The release script keeps the lock only for the whole run, not per tour.
2. **Option 2** (changed-files script). Most days you recheck, you do not run a full pass. This cuts those days from "pick by hand, often 30 min or more" to a few minutes. Then do option 3 and 4 together, because the clipboard lane and `lab-paste-rules` are the floor once option 1 is in.

### What does NOT help

- More workers or more cores alone. The clipboard lane (81 min) and `lab-paste-rules` (39 min) set the floor, not core count.
- Playwright `--shard` and `--workers` flags. The tours are not `@playwright/test` files, and `run-all.mjs` already does this.
- Cutting fixed waits. 5% of the time at most.
- An agent swarm or the e2e runner for speed. It adds coverage, not speed.
- Splitting `nube-sync` first. It only moves the longest lane from 1,642 s to about 1,340 s, and it is not the longest tour.
- Import-graph tools (Jest, Vitest, Playwright `--only-changed`). They cannot link a source file to a UI tour.

### What I need from the owner

- Confirm the GitHub repo is public on purpose (for option 5 cost).
- Say if 3 parallel Electron sets are fine for the laptop (option 1).
- Say if one tour may keep the real OS clipboard and the rest use an in-memory one (option 3).

## 6. Not verified

- Where the time goes inside each tour (no timestamps in logs; `e2e-artifacts` is off limits). The "real work" share is a remainder.
- Why `lab-paste-rules` takes 2,347 s, and why a passing tour varies from 775 to 2,350 s between runs.
- The slowdown factor of 3 to 5 parallel runs on this laptop. I ran nothing.
- That the LAN port clash (3801 vs 3791 + 10) really happens: I did not find where the app binds `R_PLUS_LAN_HTTP_PORT`.
- Whether the e2e runner's Electron engine supports main-process calls, the Worker steps, and `page.clock`. The README did not say. I did not run it. Cost per run in dollars is not stated.
- GitHub runner speed for R+ on 3 vCPU / 7 GB, and whether Electron plus wrangler fits in 7 GB.
- The 58-tour total uses the fastest passing run of each tour across 6 gate folders. Some summary files look copied between runs (equal numbers in `final-gate-3` and `final-gate-4`).
- Which of 21 or 18 tours start the Worker. I count 21 timed tours (24 files import `nube-worker.mjs`).

## 7. What was built (2026-12-10, same day)

Decision: harness-only fake clipboard, no product code. Owner: "so lets do the fake clipboard for the runs"; GitHub runners: "yes that definitely seems to be a great option".

| Part | Where |
|---|---|
| Fake clipboard, one per app instance (main `clipboard` patched in place, the two clipboard IPC handlers, `navigator.clipboard`, Cmd/Ctrl+V as a real `paste` event) | `packages/core/scripts/e2e/fake-clipboard.mjs`, 3 lines in `harness.mjs` `launch()` |
| Proof tour (two instances, paste, IPC copy, image, OS clipboard untouched) | `clipboard-fake.e2e.mjs` (13 checks) |
| `run-all.mjs`: clipboard queue gone; only `REAL_CLIPBOARD = ['paste-smart']` shares the OS clipboard; per-tour kill 5,400 s (`E2E_TOUR_TIMEOUT_S`); 10 s start stagger per slot; `--shard=i/n`, `--real-clipboard`, `--log-dir`; writes `summary.tsv` | `run-all.mjs` |
| One-command gate | `release-gate.mjs`, `npm run e2e:gate` |
| 5 shards on GitHub macOS runners + one `E2E gate` job | `.github/workflows/e2e-tours.yml`, `shard-plan.json`, `shard-plan.mjs` |

Port step: not a bug. No app code reads `R_PLUS_LAN_HTTP_PORT` (LAN sync removed in 8f87469c); `lanPort` arguments in tours and the env line in `harness.mjs` are dead. Worker ports are `8790 + slot*100 + random(60)`, disjoint per slot. Left as is.

Proof so far (one tour at a time, laptop load average 3 to 5): `clipboard-fake` 13/13; `lab-trends` 193/193 in 242 s, `vpo` 22/22 in 165 s, `manejo-receta` 92/92 in 111 s, `paste-smart` 18/18 in 91 s (real clipboard), `ic-sugerencias-paste` 15/15 in 14 s. These tours used the fake clipboard, except `paste-smart`.

Shard plan: 5 shards of 2,270 to 2,347 s (`lab-paste-rules` alone in shard 1), by the best passing run per tour. On GitHub: about 39 min of tours plus about 6 min setup if a runner is as fast as the laptop; guess 45 to 75 min.

Not measured yet (waiting for the owner's window): full pass at `--jobs=3`, `4`, `5` on this laptop (wall minutes, per-tour result, load, memory), the default job count (the gate says 4 until then), and the first GitHub run. Risks on the runner: time zone (`TZ` is set to America/Monterrey in the workflow), screen size, fonts, the SQLCipher add-on, 7 GB RAM for `nube-sync`.
