# Nube edit clock for Manejo, VPO, listado and perfil (claim 18.1)

Date: 2026-12-08. Status: built, committed in `4acc6301`. Scan claim 18.1 in
`docs/core/23-pain-point-scan-2026-12-07-catalog.md`.

## The problem

Four kinds of documents had no time of the real edit:

- `medReceta` (Manejo)
- `medPharmProfile` (perfil farmacológico)
- `vpo`
- `listadoProblemas` (listado de problemas)

The Nube push stamped them with "now" (the push time). A pull replaced the local copy
with the room copy whatever its age. So an old copy could beat a newer one, both ways.

## The design

1. **New key `editedAt`** inside each of the four documents: the time of the real edit.
   `updatedAt` is not touched, because 8.6.2 clients push with `updatedAt` when it is there.
2. **One shared stamp point**: `stampArtifactEditClocks()` in `public/js/app-state.mjs`.
   It stamps `editedAt` only when the content fingerprint changed (the clock and the perfil
   paste draft are left out of the fingerprint). It runs:
   - before every save snapshot (`getClinicalPersistSnapshot`, so within 400 ms of an edit,
     online or offline), and
   - before the push builds ops for a patient (`pushClocklessEntryOps` in
     `features/cloud-sync/mutate-bridge-ops.mjs`), for an edit that is pushed before the save.
   There are 10+ write sites (receta 1, perfil 5, listado 4, VPO edited in place in many
   places). None of them needs a change, and a new write site cannot forget the stamp.
3. **Rule: `editedAt` changes only when a person changes the content on this device.**
   Restore, import, sync apply, migration, a load from storage, and a save with equal content
   keep the stored value. The stamp compares with a **baseline**: a map of "content last
   stamped, loaded or applied". It is set by:
   - boot load: `initAppState()` (`resetEditClockBaseline`);
   - restore: `replaceAppStateFromBackupData(data, { fromBackup: true })`;
   - sync apply: `noteArtifactBaseline` in `features/sync-apply/patient-entries.mjs`;
   - patient import: `copyImportClinicalData` in `features/platform/import-backup/import-core.mjs`;
   - changes the app makes on open, through `keepEditClock(field, patientId, change)` in
     `app-state.mjs`: the listado default doc and date refresh (`ensureListadoForActive` in
     `features/expediente/expediente-listado.mjs`) and the VPO default doc and normalizing
     (`ensureLiveVpoState` in `features/vpo-panel.mjs`). If the doc held a person's edit not
     stamped yet, `keepEditClock` leaves the baseline, so that edit still gets its stamp.
   Boot migrations do not touch these four kinds. The perfil month merge
   (`onRecetaMergedToProfile`) runs only after a person pastes a receta, so it is an edit.
4. **Clock source**: `cloudSyncNowIso()`, the device clock corrected by the Worker's `Date`
   header. Each new stamp is strictly later than the one before.
5. **Push**: the op clock for these four docs is `editedAt` (`mutate-bridge-ops.mjs`).
   A doc with no `editedAt` is sent with the floor clock `2000-01-01T00:00:00.000Z`: it fills
   an empty room slot but loses to any room copy. The push never writes `editedAt`, not even
   as a fallback: the doc in memory and on disk is not changed.
6. **Pull carries the room clock**: `features/cloud-sync/pull-apply-state.mjs` copies the op
   clock (ops pull) or the `entityVersions` clock (whole-room pull) into `entry.roomClocks`.
7. **Apply rule** (`keepLocalArtifact` in `patient-entries.mjs`):
   - Local has `editedAt`, room clock known: room clock newer → room copy wins. Same or
     older → keep local and push it again.
   - Local has `editedAt`, no room clock (not a Nube pull): the incoming `editedAt` decides.
     The same `editedAt` with other content is an edit from an 8.6.2 client → it wins.
   - Before the compare, `stampArtifactEditClocks(patientId)` runs, so a person's edit made
     less than 400 ms ago (save not run yet) gets its clock and is compared by it.
   - Local has no `editedAt`: no person edited it here since the update (old data or a
     restored copy). The room copy wins, as the Worker does with the floor-clock push.
   - A null from the room (a clear) follows the same rule: an older clear does not delete a
     newer local doc.
8. **Trace**: when a room copy replaces a local edit that was not sent, the app writes a
   `console.warn` and a cloud sync trace `artifact-local-edit-replaced` (path, both clocks).

The Worker (`cloud/sync-worker`) needs **no change**. It already keeps the op with the newer
`updatedAt` per path (`lww.js` `isNewerVersion`). The app can ship alone.

## Mixed versions (8.6.2 and fixed clients in one room)

| Case | What happens |
|------|--------------|
| Fixed edits, 8.6.2 receives | 8.6.2 replaces its copy when the content differs (as today). It keeps the `editedAt` key but ignores it. |
| 8.6.2 edits, fixed receives | 8.6.2 pushes with the push time. The room clock is newer than the fixed client's `editedAt` → the fixed client takes it. Not dropped. |
| 8.6.2 edits a doc that carries `editedAt` | The copied `editedAt` stays in the doc. The op clock is the push time, so the Worker accepts it. A fixed client without a room clock sees "same `editedAt`, other content" and takes it. |
| Both edit at the same time | Last edit time wins (fixed) against last push time (8.6.2). An 8.6.2 edit pushed a few seconds after a fixed edit wins, as with any last-write-wins. |
| Old data with no `editedAt` | Pushed at the floor clock, so it never beats a room copy; a pull replaces it. The first edit after the update stamps it. Limit: an 8.6.2 edit left unsent across the update has no `editedAt` and loses to the room copy (a trace is written). |

## Clock wrong by hours

The stamp uses the device clock corrected by the Worker's `Date` header. An edit made before
the first answer from the Worker in that session uses the raw device clock.

- Clock ahead: that device's edits win against real later edits until real time passes its
  stamp. The other devices' edits that it beats are replaced, each with a trace
  (`artifact-local-edit-replaced`).
- Clock behind: that device's edits lose against older edits. If its edit was not sent, the
  trace is written on that device.

Notes and indicaciones (`updatedAt`) behave the same way today.

## Safe restore (fix 7, built 2026-12-08, owner: "Yes, add it")

**The fault:** after a restore of older data, the device pushed the old Manejo / perfil / VPO /
listado stamped "now" over newer room data. And the pull cursor stayed high, so it never
pulled the newer room data again.

**One shared function:** `prepareSyncAfterRestore()` in `public/js/app-state.mjs`.
It only sets the pull cursor to 0 (`setCloudSyncRevision(0)`): the next sync pulls the whole
room, so every newer room copy comes back. It writes nothing into the restored docs. Restored
docs keep the `editedAt` they were stored with; a doc with none is pushed at the floor clock.
`replaceAppStateFromBackupData(data, { fromBackup: true })` (used by
`persistFullBackupPayload`) resets the baseline, so restored docs are not stamped as new
edits. Undo calls it without the option: an undo is a person's edit.

Callers today: `features/platform/import-backup/import-handlers.mjs` (JSON «Restaurar…»,
after `persistFullBackupPayload`) and `preimport.mjs` («Restaurar esa copia…»), both before
the reload.

**Encrypted DB copy restore** (`dbManager.restoreDailyBackup(name)` in main, then the renderer
reloads): import `prepareSyncAfterRestore` from `public/js/app-state.mjs` and call it in the
renderer when main says the swap worked, before the reload. Calling it on the first start
after the swap also works: it only resets the cursor. The IndexedDB fingerprint index and the
localStorage cursor still hold values from before the restore. That is safe: the index only
skips sending a doc equal to the last sent copy, and old docs carry old or floor clocks, so
the Worker rejects them and the next pull replaces them.

**Order:** pull first is not needed for safety. Every old doc carries an old clock, so the
Worker rejects it if it is pushed before the pull, and the pull then replaces it:

- restored doc with no `editedAt` → floor clock → loses to any room copy;
- restored doc with an older `editedAt` → loses to the newer room copy;
- restored doc with a newer `editedAt` (edited before the backup, never sent) → wins, is
  kept on the pull and pushed;
- notes / indicaciones carry `updatedAt` (same rule); census fields carry `lanUpdatedAt`;
  monitoreo and labs merge by row.

Limit: a restored doc from before the fix (no `editedAt`) that was really a newer edit never
sent is treated as old and loses. Nothing tells its age.

**Pending outbox:** kept, both the rows pending before the restore and (for a DB copy) the
rows inside the restored DB. Each row carries the clock of its own edit, not "now", so the
Worker takes only the rows still newer than the room. The echo guard drops a row already
sent. So no pending edit is lost, and no old edit is sent again as new.

**8.6.2 clients in the same room:** they see nothing special. During the restore, the fixed
device sends nothing that beats their newer copies (old clocks are rejected). After it, they
get only edits that are really newer. A doc that the room never had is sent with the floor
clock and they apply it as usual.

**Worker:** no change. The app can ship alone.

**Tests:** `public/js/features/cloud-sync/restore-push-hazard.scan-claims.test.mjs`
(p1-data-safety's 5 restore tests, now real, plus 11): the four kinds after a DB restore, the
JSON path, cursor to 0, pull first, a newer restored doc wins, restore offline then online, no
room, restore twice, the floor-clock push per kind (op clock is the floor, the doc is not
changed), a restored doc keeps its stored `editedAt`. The `backup-restore` tour checks that an
export after restore and after a restart equals the original, `editedAt` included.

## Tests

`public/js/features/sync-apply/patient-entries-scan-claims.test.mjs`, describe
"18.1 edit clock": stamp only on change, push sends the edit time, (a) two fixed clients in
both orders, (b) fixed next to 8.6.2, (c) docs with and without `editedAt`, (d) clock wrong
by hours with a trace, (e) older copy, older clear and partial payload never blank newer text;
and one test per non-edit path: load and equal-content save, listado/VPO open, a person edit
before the open still stamped, patient import, undo vs restore.
