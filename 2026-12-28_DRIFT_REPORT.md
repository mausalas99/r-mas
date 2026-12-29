# Drift report: docs/core against the code, 2026-12-28

Working tree at `bd3601cc`. No code and no document was changed. Each finding below was checked against the code by the main session, not only by a helper. Live servers were not checked.
Dated audits and plans are history: old line numbers and counts are not reported.

Totals: 7 High, 15 Medium, 11 Low.

**Status, later on 2026-12-28:** the documents listed below were corrected, and rules A2, B2 and C1 were fixed in the code. Not committed. Still open: C2 (severe ARDS line), the missing key field for `EQUIPOS_ADMIN_KEY`.
Three corrections to this report:
- C1 and C2 are in the extended blood gas card. That card is switched off in R+, HF and Neumo (`isAbgAnalysisHidden` always returns `true`), so no user sees those lines today.
- Document 20, line 14 (navigation D) is right: that work is not committed. `66325f22` is only the 8.6.5 release commit.
- A2: the range printed on the fluid's LDH row (91 - 180 in the test sample) is the same as the serum range in the other samples. That range is on a separate LDH test; the fluid's own LDH row has none. Owner decision: use only the separate test's limit, and ignore any limit on the fluid's row.

## Known clinical faults that are still in the code

The audit document is right and the code did not change. This is not document drift, but it is the most important result.

## docs/core/21-clinical-scoring-audit-2026-09-20.md

*   **[High] Missing implementation**: A2. Light's LDH rule can use the reference range of the fluid, not of the serum.
    *   Design: 21-clinical-scoring-audit-2026-09-20.md:54-66
    *   Code: packages/core/public/js/labs-fluidos.mjs:391-394 falls back to the fluid block when the serum LDH has no range.
    *   Priority: A transudate can be called an exudate.
    *   Proposed action: Code change. With no serum range, do not evaluate this criterion, and say so.
*   **[High] Missing implementation**: B2. The total leukocyte count is printed as «PMN».
    *   Design: 21-clinical-scoring-audit-2026-09-20.md:113-119
    *   Code: packages/core/public/js/labs-citoquimico-interpret-rules.mjs:37-39 sets `pmn = leu` when the PMN field says «PREDOMINIO».
    *   Priority: The card can suggest empiric antibiotics on a number that is not the PMN count.
    *   Proposed action: Code change. Delete the assignment. The next branch already says «confirmar PMN absoluto».
*   **[High] Missing implementation**: C1. Acute respiratory alkalosis uses 0.1. The audit's source gives 0.2.
    *   Design: 21-clinical-scoring-audit-2026-09-20.md:143-178
    *   Code: packages/core/public/js/gaso-extended-steps.mjs:144-145 uses `24 + 0.1 * deltaPCO2` in both directions.
    *   Priority: For PaCO2 20 the card expects HCO3 22 in place of 20.
    *   Proposed action: Code change. Use 0.2 when PaCO2 is below 40.
*   **[Medium] Missing implementation**: C2. There is no separate line for severe ARDS (P/F below 100).
    *   Design: 21-clinical-scoring-audit-2026-09-20.md:180-185
    *   Code: packages/core/public/js/gaso-extended-steps.mjs, `pfRatioInterpretation_`: one band for all values below 200.
    *   Priority: The number is right, but the severe group is not named.
    *   Proposed action: Code change.
*   **[Low] Unexplained deviation**: A1, A3, B3, D1 and D2 are fixed, and PR 33 is merged (`037bfe7f`). The audit still shows them as open.
    *   Design: 21-clinical-scoring-audit-2026-09-20.md:10-11, 17-46, 68-80, 121-139, 198-231
    *   Code: labs-fluidos.mjs:150-158; labs-citoquimico-interpret-rules.mjs:59-64; labs-fluid-interpret-values.mjs:50-56; packages/neumo/lib/neumo/pleural.mjs:159-167; pleural-scores.mjs:74-78
    *   Priority: A reader could fix them again.
    *   Proposed action: Design correction. Mark each one as fixed.

## docs/core/30-rescue-runbooks.md

*   **[High] Missing implementation**: The guide does not mention the service PIN or how to recover it.
    *   Design: 30-rescue-runbooks.md:150-164 (section 1.5) knows only a code for each computer, and says it cannot be recovered. 33-server-admin-pin.md:123-130 asked for a new line here.
    *   Code: packages/core/cloud/sync-worker/src/admin-pin.js; packages/core/public/js/features/clinical-teams/shared.mjs:98-113 («PIN del servicio»). Search for `PIN` in document 30: no hits.
    *   Priority: The PIN has been live since 2026-12-11. If it is lost, the next person has no steps.
    *   Proposed action: Design correction. Add the recovery text from 33-server-admin-pin.md section 4.
*   **[High] Unexplained deviation**: The guide sends the reader to a screen that does not exist, to type `EQUIPOS_ADMIN_KEY`.
    *   Design: 30-rescue-runbooks.md:153, 186-187, 559 («⇄ › R+ Lista de espera»)
    *   Code: No screen calls `setEquiposCloudConfig` (packages/core/public/js/equipos-cloud-config.mjs:79). `git grep` for the function finds only its own file. The menu name appears only in a comment, service-config-runtime.mjs:64.
    *   Priority: After a key change, or on a new computer, nobody can enter the key in the app. The ward list then does not reach the equipment queue.
    *   Proposed action: Code change (a small field for the key). Until then, correct the guide.
*   **[High] Unexplained deviation**: `CLINICAL_OPS_STALE_GUARD` is shown as `"0"` today.
    *   Design: 30-rescue-runbooks.md:422
    *   Code: packages/core/cloud/sync-worker/wrangler.toml:46 is `"1"`. 25-pending-deploys.md row 1i says live and on.
    *   Priority: Someone who copies the value turns off the guard against lost team rows.
    *   Proposed action: Design correction. Write `"1"` in the «Today» column.
*   **[Medium] Unexplained deviation**: The Equipos database step is old.
    *   Design: 30-rescue-runbooks.md:392-399 says the script runs only files 001 and 002, and 003 is the newest.
    *   Code: packages/core/cloud/equipos-worker/package.json:12 runs 001 to 004.
    *   Priority: A reader runs 003 by hand and misses 004.
    *   Proposed action: Design correction. Use `npm run db:migrate:remote` only.

## docs/core/15-security.md

*   **[High] Unexplained deviation**: The list of what is «Not sent» to Nube is wrong.
    *   Design: 15-security.md:148: «Not sent: historia clínica; VPO / listado / med receta & pharm profile».
    *   Code: packages/core/public/js/features/cloud-sync/mutate-bridge-ops.mjs:272-280 sends medReceta, VPO, listado and perfil farmacológico. cloud-sync-crypto-wire.mjs:31-47 encrypts them before the push when the room has a key. Historia clínica: no push from the desktop was found, so that part of the line looks right.
    *   Priority: This is a privacy statement. A hospital could rely on it.
    *   Proposed action: Design correction. Move the four to the sent and encrypted list.
*   **[Medium] Unexplained deviation**: Encryption of registro and diagnoses is shown as «not committed or released», in several places.
    *   Design: 15-security.md:70, 213, 225 and the layer table
    *   Code: `PATIENT_LOCKED_FIELD_KEYS`, commit `216b3fb9`, released in tag `v8.4.2`.
    *   Priority: The document understates the protection.
    *   Proposed action: Design correction. Write «released in 8.4.2».
*   **[Medium] Unexplained deviation**: The document contradicts itself on the «Recuérdame» token.
    *   Design: 15-security.md:46 and 218 say raw on disk. The section «Local device» says sealed since 8.5.1.
    *   Code: packages/core/lib/cloud-sync-remember-store.cjs:73-83 seals it with `safeStorage`.
    *   Priority: A reader does not know which line is true.
    *   Proposed action: Design correction. Keep the sealed version.
*   **[Low] Unexplained deviation**: One paragraph says the server encryption «was later dropped». Line 25 onward says it is live.
    *   Design: 15-security.md:90 against 24-30
    *   Code: The document's own production check of 2026-08-23; `WORKER_DATA_KEY` is still in use.
    *   Priority: Wording.
    *   Proposed action: Design correction. Delete the old sentence.

## docs/core/25-pending-deploys.md

*   **[Medium] Unexplained deviation**: Rows 1q, 1s and 2b are both «LIVE» and «not live». Row 1h too.
    *   Design: 25-pending-deploys.md:7 says live since 2026-12-20 11:49. Lines 12-15 and rows 56, 65, 67, 70 say not live or NOT READY.
    *   Code: The repository cannot show the live state. Line 7 is the newest record.
    *   Priority: Someone may deploy again or hold a needed deploy. Row 1q also asked for a check of the iOS time form before it went live; no record of that check was found in this file.
    *   Proposed action: Design correction. Set the rows to LIVE. The owner confirms the iOS check.
*   **[Medium] Unexplained deviation**: Eleven rows say «not committed». The server folder has no uncommitted file.
    *   Design: rows at lines 49, 50, 51, 53, 54, 56, 66, 67, 68, 71, 72
    *   Code: `git status -- packages/core/cloud` is empty. Line 11 already says most of this text is old.
    *   Priority: It looks as if work is missing.
    *   Proposed action: Design correction.
*   **[Low] Unexplained deviation**: Step 2 tells the reader to run file 003 by hand.
    *   Design: 25-pending-deploys.md:115-118
    *   Code: packages/core/cloud/equipos-worker/package.json:12 runs 001 to 004.
    *   Priority: Wasted step.
    *   Proposed action: Design correction.

## docs/core/20-claude-code-handoff.md

*   **[Medium] Unexplained deviation**: Several entries say «NOT committed» or «NOT pushed» for work that is on GitHub.
    *   Design: lines 14, 18, 24, 48, 54; also the Preact rows (2229, 2235) and the Torre HU reparto row
    *   Code: `66325f22` (14), `92e5f931` (18), `eec53d0d` and `6e587f1f` (24), `218131ec` and `0245da5b` (48), `3afa7fd4` (54), `708dcb51` (Torre HU). All are on `origin/main`. The new `fetch-run` change of line 22 really is uncommitted.
    *   Priority: The next session may redo finished work.
    *   Proposed action: Design correction. Add the commit to each entry.
*   **[Medium] Unexplained deviation**: The Swift Mac rewrite names files and a folder that are not on `main`.
    *   Design: lines 2244, 2563-2566
    *   Code: Commits `5e72b82b` and `b589a19c` are only on `origin/worktree-swift-mac-rewrite`. The worktree folder is gone. `mac/`, the plan and `21-mac-swift-parity.md` are not tracked on `main`.
    *   Priority: The text says «Not committed yet», so a reader may think the work is lost.
    *   Proposed action: Design correction. Name the branch. The owner decides whether the project is still alive.
*   **[Low] Unexplained deviation**: «Start here» is dated 2026-12-13, with entries up to 2026-12-28 below it.
    *   Design: line 8. Code: `git log` for `5ffa2c79`.
    *   Priority: The short state is two weeks old.
    *   Proposed action: Design correction.

## docs/core/21-code-map.md

*   **[Medium] Unexplained deviation**: Five named files do not exist.
    *   Design: line 79 `entrega-prep-checklist.mjs`, `entrega-prep-panel.mjs`; line 81 `remote-patient-delete-confirm`; line 93 `pase-board.mjs`, `pase-board-resumen-cache.mjs`
    *   Code: `git ls-files` finds none. Removed in `bd159675` (entrega) and `c21a59cf` (delete confirm). The removal of the pase board files was not traced.
    *   Priority: Wasted search.
    *   Proposed action: Design correction. Remove the names.
*   **[Medium] Unexplained deviation**: The test command is `node --test`.
    *   Design: line 20. Code: package.json:23 and 42 use `scripts/run-with-electron-node.mjs`.
    *   Priority: Plain Node fails on the database tests.
    *   Proposed action: Design correction. Write `npm run test:one -- <file>`.
*   **[Low] Unexplained deviation**: Electron 41.
    *   Design: line 20; also `CLAUDE.md:13` and `README.md:390`. Code: package.json:131 is `^44.4.5`.
    *   Priority: Wrong version. Proposed action: Design correction.

## docs/core/23-pain-point-scan-2026-12-07-catalog.md

*   **[Medium] Unexplained deviation**: The catalog has no status marks, and at least 12 faults in it are fixed.
    *   Design: ids 2.1, 4.2, 4.3, 4.4, 10.1, 10.2, 10.3, 10.11, 13.1, 16.5, 18.2, 18.3
    *   Code: insulin-prandial-display.mjs (4.2, needs all three meals); vpo-calc.mjs (4.3, 4.4); clinical-repo-sync-drain.mjs and outbox-sqlcipher.mjs (10.1, the queue is saved in the database); db-manager-auth-unlock-flows.mjs (10.2); db-manager.mjs (10.3); merge-eventualidades.mjs (10.11); a made-up note with age 19 and room 19 kept both values (13.1); patient-merge.mjs:135-142 (18.2, 18.3); tend-core.mjs (2.1, 16.5)
    *   Priority: A reader could plan work that is done.
    *   Proposed action: Design correction. Mark each id as fixed.

    Still in the code: 4.1 (rare text form, rated weak by the scan itself), 13.3 (a note with no name prints blanks with no warning), 18.4 (the third failed re-send is silent), 20.1 to 20.3 (release needs the owner's accounts and key).

## docs/core/33-server-admin-pin.md

*   **[Medium] Unexplained deviation**: The status is «PLAN». It is built (`828c0a16`) and live since 2026-12-11 (25-pending-deploys.md row 1m).
    *   Design: line 3. Code: packages/core/cloud/sync-worker/src/admin-pin.js, schema/018-admin-pin.sql
    *   Priority: A reader could build it again. The contract itself matches the code.
    *   Proposed action: Design correction.
*   **[Low] Unexplained deviation**: Two old paths: line 12 (`src/routes.js:10`, now 77) and line 172 (`features/service-config-runtime.mjs`, now `public/js/service-config-runtime.mjs`).
    *   Priority: Wording. Proposed action: Design correction.

## docs/core/29-clinical-ops-stale-guard.md

*   **[Low] Unexplained deviation**: «Desktop retry ships with the next desktop release». It is in the code (`28ad6faf`, cloud-clinical-ops-sala.mjs:253).
    *   Design: line 3. Priority: Old status. Proposed action: Design correction.

## docs/core/27-nube-edit-clock-18-1.md

*   **[Low] Unexplained deviation**: «built, not committed». It is committed in `4acc6301`.
    *   Design: line 3. Priority: Old status. Proposed action: Design correction.

## docs/core/22-full-audit-2026-09-23.md

*   **[Low] Unexplained deviation**: Row 5 says scripts allow `unsafe-inline`. The page now has `script-src 'self'`.
    *   Design: line 96-110, row 5. Code: packages/core/public/index.src.html:6
    *   Priority: Fixed fault shown as open. Proposed action: Design correction.

## docs/core/01-vision-north-star.md

*   **[Low] Unexplained deviation**: Line 65 says Electron 41. package.json:131 is `^44.4.5`.
    *   Priority: Wrong version. Proposed action: Design correction.

## docs/core/02-product-context.md

*   **[Medium] Intentional deviation**: Lines 20, 26 and 27 name LiveSync, host election and a LAN directory.
    *   Code: No host election code in packages/core. Record: 01-vision-north-star.md:32, LAN retired in 8.0.5.
    *   Priority: Describes a feature that is gone. Proposed action: Design correction.

## docs/core/06-design-system.md

*   **[Medium] Unexplained deviation**: The accent colors are old.
    *   Design: line 16: `oklch(0.52 0.09 195)` light, `oklch(0.62 0.09 195)` dark.
    *   Code: packages/core/public/tokens.css:15 is `0.46`, line 295 is `0.75`.
    *   Priority: New screens could get the wrong color. Proposed action: Design correction.

## docs/core/16-glossary-of-terms.md

*   **[Medium] Unexplained deviation**: SQLCipher is described as an «Encrypted» store.
    *   Design: line 22. Code and record: the database has no key since 8.4.2 (15-security.md:44, 18-knowledge-capture.md:21). `CLAUDE.md:13` has the same problem.
    *   Priority: A reader could think that patient data on the disk is encrypted. Proposed action: Design correction.

## docs/core/13-error-handling.md

*   **[Low] Unexplained deviation**: Line 15 names `docs/LAN_SYNC_6.6.1_RISK_ANALYSIS.md`, which does not exist.
    *   Priority: Dead name. Proposed action: Design correction.

## No drift detected

00, 03, 04, 05, 07, 08, 09, 10, 11, 12, 14, 17, 18, 19, 26, 28, 31, 32, listado-friction-2026-12-13, handoff-sessions (names and paths only), 23-pain-point-scan-2026-12-07 (status table only), and both 24 files (see below). Document 32 is still an unbuilt plan, as it says.

## Not checked in full

*   20-claude-code-handoff.md (752 KB): claims of «not committed», «not pushed» and «open» were searched and the main ones checked. The rest of the history was not read.
*   23 catalog: about 25 of its 315 rated findings were checked.
*   24-ui-review (both): only a few rows, by text search. W-11 says «Volver al resumen» was removed, but the text is still in app-body.html:410. It may be another control.
*   22-full-audit: rows 1 to 4, 7 and 8.
*   Anything on live servers, in Cloudflare, or in Apple accounts.
