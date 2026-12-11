# Pending deploys

Last update: 2026-12-08. The admin session keeps this list. Each session that makes work that needs a deploy reports it, and the admin adds it here.

Only the owner runs these commands.

**2026-12-10, about 09:20: the owner deployed the sync Worker (step 4) for item 1f.** A deploy sends every file in the Worker folder, so the Worker code of items 1a, 1b, 1c, 1d, 1e and the phone pages of item 3 went live in the same deploy. The tree was `d696b237` plus uncommitted work. Full run 4 was not finished. Not live yet: step 1 (sync Worker database, unless the owner ran it), items 2, 4 and 5.

- Safe with today's app: with no `service_config` table the Worker keeps its built-in ward list (`sala-allowlist.js`, `loadCloudSalas` catches the read error).
- **Gap until the app release:** the live Worker now clears a delete only for an op marked `readmit` (`lww.js`). The released app (`v8.6.2`) never sends that mark. An undo of a patient delete on a computer with the old app does not reach the team. The app release (item 4) closes the gap.
- Step 1 must still run before the app release, or «Servicio» shows «No se actualizó».

**2026-12-10 13:21: the owner deployed the sync Worker again** (deploy tool log: `Uploaded rplus-sync`, after the new iOS build). Live since then: item 1h («crear sala» fix), item 1i (stale-push guard, `CLINICAL_OPS_STALE_GUARD = "1"`), item 1g. That tree passed recheck 4d for the Worker (Worker tests 265 pass, 0 fail; 21 of 22 tours; the one red was a desktop screen flicker). **New open fault, 13:45:** a desktop writes a removal row for a team member seconds after his phone rejoins (one «Torre HU» room). Under investigation by session `clinops-stale-guard`. The app release waits for its result.

**2026-12-10, afternoon: DO NOT deploy the server or release the app yet.** The owner chose "first fix then release". A session now edits Worker and app files for the `clinicalOps` stale-push guard (`docs/core/29-clinical-ops-stale-guard.md`). The tree is half done until the admin reports green again. A new deploy need comes with it: one more sync Worker deploy with the setting `CLINICAL_OPS_STALE_GUARD`.

**2026-12-10 11:47: the full gate is green.** Tree `d696b237` plus uncommitted work. Run 4b (09:43 to 11:43): `build:ui`, `lint`, `metrics:check`, templates and `npm test` exit 0, and 38 tours passed on the first try. The other 20 tours passed in run 4 on the start tree, and no file they use changed. The one red of run 4b was the sync Worker tests on bare Node 22 (item 1g). It is fixed. Recheck 4c: Worker tests 255 pass, 0 fail; `npm test` exit 0; tour `nube-panel` 49/49. Results: `.tmp/final-gate-4b/`, `.tmp/final-gate-4c/`. `origin/main` has nothing new. Step 4 ran again at 11:54 with the item 1g fix. Next, owner only: commit, step 1 (no remote run seen in the deploy tool logs; the «Servicio» check below shows if it is missing), then the app release (item 4).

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
| 1e | Nube sync Worker, month room keeps last month's deletes | Each new month room (midnight timer and the device «ensure-turn» path) starts with the deletes of the ward's previous room from the last 62 days. A device that missed a delete cannot put the patient back in the new month. If the old room cannot be read, the new room starts empty as before. Files: `cloud/sync-worker/src/rooms.js` (`monthRoomStartState`), `precreate-month-rooms.js`. Deploy with 1c and 1d, before 2027-01-01 (first month change with PR #2 code) | Month-change gap fix, 2026-12-10 | Code built and tested 2026-12-10, not committed |
| 1f | Nube sync Worker, no member limit and one room per user | The cap of 20 members per room is gone. Joining a room removes the user's plain-member rows in all other rooms, so old months and other salas stop listing them. Files: `cloud/sync-worker/src/rooms.js`, `quotas.js`, `admin.js`. Then run the one-time cleanup `cloud/sync-worker/maintenance/prune-stale-members.sql` for users already in many rooms (after the Worker deploy, not part of `db:migrate:remote`) | Salas filling with stale users, 2026-12-10 | Code built and tested 2026-12-10, not committed. One-time cleanup RAN on the real server 2026-12-10 (361 rows written); no need to run it again. Worker deployed by the owner before the cleanup |
| 1g | Nube sync Worker, month job query works on older SQLite | The midnight job that makes each ward's month room read an outer table name inside a sort. SQLite 3.50.2 refuses that (`no such column: r.owner_user_id`). SQLite 3.53.4 accepts it. The version of the real database is not known. The query now joins `rooms ro` and gives the same owner picks. File: `cloud/sync-worker/src/precreate-month-rooms.js`. **Redeploy the sync Worker (step 4) before 2027-01-01.** It can go with the app release. If the job fails, each app still makes its room on first open | Run 4b, Worker tests on bare Node 22, 2026-12-10 | Code fixed 2026-12-10, not committed. Worker tests on bare Node 22.18: 255 pass, 0 fail. **LIVE:** the owner deployed the sync Worker again at 11:53 to 11:54 on 2026-12-10 (deploy tool log: `Uploaded rplus-sync`), after the fix of 11:45 |
| 1h | Nube sync Worker, «crear sala» answers 500 | `handleCreateRoom` in `cloud/sync-worker/src/rooms.js` reads `setActive`, which that function never defines (from PR #2, commit `8a37ee8b`). `POST /api/sync/v1/rooms` fails with `setActive is not defined`. **Live since the deploy of 2026-12-10.** Month rooms (ensure-turn) are not affected. Fix: one line plus a new Worker test. Ships with the next sync Worker deploy (step 4) | Found 2026-12-10 by session `clinops-stale-guard` on a local Worker | Fixed in the tree 2026-12-10 (one line plus `rooms-create-room.test.js`), not committed, **not live**. Worker tests on bare Node 22.18: 265 pass, 0 fail |
| 1i | Nube sync Worker, no stale overwrite of team data | The Worker rejects a `clinicalOps` push that was built on an old copy (reason `stale_clinicalOps`, `needPull: true`). Before, an old copy erased newer team rows. Setting in `wrangler.toml`: `CLINICAL_OPS_STALE_GUARD = "1"` (on). To turn it off at once: set it to `"0"` and deploy. No schema file. The desktop app of this release pulls, merges and pushes once more after a reject; older apps only delay the change. Contract: `docs/core/29-clinical-ops-stale-guard.md`. Files: `cloud/sync-worker/src/sync.js`, `lww.js`, `wrangler.toml` | Team rows lost on the owner's account, 2026-12-10 (session `clinops-stale-guard`) | LIVE since the owner's deploy of 2026-12-10 13:21 (19:21 UTC). Note: the guard covers sealed `clinicalOps` only; a room that sends it unsealed is covered by item 1j |
| 1j | Nube sync Worker, newest leave/rejoin stamp wins | In a room that sends `clinicalOps` unsealed, the Worker merges each push. It kept the FIRST leave and rejoin row per (team, user) for ever, so one old leave beat every later rejoin: the user dropped out of the team on the phone, and two open desktops pushed the team list once a minute for ever. Fix: per (team, user) the newest `removed_at` / `joined_at` wins. No setting, no schema file. Existing rooms heal with the next push; no data repair. Files: `cloud/sync-worker/src/clinical-ops-lww.js`, new tests `clinical-ops-lww.test.js`, `sync-clinical-ops-plain-rejoin.test.js`. The same rule in the desktop pull fold (`public/js/features/cloud-sync/pull-apply-state.mjs`) ships with the app release (item 4) | Owner dropped from his team again and again, 2026-12-01 to 2026-12-10 (sessions `clinops-stale-guard` and the iOS session) | Built 2026-12-10 14:10. Worker folder tests 274 of 274 on bare Node 22.18 (independent run). LIVE since the owner's deploy of 2026-12-10 14:12 (deploy tool log 20:12 UTC). Confirmed by the owner at about 14:13: phone rejoin holds after closing and opening the app. Still to look at: phone rejoin holds; «Registro de cambios» for the room shows 1-2 more «guardó la lista clínica» rows, then quiet |
| 1k | Nube sync Worker, unchanged team-list push is ignored | After item 1j the data is right, but two open `v8.6.2` desktops still pushed the whole team list (about 108 KB) once a minute each, for ever: each compares its copy with the other's raw push. New rule: an UNSEALED `clinicalOps` push whose merge changes nothing in the stored list (same rows, no newer stamp; `exportedAt` and row order ignored) is skipped: no new revision, no `mutations` row, no broadcast, so the other desktop has nothing to pull. A real change is applied as before. Sealed lists are not compared. No setting, no schema file. Old apps see an empty `applied` list and no error; the phone treats it as "already there" (`NubeStore.swift:806-836`). Files: `cloud/sync-worker/src/lww.js`, new test `sync-clinical-ops-plain-noop.test.js` | Push loop seen in «Registro de cambios», 2026-12-10 (session `clinops-stale-guard`) | Built 2026-12-10 14:18. Recheck 4f gates green at 14:19: Worker folder 282 of 282 on bare Node 22.18, `npm test` 0 fail, lint, metrics, templates, `build:ui`. LIVE since the owner's deploy of 2026-12-10 14:20. Confirmed on the owner's «Registro de cambios» at 14:22: last «guardó la lista clínica» row at 14:20:54 (rev 54965), then only a real agenda change at 14:22:25 (rev 54966); before, one such row per desktop per minute |
| 1l | Nube sync Worker, admin PIN on the server, STAGING | One admin PIN for the whole service, kept and checked by Nube. Migration 018 first: `(cd packages/core/cloud/sync-worker && npx wrangler d1 migrations apply rplus-sync-staging --remote --config wrangler.staging.toml)` (the `--config` form follows doc 30 §3.4, not confirmed), then the staging deploy per doc 30 §3.4. Proof with a synthetic staging account: `GET /api/sync/v1/admin-pin/status` → `set:false`. Member `POST set-first` → 403. Admin `set-first` → 200. 6 wrong `POST verify` → the 6th is 429. `PUT /admin/service-config` without `X-Admin-Pin` → 403 | Doc 33, U1 | Committed 2026-12-11, not deployed. Run before 1m/1n if time allows; skipping it does not block 1n |
| 1m | Nube sync Worker, admin PIN on the server, PRODUCTION | After 1l passes: `npm run db:migrate:remote` (applies 018 to `rplus-sync`), THEN the Worker deploy (doc 30 §3.2). BEFORE the app release. First check in R+ › Nube › Administración › «Usuarios» that the owner's row says `admin`. Old apps keep their local PIN. Their Servicio push to Nube gets 403 only after the PIN is created | Doc 33, U1 | Committed 2026-12-11, not deployed. **Its migration is needed BEFORE the hotfix 1n** (same Worker deploy) |
| 1n | Nube sync Worker, only the owner creates a room key (HOTFIX) | Since the deploy of 2026-12-10, any member may create the key of a room that is 10 min old and has none (commit `8a37ee8b`, Worker and R+ Móvil). Clients that already had the room open hold no key: `v8.6.2` desktops open since before, phones signed in before. They push plain data that keyed devices cannot see, and they cannot read the sealed data (owner's phone in the IM room, 2026-12-11). Fix: `PUT /api/sync/v1/rooms/:id/dek` from a member answers 403 `forbidden` «Solo el dueño de la sala puede crear su llave.», at any room age. Owner keying and the 409 on a second key stay as in `v8.6.2`. The client member keying is removed (`room-dek-migrate.mjs` is again the `v8.6.2` file), so R+ Móvil built by this deploy has no member call. No setting. Files: `cloud/sync-worker/src/room-dek.js`, `room-dek.test.js`, `public/js/features/cloud-sync/room-dek-migrate.mjs`, `room-dek-migrate.test.mjs`. **Order:** 1. migration 018 on production (`npm run db:migrate:remote`, item 1m): the tree's Worker has the PIN routes, and without table `admin_pin` the «Servicio» save and `/admin-pin` fail with 500. Item 1l (staging) first if time allows. 2. The sync Worker deploy with `npm run deploy` (its predeploy rebuilds R+ Móvil). **Also goes live with it** (not live since the 14:20 deploy of 2026-12-10): the admin PIN routes and the «Servicio» PIN check (`828c0a16`, items 1l/1m; old apps see no change until a PIN is created); R+ Móvil from the tree: same-millisecond team push (`40939457`), modal widths and Resumen fit (`fe86d93b`), Nube login panel error (`f456bb51`). **Proof after the deploy:** a member device of a keyless room sends no `PUT …/dek` (Cloudflare Logs), and a member `PUT` answers 403. The owner's rooms query (`wrangler d1 execute rplus-sync --remote`, `has_key` per room of `2026-12`) shows no new keyed room with no owner device. Rooms keyed before the fix stay keyed: their keyless clients restart R+ (desktop) or sign out and in (phone) | IM room keyed by a member device, owner's phone saw no teams, 2026-12-11 (sessions `clinops-stale-guard`, iOS) | Built 2026-12-11, not committed, not deployed |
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

4. Deploy the sync Worker (items 1a to 1g, 3). Ran once on 2026-12-10 at about 09:20. Run it again for item 1g:

```bash
(cd packages/core/cloud/sync-worker && npm run deploy)
```

4b. One-time member cleanup (item 1f), after step 4:

```bash
(cd packages/core/cloud/sync-worker && npx wrangler d1 execute rplus-sync --remote --file=./maintenance/prune-stale-members.sql)
```

5. Deploy the equipos Worker (item 2), then the equipos pages:

```bash
(cd packages/core/cloud/equipos-worker && npm run deploy)
```

6. Release the app (item 4): `docs/core/09-cicd-release.md` section 3.

## Check after the deploy

- In the new app: delete a patient, then undo. A second computer shows the patient again after it syncs (the `readmit` mark).
- Join a sala that has more than 20 users. No limit message.
- Open R+ Móvil on a phone, sign in, and look at a patient's lab history: the dates are correct.
- In the new app: Ajustes › Servicio, rename one ward, save. No «No se actualizó» message.
- A second computer shows the renamed ward after it syncs. Note: the ward list is not shared between devices yet (open point of the «Servicio» build), so check what the second computer shows and report it.

## Not a deploy, but the owner must do it

- Fill in the "owner must fill in" rows of the accounts table in `docs/core/09-cicd-release.md` section 7.
- Decide if HF and Neumo get the two Phase 1 fixes (lab date rule in HF, database copy before an upgrade in Neumo). See the handoff row `{#scan-2026-12-07}`.

## Not confirmed

- The equipos pages deploy step: the release guide names no separate command. The «Servicio» session listed "deploy the equipos pages" as the last step. Check `packages/core/cloud/equipos-pages/` before the release.
- The order "database first, then Worker" for a new schema file is marked "not confirmed" in the release guide. For these two files it is safe: each one only adds a table.
