# Nube patient list growth and «Paciente sin nombre» rows — plan

Status: PLAN ONLY, not approved. Owner picks pending: A2 or A3, B1 or B2, cleanup buckets.
Date: 2026-12-10. HEAD `d696b237`. Read-only study: no code changed. Owner picks before any build.
Paths are under `packages/core/`. Line numbers are for HEAD. No patient data was read: counts in this doc come from the owner's live check, examples are synthetic.

## 0. Summary

- **Growth.** At each month change, every device seeds the new month room from its **whole local list, archived patients included**. A device's local list gets smaller only by a delete. So each month room starts with every patient that any device ever held. A room transfer and an interconsulta copy each add a row that stays.
- **Nameless rows.** The admin «(sin nombre)» row is a room entry with no `fields.nombre`. The Worker makes such an entry when a field op (note, monitoreo, medReceta…) comes for a patient id that the room does not hold. The Worker does not check that the patient exists. Clients then show it as «PACIENTE SIN NOMBRE (n)».
- **Recommended** (Jev, section 3): A1 «the seed skips archived patients» + a discharge prompt (A2 or A3, owner picks) for growth. C1 «the Worker refuses field ops for a patient that the room does not hold» for the nameless rows. Owner picks for the room transfer (B1 or B2). Then the one-time cleanup in section 4.

## 1. Where rows are born

| Event | Where | What it does to the room |
|---|---|---|
| Patient create | `public/js/features/patients-modal-commit.mjs:226` → `public/js/features/cloud-sync/mutate-bridge.mjs:510` `enqueueCloudPatientAdmit` | Pushes `entries/{id}/fields` (+ `entries/{id}` with registro) to the active room, or to the patient's own sala room (`cloud-census-sala-push.mjs:160` `mirrorPatientCensusToOperationalSala`). One row. |
| Any save (bundle) | `mutate-bridge.mjs:299` `enqueueCloudBundleOps` → `cloud-census-collect.mjs:42` `scopePatientsForCloudPush` → `mutate-bridge.mjs:271` `pushCrossSalaBundleOps` | Pushes every local patient that this user may see. Patients of another sala go to that sala's room. Elevated users (admin) push **every** local patient. No filter on `archived`. |
| Month change | `mutate-bridge.mjs:387` `scheduleInitialCloudSeed` (once per room) → the same bundle | The new month room gets the device's whole local list, archived rows included. Each device adds what it holds, so the union of all devices carries over. |
| Room transfer | `cloud-census-sala-push.mjs:178` `markPatientMovedInSalaRoom`; heal: `:263` `markStaleRoomCopiesMoved` | The old room gets `fields` with the new sala. Code comment: "No delete". The old copy stays a live row. |
| Interconsulta / team of another sala | `cloud-census-sala-push.mjs:377` `partitionPatientEntriesByOperationalSala`, `:160` mirror | A full copy goes to the other sala's room. Same patient id in two rooms. |
| Pull-apply | `public/js/features/sync-apply/patient-entries.mjs:711` `addLanPatientFromEntry` → `:680` `createNewPatientShell` | A room entry that this device does not hold becomes a local patient. From then on, this device seeds it into every next month room. |
| Worker, unknown id | `cloud/sync-worker/src/lww.js:156` `setEntryField`, `:191` `setMergedEntryField` (`:337` path list) | A field op for an id that the room lacks pushes a bare `{ id, note }` (or monitoreo…) entry. No name, no registro. |

**Where a nameless row comes from:**

1. **Bare entry from a field op** (`lww.js:156`, `:191`). The client sends `entries/{id}/fields` only when the patient has a census clock (`mutate-bridge-ops.mjs:88` `pushCensusFieldsOp`). Monitoreo and eventualidades always go (`:105`). The bundle sets missing clocks first (`mutate-bridge.mjs:231` `ensureLiveCensusClocks`), but the mirror path (`cloud-census-sala-push.mjs:137`) does not. Older app versions and the phone pages (monitoreo) can send a field op to a room that lacks the patient too.
2. **Empty name saved.** `patients-modal-commit.mjs:304` saves «PACIENTE SIN NOMBRE (n)». That is a name string, so the admin banner does **not** count it. It shows as a named row.
3. **Placeholder from a bare entry.** `patient-entries.mjs:685` turns a bare entry into a local «PACIENTE SIN NOMBRE (n)» patient. Its clock is the floor (`:675`), so it does not overwrite a real name. But it now lives in the local list, so the next seed sends it to the next room.
4. **Copy made before the name synced.** This is case 1. The note or vitals op got to a room before the `fields` op. Example: a mirror of a patient with no census clock.

The admin view reads `fields.nombre` as plain text (`panel-admin-html.mjs:253`). The name is never encrypted (`cloud-sync-crypto-wire.mjs` header). So a key problem is **not** the cause.

**Are the nameless rows the same as the duplicate copies?** Partly. That is a guess from the code, not checked on data. A bare entry has the id of a real patient whose identity is in another room or an older room. So it is a copy without its name. The admin cannot archive it today: `panel-admin-actions.mjs:252` `archiveOneNetworkPatient` throws «No se encontró el paciente en esa sala.» when the entry has no `fields`. **To confirm** (counts only, admin session): for each «(sin nombre)» row, does the entry have a `fields` key at all? Does the same id have a name in another current room? Does it have a registro?

## 2. Discharge signals in the code

| Signal | Where | Safe to act on? |
|---|---|---|
| Archive flag (user) | `public/js/features/patients.mjs:181` `togglePatientArchived`; admin bulk archive `panel-admin-actions.mjs:252` | Yes. This is a person's decision, and it can be undone. Today nobody uses it after discharge. |
| Delete (tombstone) | `mutate-bridge.mjs:531`, Worker `lww.js` | Yes, but it cannot be undone (only `readmit`). Do not use it for discharge. |
| Last team edit | `panel-admin-html.mjs:190` `lastTeamActivity` → admin «Inactivo (7+ días)» | **No.** Owner check: 27 of 29 such patients were still in hospital. |
| Last lab set | admin `lastLabAt`, `staleLabs` (`panel-admin-html.mjs:234`, 7 days) | Alone, no. It is stronger together with no edit, but nobody has measured it. |
| Hospital census import | none | The code has no import of the hospital's census. |
| SOME paste | lab paste only (sets `lastLabAt`) | It shows that a patient is in the hospital. It never says that a patient left. |
| «egresos» in Estado actual | `features/estado-actual-parser.mjs` | Fluid output, not discharge. Do not use. |

Conclusion: R+ has **no** signal that shows a discharge. The best signal is «no team edit **and** no new lab set for N days». Use it only to **ask** or to **archive with undo**. Never use it to delete.

## 3. Approaches

Jev calls (state file: code facts from this doc; labels built from the code):
- Growth, first piece: `seed_skips_archived` 0.68, `auto_archive` 0.24, `suggest_archive` 0.08 (confidence 0.52).
- Growth, second piece: `suggest_alta_chip` 0.58, `auto_archive_with_undo` 0.41, `admin_bulk_only` 0.01 (confidence 0.37, **below 0.5: owner decides**).
- Room transfer: `tombstone_old_copy` 0.50, `archive_old_copy` 0.43, `admin_hides_moved_copies` 0.07 (confidence 0.25, **below 0.5: owner decides**).
- Nameless: `worker_refuses_field_op_for_unknown_patient` 0.85, `client_always_sends_fields` 0.08, `pull_skips_headless_shells` 0.07 (confidence 0.77).

### Problem A — the list grows every month

| | A1 Seed skips archived (**recommended, first piece**) | A2 «¿Alta?» prompt | A3 Auto-archive with undo |
|---|---|---|---|
| What changes | `scopePatientsForCloudPush` (`cloud-census-collect.mjs:42`) leaves out `archived` patients on the month seed. Unarchive pushes the patient again, because its fields carry the new clock. | A patient with no team edit **and** no new lab set for 10 days shows a «¿Alta?» chip. One tap archives. | The same rule archives the patient by itself. A list «Archivados por inactividad» has «Deshacer». |
| User sees | Nothing new. | New chip (needs a board). | Patients move to Archivados by themselves. New list (needs a board). |
| Automatic | Yes. | No: a person taps. | Yes. |
| Undo | Unarchive. | Unarchive. | «Deshacer» / unarchive. |
| Risk of hiding a live patient | None: only rows a person archived. | Low: a person decides. | Medium: the rule is not proven. Live patients with no labs for 10 days get hidden. |
| Worker / schema | No / no. | No / no. | No / no. |
| Deploy | App release. | App release. | App release. |
| v8.6.2 desktops | They still seed archived rows until they update. The effect grows as devices update. | No effect. | No effect. |
| iOS / phone pages | Fewer rows in the room. No change needed. | None. | Fewer rows. |
| Size | S | M | M |

Why A1 first: it is the root of "for ever". It is small, and it hides nothing that a person did not archive. **But it does almost nothing alone, because nobody archives.** So it needs A2 or A3. Jev leans to A2 (0.58), but below the 0.5 confidence bar. Owner picks A2 (safe, needs taps) or A3 (no taps, can hide a live patient for a day).

### Problem B — a room transfer leaves the old copy

| | B1 Archive the old copy on a move | B2 Tombstone the old copy on a move | B3 Admin hides moved copies |
|---|---|---|---|
| What changes | `markPatientMovedInSalaRoom` (`cloud-census-sala-push.mjs:178`) also sets `archived: true` in the fields it already pushes to the old room. | It pushes `tombstones/{id}` to the old room. This is the op family of the existing «Eliminar de esta sala». | The admin count and the Red tab skip rows whose `fields.sala` is not the room's sala. |
| User sees | Old copy goes to Archivados in that sala. | Old copy is gone from that sala. | Only the admin view changes. |
| Undo | Yes: unarchive. | Only with an undo marked `readmit`. | Not needed. |
| Risk of hiding a live patient | Low: the patient is live in the new room. A wrong move can be undone. | Higher: a wrong move deletes in the old room, and the old room's later notes are refused. | None. |
| Worker / schema | No / no. | No / no. | No / no. |
| Deploy | App release. | App release. | App release. |
| v8.6.2 / iOS | Old desktops still leave live copies. iOS: none. | Same. | Same. |
| Size | S | S | S |

Owner decides. Jev split 0.50 / 0.43 (confidence 0.25). The owner rule "archive can be undone, delete cannot" points to **B1**, so I would go with B1. With A1, an archived old copy also stops going to the next month's room.

### Problem C — nameless rows

| | C1 Worker refuses field ops for a patient the room lacks (**recommended**) | C2 Client always sends `fields` with any entry op | C3 Pull does not make shells from bare entries |
|---|---|---|---|
| What changes | `lww.js:156` / `:191`: no entry and no identity op for that id in the same push → reject with reason `no_patient`. Do not push a bare entry. The admin diagnostics show the reason. | `pushCensusFieldsOp` stamps a census clock when it is missing (like `ensureLiveCensusClocks`), on every path that sends entry ops (mirror included). | `createNewPatientShell` (`patient-entries.mjs:680`) waits until the entry has `fields`. |
| User sees | Nothing. A rare «rechazada: sin paciente» line in Diagnóstico Nube. | Nothing. | Fewer «PACIENTE SIN NOMBRE (n)» rows on desktops. |
| Automatic | Yes. | Yes. | Yes. |
| Undo | Not needed. The op stays on the device that sent it. | Not needed. | Not needed. |
| Risk | Low. A note for a patient that is not yet in that room is not stored there, but it stays on the device. A later bundle sends `fields` first and then the note. | Low. But old clients and the phone pages are not fixed. | It does not stop the room from growing. It only hides the result on updated desktops. |
| Worker / schema | **Yes, Worker** / no schema. | No / no. | No / no. |
| Deploy | Sync Worker deploy. | App release. | App release. |
| v8.6.2 desktops | Fixed for them too: the server refuses. | Not fixed. | Not fixed. |
| iOS / phone pages | Fixed: a vitals push for a patient that is not in the room is refused, not stored as a bare entry. | Not fixed. | Not fixed. |
| Size | S (a check in two functions + tests) | S | S |

Why C1: it is the one place that all clients go through (old desktops, phones). Jev gives 0.85. C2 is a cheap extra but not needed for the fix.

## 4. One-time cleanup of the rows that exist now

Rule: **archive, never delete**. Dry-run first. Owner confirms. Counts only in any report.

1. **Dry-run list** in the admin Red tab, no push. Put each current-room row in one bucket:
   - (a) bare entry with no `fields`, and the same id has a name in another current room;
   - (b) bare entry with no `fields`, with no named twin;
   - (c) moved copy: `fields.sala` is not this room's sala;
   - (d) the same registro in more than one room: keep the row in the patient's own sala room, list the others;
   - (e) live and named, with no team edit **and** no new lab set for 14+ days.
   Show the count of each bucket to the owner. The admin opens the rows on screen. Nothing leaves the Mac.
2. **Owner confirms** each bucket by its own choice: (a), (c) and (d) archive; (b) archive or leave; (e) the owner and the team look row by row.
3. **Run** archive per row with the existing `archiveOneNetworkPatient` (overload retry is already there). One code change is needed first: it throws when `fields` is missing (`panel-admin-actions.mjs:252`). For buckets (a) and (b), it must push `{ archived: true }` alone.
4. **Undo**: the same tool with `archived: false`, from the dry-run list that was saved (ids only, kept on the admin Mac).
5. **Do it after A1 and C1 ship.** If not, the next month seed and the old clients make the rows again.

Until then, the admin can do (c), (d) and (e) by hand today: Red tab, select, «Archivar». The «(sin nombre)» search already exists (`panel-admin-actions.mjs:94`).

## 5. What the user sees (needs a design board before code)

- **A2** «¿Alta?» chip: board needed (sala list and card).
- **A3** «Archivados por inactividad» list with «Deshacer»: board needed.
- **Cleanup dry-run** buckets in the Red tab (section 4 step 1): board needed.
- **B1**: no new screen. The old copy shows in Archivados, which already exists. Board not needed.
- **A1, C1, C2, C3**: nothing new on screen. Only C1 adds a reason text in Diagnóstico Nube.

## 6. Order and deploy

1. C1 (Worker) + A1 + B1 (app). Worker: add a row to `docs/core/25-pending-deploys.md` when it is built.
2. A2 or A3, after the board pick.
3. Cleanup (section 4), after 1 is live on most desktops.
4. Before the 2027-01-01 month change if possible. If not, at least the deploy of row 1e (month rooms keep the deletes).

## 7. What I could not check

- How many of the 39 nameless rows are bare entries versus `fields` with an empty name. How many have a named twin. The check in section 1 answers it.
- If «no edit and no lab for N days» predicts a discharge. No data was read. Measure it on the dry-run (bucket e) before A3.
- How the parked `countPeople` change (`panel-admin-data.mjs`, other session) counts bare entries. It counts distinct registros, and a bare entry has no registro.
- What the iOS app does today. I only read the phone web pages, and only in the code.
- That the bundle always puts `fields` before field ops in the same push. I read it in `mapPatientEntryToCloudBundleOps` (`mutate-bridge-ops.mjs:270`), but not for chunked pushes that are larger than `MAX_OPS_PER_CHUNK`. C1 must allow an identity op that came in an earlier chunk of the same drain. If not, a note can be refused. Test this when C1 is built.
