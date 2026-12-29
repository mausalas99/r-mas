# 29 — clinicalOps stale-copy guard (contract)

Status: DEPLOYED 2026-12-10 (times UTC-6): stale guard 13:21, unsealed merge fix 14:12, unsealed no-op 14:20. Desktop retry and renderer fold fix are in the desktop code since `28ad6faf` (2026-12-11). iOS retry: owner's iOS session. Team-doc key gate («Mixed versions» below): **LIVE since 2026-12-11 12:45:** sync Worker and R+ Móvil deployed by the owner from `7cd2dd8a`; desktops get the client part with the next app release.

## Problem

`clinicalOps` (teams, clinical_users, team_membership, removals, rejoins,
patient_team_assignment) is one sealed blob per room. The Worker cannot read
it, so `lww.js` replaces the whole value on each push. A device that pushes a
copy built on an old pull erases newer rows. Proven 2026-12-10 in one «Torre HU» room: the owner's rejoin rows vanished.

## Rule (Worker)

1. After the Worker applies an encrypted `clinicalOps` op, it writes the new
   room revision to `clinicalOpsRevision` in the room's core state (the
   Worker-sealed `room_state` row, next to `entityVersions`). No D1 column, no
   new `schema/*.sql` file.
2. A push with an op on path `clinicalOps` whose value is an encrypted
   envelope (`value.enc === 1`) and `baseRevision < clinicalOpsRevision` is
   not applied. The op goes into `rejected` with reason `stale_clinicalOps`.
   The response has `needPull: true`. Other ops in the same push are applied
   as usual. A push with only this op commits nothing (`noop: true`).
3. Plaintext `clinicalOps` (legacy, merged row-by-row by the Worker) is not
   guarded.
4. A room with no `clinicalOpsRevision` yet (every room before the deploy,
   every new month room) accepts the first push.

## Wire

Push request (unchanged): `{ clientMutationId, baseRevision, ops }`.
`baseRevision` must be the room revision of the pull the pushed copy was
merged from. A missing `baseRevision` counts as 0.

Push response on a stale copy:

```json
{
  "revision": 812,
  "applied": [],
  "rejected": [{ "op": { "path": "clinicalOps", "...": "..." }, "reason": "stale_clinicalOps" }],
  "needPull": true,
  "noop": true
}
```

Light pull `GET /sync/:room/pull?scope=clinicalOps` (unchanged):
`{ revision, scope: "clinicalOps", state: { clinicalOps } }`. The auth row
and the core row come from one D1 batch, so `revision` is a safe
`baseRevision` for a push of a copy merged from that `clinicalOps`.

Full snapshot pulls may now carry a top-level number `state.clinicalOpsRevision`.
Clients must ignore it.

## Client retry (desktop, iOS)

On `rejected[].reason === "stale_clinicalOps"`:

1. Pull the room copy (light pull, `since=0`).
2. Merge it into the local copy (never replace).
3. Push the union once more, with the pull's `revision` as `baseRevision`.
4. A second reject: stop, keep local rows, try again on the next sync.

Keep the guard "never push over a failed pull".

## Kill switch

Worker var `CLINICAL_OPS_STALE_GUARD` in `cloud/sync-worker/wrangler.toml`
`[vars]`. The guard runs only when it is `"1"`. Set `"0"` (dashboard var or
toml + deploy) to turn it off at once. With the guard off, the Worker still
writes `clinicalOpsRevision`, so turning it on again is safe.

## What an old client sees

Desktop `v8.6.2`: every team push pulls the full room copy first and uses that
pull's revision, so a reject needs a peer push inside that window. One path
differs: the repush after a census pull (`repushClinicalOpsIfRoomLacksLocal`
from `pull-apply.mjs`) uses the sala cursor, which the census pull does not
move, so that repush can be rejected even when its copy is current.
On reject, `pushCloudOpsDirect` logs a Conexión diagnostic
("1 operación(es) rechazada(s) por stale_clinicalOps") and returns ok. There
is no retry. The change stays in the local database and reaches the room on
the next full team sync (app connect, next team action, next light pull that
finds rows the room lacks). New plain memberships and `clinical_users` rows
are not in the repush check, so they wait for the next team sync.

## Unsealed path (plain `clinicalOps`)

A room with no room key (the phone writes plain rows, and so do desktops in
that room) sends `clinicalOps` as a plain object, not an `{enc, iv, ct}`
envelope. The stale guard above does not apply to it. The Worker merges each
plain push into the stored doc (`cloud/sync-worker/src/clinical-ops-lww.js`,
`mergeClinicalOpsLww`) instead of replacing it:

| List | Worker rule |
|------|-------------|
| `team_membership_removals`, `team_membership_rejoins` | One row per (team, user). The newest stamp (`removed_at` / `joined_at`) wins; incoming wins a tie. |
| `team_membership` | Union per (team, user); the newer cycle letter (`cycle_set_at`) wins. Never removed: leaves are tombstones. |
| `patient_team_assignment` | Union per (patient, team, `effective_at`). |
| `teams`, `clinical_users` | Per id, the incoming row replaces the stored one. |
| Every other key (`teams_archived`, `clinical_users_deleted`, `active_guardias`, `team_guardia_today`, `rotation_cycles`, `active_guardias_resolved`, `rotationNuevaAt`, …) | Taken whole from the incoming push. |

Membership is "removal minus a newer rejoin": a client counts a user out of a
team when the newest `removed_at` for that pair is later than the newest
`joined_at`. The Worker does not delete a leave when a rejoin is newer; it
keeps the newest of each, and clients compare them.

The same newest-stamp rule runs in three places, which must agree:
the Worker (`clinical-ops-lww.js`), the desktop merge
(`lib/db/clinical-ops-sync-merge-utils.mjs`, `mergeMembershipPairRows`) and the
renderer pull fold (`public/js/features/cloud-sync/pull-apply-state.mjs`,
`mergeClinicalOpsFold`). Stamps compare as text. Every writer uses UTC ISO with
milliseconds and `Z` (desktop `toISOString`, iOS `ISO8601DateFormatter` with
fractional seconds), so text order is time order.

### Fixed 2026-12-10

Before the fix, the Worker and the renderer fold kept the FIRST stamp ever
stored per (team, user). One leave on 1 Dec beat every later rejoin, so the
phone kept reading the owner as out of his team. Two desktops each held a newer
stamp the room never took, so each saw "room lacks my rows" and re-sent its
whole doc once a minute (about 2,880 pushes of ~108 KB a day for one room).
The Worker fix went live 2026-12-10 14:12 (UTC-6). Rooms heal on the next push
that carries a newer stamp; no data repair. The renderer fold fix ships with
the next desktop release.

### No-op for an unchanged plain push (2026-12-10 14:20)

The merge fix alone did not stop the push loop: a v8.6.2 desktop compares its
export with the PEER's raw pushed doc (main pull fold), not with the Worker's
merged doc, and each desktop prunes a row the other holds. So each raw doc
always "lacks" a row and both desktops kept re-sending.

`lww.js` (`clinicalOpsPushChangesNothing`): a plain `clinicalOps` op whose merge
leaves the stored doc's content unchanged is neither applied nor rejected. With
nothing else applied, the push answers `noop: true`: no new revision, no
`mutations` row, no broadcast, so no peer pulls and re-pushes. The compare
ignores `exportedAt` (the sender's clock) and list order (each list is a set of
rows). Every other key counts: a real change to a whole list or a user row is
applied. Sealed docs are never compared. Confirmed live: the last loop push
was 14:20:54 (rev 54965).
The compare also ignores a user's `created_at` in `clinical_users`: each desktop stamps it with its own clock, so without this two desktops never matched and the no-op never fired (2026-12-11, doc 25 row 1p).

### Open faults (known, not fixed)

1. `teams` and `clinical_users`: the incoming row wins with no stamp. The
   desktop picks a team row by `updated_at`, so a push built on an old copy can
   roll a team row (name, sala, archive mark) back on the Worker.
2. Whole lists from the incoming push: a push built on an old copy can drop
   `teams_archived` marks, `clinical_users_deleted` ids or guardia rows that a
   newer push had stored.

Both need a per-row stamp rule like the membership lists. Not changed yet.

## Mixed versions: sealed team doc, keyless writer (2026-12-11)

Rule: once the stored `clinicalOps` is sealed (`enc: 1`), the Worker refuses a push that carries a plain `clinicalOps` (or a plain `null`) in full: 409 `room_key_required`, nothing written, no revision, no sidecar row. Before this, the merge kept `enc/iv/ct` and hid the plain rows from every keyed device (IM room, 2026-12-11).
The client never resends the refused ops: they were built without the sealed rows, and a sealed team list replaces the room copy whole. `api.push` only loads the key (active room, join code from the room meta; a code that fails is not tried again this session). The sala team push then pulls since 0, merges and pushes the union once, like a stale copy, and only when the pulled list opened and merged. A team op queued in the outbox is dropped on that 409 (patient ops in the row stay queued): resent later, sealed, with a fresh base revision, it would pass the stale guard and replace the list whole. Once the key is held, the flush pulls the room's team list (`scope=clinicalOps`), merges it and exports again (`reexportClinicalOpsOnceKeyed`). With no key, nothing goes out and the error line says to restart R+.
Apple apps on the shared `NubeAPI` (R+ iOS, RPlusMac, HF, Neumo, widget) send `X-Client-Kind: ios`; below build `MIN_IOS_BUILD_SEALED_TEAM_DOC` (4) a plain team list gets 426 `update_required` instead (older builds drop a 409 row). This is a safety net: no old Apple build can send a plain or null `clinicalOps` into a sealed doc (only `teamWrite` builds it; keyless returns before any push, keyed sends sealed). Team writes are direct, not queued: a 426 shows its message and patient rows keep flowing. Only `/mutations`; a pull is never refused.
A plain doc in a keyed room still merges as before; patient, lab, todo and settings paths have no gate.
Open: a push to ANOTHER sala's sealed team doc stays refused until that room is opened on the device (only the active room's key is loaded); the other salas still push.
