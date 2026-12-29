# 33 — Admin PIN on the Nube server (plan)

Status: BUILT (`828c0a16`) and LIVE since 2026-12-11. Text below is the plan of that day, reviewed (senior-dev: build with changes). Ships in THIS
release and blocks it. Owner: "pin to the server, modifiable from the app, but you
need the pin to change it". U1 (Worker) builds against the Contract below. U2/U3
(`lib/**`, `public/js/**`) build against the same text at the same time.

## Contract (fixed; any change is announced to U2/U3 first)

Base `/api/sync/v1/admin-pin` (prefix in `src/routes.js`). Every route needs
`Authorization: Bearer <Nube session token>`. JSON in, JSON out. Errors use the
existing shape `{ "error": "<code>", "message": "<texto>" }` (`src/errors.js:36-41`).

PIN text: `String(pin ?? '').trim()`, 6 to 64 characters. Main trims the same way
before it sends.

| Method + path | Request | 200 answer |
|---|---|---|
| `GET /status` | — | `{ "set": bool, "version": int\|null, "updatedAt": iso\|null }` |
| `POST /verify` | `{ "pin" }` | `{ "ok": true }` or `{ "ok": false }` (a wrong PIN is 200 `ok:false`, counted) |
| `POST /set-first` | `{ "pin" }` | `{ "ok": true, "version": 1 }` |
| `POST /change` | `{ "current", "next" }` | `{ "ok": true, "version": int }` |

Errors (all routes unless noted):

| Status | `error` | `message` | When |
|---|---|---|---|
| 403 | `auth_required` | «Inicia sesión en Nube.» | no or expired session |
| 403 | `forbidden` | «Cuenta desactivada.» | `users.disabled != 0` |
| 403 | `pending_approval` | «Tu acceso a la sala espera aprobación.» | `approval_status != 'approved'` (`src/sala-requests.js:59-64`) |
| 400 | `invalid_request` | «El PIN debe tener de 6 a 64 caracteres.» | verify, set-first, change (`next`) |
| 409 | `conflict` | «Falta crear el PIN del servicio.» | verify, change: no PIN row |
| 403 | `forbidden` | «Solo una cuenta Nube con rol admin puede crear el PIN.» | set-first: role not in `ADMIN_ROLES` (`src/admin-roles.js:2`) |
| 409 | `conflict` | «El PIN del servicio ya existe.» | set-first: row exists |
| 403 | `forbidden` | «PIN actual incorrecto.» | change: wrong `current` (counted) |
| 409 | `conflict` | «El PIN cambió en otra computadora. Intenta de nuevo.» | change: version race |
| 429 | `rate_limited` | «Demasiados intentos. Espera 15 minutos.» | 5 wrong tries for this user in 15 min; header `Retry-After` in seconds |

`X-Admin-Pin` header: `PUT /api/sync/v1/admin/service-config` (`src/admin.js:657`)
keeps its admin check. Once an `admin_pin` row exists, it ALSO needs
`X-Admin-Pin: <pin>`, checked by the same helper and the same counter. Missing or
wrong → 403 `forbidden` «PIN de administrador incorrecto.», or 429 as above. With no
row, it is unchanged. `GET` is unchanged. A wrong-PIN count needs a session user:
admin key only, with no session → 403 `forbidden` «Inicia sesión en Nube para usar el PIN.»

Status is not counted and writes no event row.

## Today (checked in the code)

- Local scrypt hash in `app_meta` per computer (`lib/admin-access-code.mjs:13,18-20,68`).
  Tries: in memory, per app run (`:14-15,34`). First PIN: anyone while no local
  `is_program_admin = 1` (`:48-55`).
- Gates: promotion to program admin (`lib/db/clinical-access-users.mjs:314-323`), IPCs
  `db:admin-code-*` (`lib/db/ipc-handlers-register-profile.mjs:56-77`), Servicio save
  (`lib/db/ipc-handlers-register-service.mjs:26`, no check while no PIN is set).
- `is_program_admin` is synced: export `lib/db/clinical-ops-sync-export.mjs:50,198`;
  the Worker merge takes incoming `clinical_users` (`src/clinical-ops-lww.js:112`);
  desktops write it (`lib/db/clinical-ops-sync-merge-users.mjs:45,70,114`).
- Rank `Admin` elevates like the flag (`lib/db/clinical-access-teams-query.mjs:135`,
  `clinical-access-teams-core.mjs:134`, `clinical-access-users.mjs:354-360`).
- Session lookup does not filter disabled or unapproved users (`src/session.js:42-51`).
- CORRECTION to review item 3: `packages/im/main.js:64` reads `R_PLUS_CLOUD_SYNC_URL`
  only for the UI-test boot guard. Main has NO built-in Nube URL today. The default
  lives in the renderer (`public/js/features/cloud-sync/settings.mjs:4`). U2 must add
  the default to main (one constant) plus the env override.

## 1. Server (U1, `cloud/sync-worker/**`)

- Migration `schema/018-admin-pin.sql`:
  - `admin_pin (id INTEGER PRIMARY KEY CHECK (id = 1), salt, hash, iterations, version, set_by, updated_at)`.
  - `admin_pin_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at, user_id, action, ok)`.
    `ok`: 1 good, 0 wrong PIN (counted), 2 refused or blocked (not counted).
    Index `(user_id, at)`.
- Hash: PBKDF2-SHA256, 100 000 iterations, `hashPassword`/`verifyPassword`
  (`src/password.js:43,75`). Always pass the stored iteration count (the default is
  the legacy 50k, `:75`). 100k is the Workers WebCrypto cap (`password.js:1-6`).
  CPU: `wrangler.toml:7` `cpu_ms = 30_000`.
- Lockout, per session user only, no global limit: write the event row (`ok = 0`)
  BEFORE the count. Count `ok = 0` rows for that user in the last 15 min with an id
  after their last good PIN try (`ok = 1` on verify, change or service_config; ids,
  since two rows can share a ms). set_first and blocked rows never reset it. Over 5 → mark the row `ok = 2`, answer 429. Good PIN → mark it `ok = 1`.
  Parallel tries each count themselves, so at most 5 get a real answer.
- First PIN: plain `INSERT ... VALUES (1, ...)`; a conflict → 409. Never an upsert.
  Change: `UPDATE ... WHERE id = 1 AND version = ?`; not exactly 1 row changed → 409.
- Routes: own branch `/admin-pin` in `src/routes.js` (next to `/admin`, `:76-79`),
  handler `src/admin-pin.js`.
- Purge: `src/cron-purge.mjs` deletes events older than 30 days.
- Log: event rows + one `console.log` line (action, user id, ok). Never the PIN,
  salt or hash.

## 2. Client (U2 `lib/**`, U3 `public/js/**`)

- Main does the check. A new `lib/admin-pin-server.mjs` posts to the Worker. The
  token may come in the IPC payload. The base URL NEVER comes from the payload: only
  main's built-in default or `R_PLUS_CLOUD_SYNC_URL`.
- Mode, decided in main: a one-way `admin_pin_server = 1` in `app_meta`, written the
  first time the Worker answers `set: true`. After that, only the server path. The
  local PIN works only while that flag is absent.
- Offline (decision 1): refuse, «Sin conexión: el PIN se verifica en Nube.» Note:
  Servicio save runs locally in main, and its Nube push after it is best-effort
  (`public/js/service-config-runtime.mjs:69-89`). With the server PIN, the local
  save asks the server first.
- «Solo esta computadora» (decision 2): the local PIN, unchanged, while the server
  flag is absent. Nube on but signed out: refuse, «Inicia sesión en Nube».
- No server PIN yet (decision 3): Nube gates refuse with «Falta crear el PIN del
  servicio» until a Nube admin creates it.
- Sync never changes `is_program_admin`: keep the local value on update, 0 on insert.
  Not MIN(local, incoming): one computer where an admin is still 0 would demote them
  everywhere. Effect: an admin enters the PIN once per computer.
- Rank `Admin`: a change TO `Admin` is PIN-gated like the flag. Sync never raises a
  local rank to `Admin`.
- Servicio save sends `X-Admin-Pin` on the Nube push.
- Accepted limits: (a) main always asks the built-in Nube URL or `R_PLUS_CLOUD_SYNC_URL`.
  A user with a custom «Avanzado» URL gets admin actions refused. (b) The Servicio push
  sends `X-Admin-Pin` through the generic cloud-sync fetch proxy (`packages/im/main.js:1178`)
  to the URL the renderer chose: the same trust level as the session token.

## 3. Change flow

Mi perfil › «Cambiar PIN»: current, new, new again → main → `POST /change`. No
computer keeps a copy, so all use the new PIN on their next check.

## 4. Lost PIN (decision 4; handover Feb 2027)

Cloudflare › D1 › `rplus-sync` › Console: `DELETE FROM admin_pin WHERE id = 1;`. Then
a Nube admin creates a new PIN in Mi perfil. Runbook line for doc 30 §1.5 (its row 1
becomes "one PIN for the service, on Nube"): «PIN perdido: Cloudflare › D1 ›
rplus-sync › Console → `DELETE FROM admin_pin WHERE id = 1;` → una cuenta Nube con
rol admin crea el PIN nuevo en Mi perfil.»

## 5. Rollout

Local PINs stay in `app_meta` (local mode only). There is no import: scrypt and
PBKDF2 hashes do not convert. Order: migrate 018 → Worker to staging, proof →
Worker to production → app release → the owner updates first and creates the PIN.
Old apps: no PIN routes, local PIN unchanged. Their Servicio Nube push gets 403 once
the PIN exists; their local save still works.

Owner role check for Gate A, with no remote query: R+ › Nube › Administración ›
«Usuarios» shows each account's role (`panel-admin-html.mjs:494`, from
`src/admin.js:449-474`). His row must say admin. The panel opening is NOT proof: the
app may send `SYNC_ADMIN_KEY` (`public/js/features/cloud-sync/api-client.mjs:150-151`).

## 6. Other readers

- iOS (not opened): contract above. It needs `GET /status` and `POST /verify` only if it
  gates admin actions.
- Equipos Worker: untouched.
- R4 rank also elevates (`clinical-access-teams-query.mjs:135`) by design. Open, no change.

## 7. Threats and the test that proves each guard

| Threat | Guard | Test |
|---|---|---|
| Brute force | 5 wrong per user / 15 min in D1 | 6th wrong → 429 on a fresh module load; 6 parallel wrong → at most 5 non-429 |
| One member locks out admins | No global limit | A member's 25 wrong tries do not 429 an admin |
| Sync makes an admin | Flag and rank `Admin` local-only (U2) | A pull with `is_program_admin=1` / rank `Admin` leaves a local non-admin unchanged |
| Non-admin session | set-first needs a role; change needs the current PIN | member set-first → 403; disabled user → 403 on verify and change |
| Race on first set | Plain INSERT | 2 set-first at once → one 200, one 409 |
| Old Servicio push | `X-Admin-Pin` once a row exists | PUT without PIN → 403; with PIN → 200; no row → unchanged |
| Malicious renderer | URL from main only; main asks the Worker | URL in payload ignored; after the server flag, a "local mode" payload still goes to the server |
| Promotion via rank | PIN gate | Change to rank `Admin` asks for the PIN |
| Leak in logs | No PIN in events or logs | Events never hold the PIN |
| Old rows | Cron purge | Events over 30 days are deleted |

## 8. Work units, deploy order (tests first, no file overlap)

| Unit | Owner | Files |
|---|---|---|
| U1 Worker | this session | `schema/018-admin-pin.sql`, `src/admin-pin.js`, `src/admin-pin.test.js`, `src/routes.js`, `src/admin.js` (service-config PIN), `src/cron-purge.mjs` |
| U2 Main | p3-ui-around | `lib/admin-access-code.mjs`, new `lib/admin-pin-server.mjs`, `lib/db/ipc-handlers-register-*.mjs`, `lib/db/clinical-access-users.mjs`, `lib/db/clinical-ops-sync-merge-users.mjs`, `lib/db/clinical-ops-bundle-merge-users.cjs` |
| U3 Renderer | p3-ui-around | `features/clinical-teams/shared.mjs`, `teams-roster-profile*.mjs`, `features/settings-service-view.jsx`, `public/js/service-config-runtime.mjs` |
| U4 Docs | admin | doc 30 §1.5, doc 25 rows |

Gate A: Worker tests on bare Node 22.18 → owner: migrate 018 + deploy to staging →
curl proof with a synthetic staging account → production. Gate B (release): §10.

## 9. Smallest version that is safe to ship

Ships now: the Contract, the lockout, the service-config PIN, both main gates, the
local-only flag and rank rule, main-owned URL and mode flag, the change form.

Later (list only, no new hole): demote needs no PIN; the PIN kept in renderer memory
(`features/clinical-teams/shared.mjs:47-59`); an events screen (the D1 console reads them).

## 10. Recheck before the release

1. Worker folder on bare Node 22.18; `npm run test:one` on each U2/U3 test.
2. The 4 CI gates: `build:ui`, `lint`, `metrics:check`, `test`.
3. One E2E on a synthetic profile against STAGING: create PIN → Servicio save right/wrong
   → change → old PIN refused → offline refused.
4. Local mode: Servicio still asks the local PIN. A v8.6.2 app against the new Worker:
   local PIN works, sync unchanged.
5. Deploy order: the Worker BEFORE the app. New app + old Worker = admin actions
   refused (no PIN routes); clinical work goes on.
6. The daily-restore flag rule (built by p3-ui-around in U2) is covered by its test.
7. Live check in the running app before the owner builds the release.

## Decisions (all A, 2026-12-11, in PLAN.md): 1 offline refuse; 2 local mode keeps the local PIN; 3 refuse until the first server PIN; 4 lost PIN = D1 delete + Nube admin sets a new one.
