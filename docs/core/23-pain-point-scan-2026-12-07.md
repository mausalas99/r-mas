# Pain-point scan — 2026-12-07

Read-only scan of the whole R+ app (`packages/core`, `packages/im`). No product code
changed. Twenty small scans ran in parallel, each on its own set of files. They wrote
340 findings. The full list is in
[`23-pain-point-scan-2026-12-07-catalog.md`](23-pain-point-scan-2026-12-07-catalog.md);
ids such as `13.1` in this file point to it.

**Read this first.** The scans were fast and shallow (Haiku agents, 6 to 23 tool calls
each). A finding is a claim, not a fact, unless it is in the "Checked by hand" table
below. Several claims were wrong when checked. Verify a finding in the code before you
build on it.

## The owner's answers (asked the same day)

| Question | Answer |
|---|---|
| Who must adopt R+ for it to be "the standard"? | His own service: each resident and attending in Internal Medicine. |
| Where does R+ cost time or trust on a shift? | Fixing exported documents in Word. Lab paste going wrong. Sync and phones. (Handoff/guardia was not picked.) |
| Why did colleagues stop using it? | Too much to learn. |
| The one big bet? | All four: zero-touch documents, a rule-based safety net, the whole ward in one pass, fits any service. |
| The deadline | He finishes his first residency year in **February 2027** and leaves Internal Medicine. R+ must then be "semiautonomous, polished to the point of near perfection, and easy for a user to use, modify and understand without being a developer". |
| What goes first? | **Safety, then handover**, then polish. |
| Who looks after R+ after February 2027? | "Nobody is most likely, but ideally a future developer." |
| Release accounts and keys? | Not decided. Choices are in "Decisions that are still open". |
| Nube sync (marked closed)? | **Prove each claim with a failing test first.** No sync code change before the owner sees the list. |

About 12 weeks of developer time remain from 2026-12-07.

## Checked by hand

"Run" = reproduced with a real run on synthetic data. "Read" = the lines were read by
the orchestrator, not only by a scan agent.

| # | Finding | Status | Proof |
|---|---|---|---|
| 1 | **Nota prints the breathing rate in the age box** for a patient aged 19, and in the room box for room 19 (`13.1`) | **Proven (run)** | `lib/doc-generators/note-xml-fill.js:89,91,141`. The fill replaces template sample values one after another by text match: `'77'`→age, `'440'`→room, then `'19'`→FR. The age "19" written at line 89 is the text the FR step looks for at line 141. Run with age 19, FR 22: the file has no `19` and three `22`. `indicaciones-table-fill.js:83-87` already uses the safe two-pass marker method. |
| 2 | **A lab date with no year gets the current year** (`2.1`, `16.5`) | **Proven (read)** | `public/js/tend-core.mjs:30` and `:71`: `new Date().getFullYear()`. A sample dated 30/12 that is pasted on 2 January 2027 is stored as 30/12/2027. **This starts to bite on 1 January 2027.** |
| 3 | An invalid day rolls over with no warning (`16.6`) | Proven (read) | `tend-core.mjs:73`: `new Date(y, m, d)` with no check. `31/02` becomes 3 March. |
| 4 | Passphrase change rekeys the database in place with no backup copy (`10.2`) | Proven (read) | `lib/db/db-manager-auth-unlock-flows.mjs:407-409`. A crash between the rekey and the metadata write can leave a database that the stored salt cannot open. Low chance, total loss. |
| 5 | Drive import drops a second same-day event that starts with the same 160 characters (`10.11`) | Proven (read) | `lib/drive-import/merge-eventualidades.mjs:8-10`. |
| 6 | "Delete" on a day that has two lab sets removes both (`17.2`) | Proven (read) | `public/js/features/lab-panel-history.mjs:555-559`. |
| 7 | Removing one lab line: no confirm, no undo, and the filter runs on all sets (`17.1`, `17.4`) | Proven (read) | `lab-panel-history.mjs:771`: `sets.filter(s => s.resLabs && s.resLabs.length)` runs on every set of the patient, not only the edited day. |
| 8 | Census PDF cuts lab and medication lines over the row cap with no mark (`15.2`) | Proven (read) | `generate-censo.js:332` and `:406-408`: `lines.slice(0, max)`. How often a row hits the cap was not measured. |
| 9 | Census PDF drops lines below the page bottom (`15.1`) | Proven (read) | `generate-censo.js:839`: `if (y < minY) return;`. |
| 10 | Prandial insulin for two meals with equal units prints "PREVIO A COMIDAS" (`4.2`) | Read, needs the owner's clinical call | `public/js/insulin-prandial-display.mjs:84-92`. With only desayuno and cena present and equal, the text does not name the meals. Is a two-meal order real on the ward? |
| 11 | Release needs the owner's personal accounts (`20.1`-`20.3`) | Proven (read) | `scripts/release.js:47` (`mausalas99/r-mas`), `scripts/sign-release-bundle.mjs:86` (key in the home folder). |
| 12 | The ward list is code and is baked into a database CHECK (`20.11`) | Proven (read) | `lib/clinical-salas.mjs:2-14,26-31`. A new ward needs a code change, a migration and a release. |
| 13 | The release document is a placeholder (`20.29`) | Proven (read) | `docs/core/09-cicd-release.md:4`: `status: "reserved"`. |
| 14 | Local change is marked synced before the cloud flush (`10.1`) | **Open** | `public/js/clinical-repo-sync-drain.mjs:43-65`. The order is real. The risk depends on whether the outbox in `mutate-bridge.mjs:69-80` survives a restart, and on what happens when `bridgeRuntime.outbox` is not ready (enqueue returns with no error, the mark still runs). Needs a test. Nube area. |
| 15 | Writes queued at lock time can hit a closed database (`10.3`) | **Open** | `lib/db/db-manager.mjs:17-21` captures `db` at enqueue; `db-manager-auth-internals.mjs:86` closes it. No drain before close was found. Needs a test. |
| 16 | Sync replaces the medication list, VPO and problem list whole, and applies a missing remote note as empty (`18.1`-`18.5`) | **Open, tests first (owner's call)** | `public/js/features/sync-apply/patient-entries.mjs:309,339,514`. Same bug class as the note wipe of 2026-09-17. |

### Claims that were wrong or weaker than stated

| Claim | Result |
|---|---|
| Module updates are not signature-checked (`12.6`, P0) | **Wrong.** `lib/module-update-fetch.mjs:95` checks the manifest signature before any file is written. |
| Indicaciones writes patient values into XML with no escaping (`14.3`, P0) | **Wrong.** It goes through `replaceT`, which escapes both sides (`lib/doc-generators/shared.js:34-37`). |
| Potassium duration uses the rate as the volume (`4.1`, P0) | **Weak.** `potassium-repos-detect.mjs:168-172` divides volume by rate. Only a rare text shape with no volume before `VEL.INF` could match the rate as the volume. Jev screen: 0.25. |
| Decimal comma read wrong (`16.1`, `16.2`, `2.4`, P0) | **Low risk here.** `labs-extract.mjs:12` reads `1,234.5` and `12,5` correctly. Only the European shape `1.234,5` is cut. The lab system of this hospital does not print that shape. |
| VPO inputs accept partial text (`4.3`, `4.4`, P0) | **Downgrade to P2.** `vpo-calc.mjs:127-130` is `parseFloat`. "70kg" reads as 70. There is no range guard, which is a polish item. |
| Unknown lab rows are dropped with no message (`16.8`, `2.3`) | **Partly by design.** `PLAN.md` decision of 2026-09-25: numeric unknown rows are named in a toast; text-only rows are not flagged (`lab-bulk-paste.mjs:300`). |
| A retry-later server answer shows as an error (`7.3`) | **Check first.** `PLAN.md` decision of 2026-09-26 says this path shows «Pendiente». |

## Phases (owner's order, 2026-12-07)

The owner runs this as delegated work. The admin session (Fable 5.2) plans, reviews
and runs one end-to-end check per phase; it writes no code. Each unit below is its own
session (Opus 5.5 or Sonnet 5.5, medium effort) that owns its own files. Day counts
are rough.

| Phase | Unit | Days | State on 2026-12-07 |
|---|---|---|---|
| **1 Safety** (16 d) | Nota: patient values overwritten | 1 | Built, tests pass, not committed |
| | Labs: date with no year | 1 | Built, tests pass, not committed. **Must ship before 2027-01-01.** The Nube Worker needs a deploy to get it |
| | Lab history deletes too much | 2 | Built, tests pass, not committed. 17.2 was by design; 17.6 is still open |
| | Local data safety (rekey backup, dedupe, lock) | 5 | Built, tests pass, not committed. `lockDb` still does not wait for queued writes |
| | Nube merge: one failing test per claim | 2 | Tests written. 18.1 to 18.5 are true. 10.1 is false in normal use. No sync code changed |
| | Census PDF cuts lines | 3 | Built, tests pass, not committed. One golden file rewritten |
| | Clinical text guards | 2 | Built, tests pass, not committed. Owner must confirm the calculator limits. Owner removed the 50 UI cap |
| **2 Handover** (19 d) | Release path and expiry list | 2 | Guide written in `docs/core/09-cicd-release.md`, not committed. Still needs the owner's choice on accounts and keys, and the "owner must fill in" rows |
| | Service settings, not code (wards, names) | 4 | Owner picked variant A (one list) 2026-12-07. Build session running |
| | Templates a doctor can edit (named tags + check) | 3 | Built, tests pass, not committed. `npm run check:templates` passes. Nota keeps 4 sample-value slots. No real Word edit-and-save test |
| | R+ checks itself («Estado de R+», backups, self-test) | 4 | Owner picked variant B (problems first) 2026-12-07. Build session running |
| | Tests that guard the next developer (E2E in CI) | 4 | Session running |
| | Guide for the person in charge | 2 | 6 «A cargo» articles in Ayuda, not committed. `metrics:check` fails on the Neumo copy list; fix in progress |
| **3 Polish** (23 d) | Full UI review of every screen, button and interaction | 5 | Added by the owner 2026-12-07. Step 1 runs: two sessions look at every screen and write findings (`24-ui-review-2026-12-07-work.md`, `24-ui-review-2026-12-07-around.md`). Design board after the owner sees them |
| | First run in three minutes | 4 | Design board first |
| | Paste receipt | 3 | Design board first; reverses a 2026-09-25 decision |
| | Error messages that say what to do | 2 | Ready |
| | Sync status and phone view | 3 | Design board first |
| | Indicaciones and problem list layout | 2 | Ready; claims not yet checked |
| | Visual and accessibility cleanup | 4 | Design board first |

58 days in total against about 60 weekdays. Units run side by side, so the real limit
is the owner's review time. Rules given to each session: check the claim in code first,
failing test first, synthetic data only, fast tests only, no commit, no edit of
`PLAN.md` or the handoff doc (the admin session keeps them).

### Phase 1 results (2026-12-07)

All seven units ran as their own sessions on `main`. Nothing is committed.

| Unit | What changed | Left open |
|---|---|---|
| Nota fill | `lib/doc-generators/note-xml-fill.js` fills in two passes with markers. Interrogatorio line breaks become Word line breaks. New `note.test.js`, 6 tests. The real-run proof now prints age 19 and room 19 correctly. | Live check in the app |
| Lab dates | One shared year rule in `public/js/tend-core.mjs`: a date with no year is never in the future. 31/02 is rejected. Also used by `lib/lab-mobile-history-window.mjs` and `public/js/cultivo-block-core.mjs`. | On 2027-01-02, `05/01` reads as 2026-01-05 (owner to judge). Nube Worker deploy |
| Lab history | Line removal drops only the set it empties. Position lookup removed. Line, set, day and delete-all show the existing "Deshacer" toast for 5 s. | 17.2: "Eliminar este día" deletes the day by design; one-set delete needs new controls. 17.6 in `lab-history-day-view.mjs` |
| Local data safety | Rekey: copy to `rplus-clinical.db.pre-rekey.bak`, prove the new key, restore on failure (`DB_REKEY_FAILED`); copy deleted on success. Drive merge key is day plus full text. Queued write after lock fails with `DB_LOCKED`. DB copy before a schema migration, newest 3 kept. | `lockDb` does not wait for queued writes. The anon id in `public/js/patient-merge-eventualidades.mjs` gets longer |
| Nube merge tests | `features/sync-apply/patient-entries-scan-claims.test.mjs` (7 `todo`) and `clinical-repo-sync-drain.scan-claims.test.mjs` (1 pass, 1 `todo`). 18.1 (receta, VPO, problem list), 18.2, 18.3, 18.4, 18.5 are true. 10.1 is false on the normal path. | Owner decides which true claims get a fix. An older test wants the 18.4 stop after 3 resends on purpose |
| Census PDF | A cut cell ends with `+N más`. No line is dropped at the page bottom with no mark. `censo-hostile.golden.txt` rewritten: 53 lines plus `+81 más` covers all 134. | Preview and PDF rule differences are listed in the session report, not unified |
| Clinical guards | Two meals with equal units are named (`6 UI SC DESAYUNO, 6 UI SC CENA`); `PREVIO A COMIDAS` needs all three. A prandial dose over 50 UI prints as written (owner, 2026-12-07; a 50 UI cap was built first and then removed). Calculator inputs reject text and out-of-range values. Trend chart grows to fit high values. | Owner to confirm the calculator limits. A bad value shows as "missing" |

## Work packages

Built from the findings. Jev scored each one on "how much does this move R+ toward the
owner's goal before February 2027" (0 = none, 4 = critical). **Jev's confidence was
under 0.5 for all but two**, so by the repo rule the order is the owner's call. The owner
picked: safety, then handover, then polish. The table is in that order.

| Order | Package | Jev score (conf.) | Effort | Ids | Notes |
|---|---|---|---|---|---|
| **Safety** | | | | | |
| 1 | **Nota fill**: two-pass marker fill, fail loud on a missing anchor, keep line breaks | 2.91 (0.58) | 1 day | 13.1-13.5 | Row 1 above. The only package Jev scored high with real confidence. |
| 2 | **Lab dates**: year from context not from today, reject an invalid day, mark a guessed hour | 2.19 (0.33) | 1 day | 2.1, 2.2, 16.3-16.6 | **Has a date: must ship before 1 January 2027.** |
| 3 | **Lab repair**: delete one set, undo for line removal, fix the all-sets filter | 2.22 (0.41) | 2 days for the bugs, 4 with inline edit | 17.1-17.4 | Rows 6 and 7. |
| 4 | **Local data safety**: backup copy before rekey, event dedupe on full text, drain the queue before lock, snapshot before a migration | 3.13 (0.26) | 5 days | 10.2, 10.3, 10.11, 10.16 | Rows 4, 5, 15. |
| 5 | **Sync merge**: failing tests first for each claim | 3.27 (0.41) | 2 days of tests, then the owner decides | 18.1-18.5, 10.1, 7.1, 7.2 | Rows 14, 16. Jev's top score. |
| 6 | **Census PDF**: mark cut lines ("+3 más"), split a tall row, one rule set for preview and PDF | 2.02 (0.43) | 3 days | 15.1-15.5 | Rows 8, 9. |
| 7 | **Clinical text guards**: name the meals for a two-meal insulin order, range guards | 2.30 (0.35) | 2 days | 4.2, 4.5, 4.6 | Row 10 needs the owner's call. |
| **Handover** | | | | | |
| 8 | **Run with no developer**: see the next section | 2.92 (0.08) | 6 days plus account work only the owner can do | 20.1-20.35 | Rows 11-13. |
| 9 | **Test safety net**: one end-to-end run in CI; cover first run, backup and restore, module update | 1.93 (0.22) | 4 days | 12.x | A future developer needs this to change anything with confidence. |
| **Polish** | | | | | |
| 10 | **First run**: about 14 actions to the first document today | 2.31 (0.04) | 4 days | 19.1-19.8 | The owner's "too much to learn". Needs a design board. |
| 11 | **Lab paste receipt**: "Leí 42 · Ignoré 3" with the ignored lines | 2.24 (0.47) | 3 days | 2.14, 16.21 | Changes the 2026-09-25 decision on text-only rows. Needs a design board. |
| 12 | **Error messages**: say the cause and the next step | 2.16 (0.41) | 2 days | 1.1-1.3, 5.1, 5.4, 9.4, 9.5 | |
| 13 | **Sync status and phone view**: last-sync time, offline banner, tap targets | 2.15 (0.46) | 3 days | 8.1-8.6 | Needs a design board. |
| 14 | **Indicaciones and listado layout** | 1.71 (0.39) | 2 days | 14.4-14.12 | |
| 15 | **Visual and accessibility polish** | 1.43 (0.62) | 4 days | 11.x | Jev scored it low with real confidence. Last. |

Packages 1 to 9 add up to about 26 days. Packages 10 to 15 add up to about 18 days.

## Handover: what must change so R+ runs with no developer

The owner's answer: most likely nobody looks after R+ after February 2027; ideally a
future developer does. The plan must hold for both.

**For "nobody":**

1. **No release must be needed.** After the last release, R+ must keep working with no
   update. Check what expires: the Apple Developer ID certificate (`20.24`), the
   Electron pin (`20.26`), any hard-coded year (`20.25`), the Cloudflare plan and
   domain. Each expiry date goes into one list with the date and the effect.
2. **Service facts become settings, not code.** Wards (`lib/clinical-salas.mjs`), the
   service name, rotation names, document header text. One "Servicio" screen. One
   export file so the next chief resident loads it in minutes.
3. **Templates become editable by a doctor.** Today a template works only if it holds
   exact sample values (`'77'`, `'440'`, `'8100023-2'`, `'CIRUGÍA AB'`). Replace them
   with named tags and add a template check that lists the missing tags in plain
   Spanish. This is also the root-cause fix for row 1.
4. **The app checks itself.** One "Estado de R+" screen: last backup age, database
   integrity check, template check, sync state, update state. Green or red, with one
   next step each. Automatic backup rotation.
5. **Admin tasks have a guide inside the app.** Rotate the team code, recover the admin
   code, restore a backup, add a ward, replace a template.

**For "a future developer":**

6. Write `docs/core/09-cicd-release.md` for real: order, accounts, keys, what can fail.
7. Runbooks for: key loss, Apple certificate renewal, Worker deploy, ward change.
8. End-to-end tests in CI (package 9).

## Bold ideas (aimed at the four bets, no AI model inside R+)

| Bet | Idea | Why it is worth it |
|---|---|---|
| Zero-touch documents | **Export preflight.** Before the file is saved, check it: no sample text left, no missing anchor, no cut line. Show a short red list if a check fails. | Turns every silent document fault into a visible one. Row 1 would have been caught on day one. |
| Zero-touch documents | **Startup self-test.** At launch, fill each template with a fixed synthetic patient and compare with a known-good result. | A broken template is found by the app, not by a doctor at 6 am. No developer needed. |
| Safety net | **Rules as a table, each with its source.** Potassium trend, kidney function against dose, a pendiente with no owner. Each alert shows the rule and the reference. | A doctor can read, trust and switch off a rule. No model, no black box. |
| Safety net | **Nothing is lost.** Keep the last 5 versions of each note and list on the device. A "Lo que cambió al sincronizar" log with one-click restore (`18.15`, `18.24`). | Makes sync trusted even if a merge rule is wrong. Cheaper than perfect merge rules. |
| Whole ward in one pass | **Rounds mode.** `J`/`K` moves bed to bed. One key pastes labs. One key exports. The handoff list builds itself from what changed in the pass. | The north star (paste → labs → document) for 20 patients, hands on the keyboard. |
| Fits any service | **Service file** (item 2 above) plus **named template tags** (item 3). | Surgery or pediatrics can adopt R+ with no code. |
| Too much to learn | **A practice patient that stays**, and a first run with three real tasks: paste labs, see the trend, export the nota. Under 3 minutes. | The tour already does real work (`19.8`, keep it). The sample patient is purged on reset today (`19.7`). |
| Lab paste | **Lab names as data.** A table of lab names and aliases that a doctor can edit in Ajustes. An unknown row offers "this is the same as…". | The lab system will rename a test after the developer leaves. |

## Decisions that are still open

1. **Release accounts.** Three choices: (a) move the repo, the signing key, the Apple
   certificate and the Cloudflare account to service-owned accounts, with the release
   built by GitHub from a tag; (b) the owner keeps them and stays the release person;
   (c) freeze after one last stable release. With "nobody" as the most likely caretaker,
   (c) plus item 1 of the handover list is the only choice that needs no person.
   Only the owner can do the account transfers in (a).
2. **Row 10**: is a two-meal prandial insulin order real on the ward?
3. **Package 11** changes a recorded decision (text-only lab rows are not flagged).
4. **Which bugs to fix now.** Packages 1 and 2 are small, proven and not UI work.

## What the scan did not cover

- Deep reads of: `censo-build*.mjs`, `censo-labs-format*.mjs`, cultures and gasometry
  storage, the pendientes parser, team privilege flows, `clinical-scope/`, schema
  migrations, the sync Worker, help content, session lock, Windows against Mac.
- No scan ran the app. No finding about speed was measured. No screen was looked at.
- `packages/hf` and `packages/neumo` were out of scope.

## How the work was routed

- Jev triage of the brief: `rplus_product` (0.95).
- 20 `dev-haiku` scans, 1 `dev-haiku` merge. 340 findings: 39 P0, 155 P1, 132 P2, 14 ideas, as the agents labelled them. After the hand check, the real P0 count is far lower: see the two tables above.
- 9 Jev file screens on the P0 claims, 15 Jev scores on the packages.
- The owner answered 8 questions.
