# Pending deploys

Last update: 2026-12-08. The admin session keeps this list. Each session that makes work that needs a deploy reports it, and the admin adds it here.

Nothing in this list is deployed. Only the owner runs these commands.

## When to run

**Run all of it together, just before the next app release.** Order: commit, run the tests, server database steps, Workers, then the app release.

Reasons:

- A deploy sends every file in the Worker folder. Since 2026-12-10 the work is committed (`4acc6301`). Local `main` still lacks 11 commits from GitHub. A deploy now would send Worker code without them.
- The new Worker code is safe with the app that doctors use today. The old app never calls the new routes. Until a ward list is saved, each server keeps its built-in list.
- The Workers must be live before the new app reaches doctors. If the app comes first, «Servicio» saves on the computer but the servers do not get the list, and the screen shows «No se actualizó».

**Owner decision 2026-12-08: deploy "when tests are green".** The admin session tells the owner the day that every gate and every tour passes. He deploys that day with this list. Not green on 2026-12-08: `estado-actual` 159/161 (the redesign was cancelled; the two layout checks wait for the polish audit and an owner decision), and the backup and VPO work that is still in test. `metrics:check` is green again since the owner raised the module-count baseline to 1320. **Update 2026-12-08 17:05:** `estado-actual` is green, 159/159 (owner: vitals box "Leave it as it is"; the two layout checks are removed). Still open before "green": the VPO long-results board and build, the daily backup status, the Neumo app-side fixes, and one final run of every gate and tour. **Update 2026-12-08 16:55 (real clock):** the daily backup and restore work is done and its tours are green. Still open before "green": the VPO long-results pick and build, the two Neumo app-side fixes, the header rule survey, and one final run of every gate and tour. **17:20:** the Neumo app-side fixes are done (Neumo `build:ui` passes). **18:35:** NOT green: `nube-sync` 203/204, «fixes: E pushes no clinicalOps while its pulls fail»; in diagnosis. The final run of every gate and tour is in progress. **19:45:** NOT green: `npm test` (1 failure) and 9 tours red in the final run; each has an owner session; list in the handoff row `{#scan-2026-12-07}`. **2026-12-09 06:50:** still NOT green. Fixed and green twice: 11 tours and `npm test`. Open: `equipos-panel` join screen, `stress-sync`, app window that closes mid tour (3 events, cause unknown), Neumo tour (new or old, in diagnosis). Then one full last run (about 3.5 h). Do not deploy yet. **2026-12-09 07:46:** every red check of the first run has a fix, each green twice. The last full run is in progress (about 3.5 h). Do not deploy until its result is written here. **2026-12-09 17:15:** that run is void: the Mac slept from 08:04 to 16:51 (lid closed). Two real reds found before the sleep, both in fix. A new full run follows. Do not deploy yet. **2026-12-09 20:26: RUN 3 GREEN (`.tmp/final-gate-3/`).** All 5 gates and all 58 core tours passed on the first try, one test at a time, 17:25 to 20:26. No file changed during the run. No sleep. ~~The owner can deploy now.~~ The lab date fix must be live before 2027-01-01. **2026-12-10 06:50: DO NOT DEPLOY YET.** The work is committed (`4acc6301`, not pushed). But local `main` is 11 commits behind GitHub (`e6701444`, 2026-12-07: Nube day-1 month change, team rotation by month, FAQ guide). Run 3 did not test those commits. Next: merge GitHub `main` into local `main` (8 conflict files, schema version 32 used on both sides), then one more full run. **2026-12-10 07:15: merge done (`f37722c6`), fixes saved. Full run 4 is NOT started yet (owner asked for low machine load). Do not deploy until run 4 is green.**

**Hard date: before 2027-01-01.** Item 1a changes how the server reads a lab date that has no year. Without it, the phone lab history can show wrong dates from 1 January 2027.

## The list

| # | What | Why | From | State |
|---|------|-----|------|-------|
| 1a | Nube sync Worker, lab date rule | A lab date with no year takes its year from the report («Fecha Registro»). With no report date, it is never read as a future date. Used by `cloud/sync-worker/src/mobile-lab-window.js` | Phase 1, lab dates | First part committed (`e59169b1`). Report-date part built 2026-12-08, not committed |
| 1b | Nube sync Worker, ward list from its database | «Servicio» screen: wards can change with no developer. New table `cloud/sync-worker/schema/017-service-config.sql`, new admin route `/admin/service-config` | Phase 2, «Servicio» | Code built, not committed |
| 1c | Nube sync Worker, deleted patients stay deleted | A device that missed a delete no longer brings the patient back. Only undo of a delete (marked `readmit`) does. Deploy together with the app release: until a computer has the new app, its undo of a delete does not reach the team | Delete bug, 2026-12-08 | Code built, not committed |
| 1d | Nube sync Worker, month change (PR #2 from GitHub) | Devices follow the month change on day 1. The Worker makes each ward's month room at midnight (the daily timer in `wrangler.toml` already exists). Files: `cloud/sync-worker/src/precreate-month-rooms.js`, `rooms.js`, `room-dek.js`, `sync.js`, `worker-app.mjs`, `interno/room-resolve.js`. No server database step | PR #2, merged into local `main` 2026-12-10 | Committed (`f37722c6`). Ships with the same sync Worker deploy as 1a to 1c |
| 2 | Equipos Worker, rotation list from its database | Same «Servicio» change for the shared-devices server. New file `cloud/equipos-worker/schema/003-rotaciones.sql`, new admin route `PUT /admin/rotaciones` | Phase 2, «Servicio» | Code built, not committed |
| 3 | Phone pages (R+ Móvil login, lab sync notes, interno page) | UI review fixes for the phone pages. They ship with the sync Worker deploy, which runs the page build | Phase 3, UI fixes | Code built 2026-12-08, not committed (session `p3-ui-around`, note `ui-fixes-stage2-3-report.md`) |
| 4 | App release (installer and module update) | All Phase 1, 2 and 3 work in the desktop app | All phases | Not committed. Follow `docs/core/09-cicd-release.md` section 3 |
| 5 | First run of the new CI job `e2e-labs-to-docx` | It has never run on GitHub. It runs on the first push | Phase 2, CI | Waits for a push |

## Commands, in order

Run from the repo root. Read `docs/core/09-cicd-release.md` section 3.5 first.

1. Sync Worker database (adds one table, nothing reads it until a list is saved):

```bash
(cd packages/core/cloud/sync-worker && npm run db:migrate:remote)
```

2. Equipos Worker database. This file is not in the `db:migrate:remote` script of that folder, because Neumo copies the script:

```bash
(cd packages/core/cloud/equipos-worker && npx wrangler d1 execute rplus-equipos --remote --file=./schema/003-rotaciones.sql)
```

3. Rebuild the app bundle. This also updates the copy of the device page for the cloud:

```bash
npm run build:ui
```

4. Deploy the sync Worker (items 1a, 1b, 3):

```bash
(cd packages/core/cloud/sync-worker && npm run deploy)
```

5. Deploy the equipos Worker (item 2), then the equipos pages:

```bash
(cd packages/core/cloud/equipos-worker && npm run deploy)
```

6. Release the app (item 4): `docs/core/09-cicd-release.md` section 3.

## Check after the deploy

- Open R+ Móvil on a phone, sign in, and look at a patient's lab history: the dates are correct.
- In the new app: Ajustes › Servicio, rename one ward, save. No «No se actualizó» message.
- A second computer shows the renamed ward after it syncs. Note: the ward list is not shared between devices yet (open point of the «Servicio» build), so check what the second computer shows and report it.

## Not a deploy, but the owner must do it

- Fill in the "owner must fill in" rows of the accounts table in `docs/core/09-cicd-release.md` section 7.
- Decide if HF and Neumo get the two Phase 1 fixes (lab date rule in HF, database copy before an upgrade in Neumo). See the handoff row `{#scan-2026-12-07}`.

## Not confirmed

- The equipos pages deploy step: the release guide names no separate command. The «Servicio» session listed "deploy the equipos pages" as the last step. Check `packages/core/cloud/equipos-pages/` before the release.
- The order "database first, then Worker" for a new schema file is marked "not confirmed" in the release guide. For these two files it is safe: each one only adds a table.
