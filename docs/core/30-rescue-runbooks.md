---
type: "core"
name: "Rescue runbooks"
status: "active"
description: "Four runbooks: lost keys and codes, Apple certificate renewal, Worker deploy, ward change."
---

# Rescue runbooks

Written 2026-12-10 for two readers: a doctor who is not a developer, and a
future developer. Each step was checked against the files of the repository.
**(not confirmed)** means the files do not prove the step. **(owner must fill
in)** means only the owner knows the fact.

No command in this file reads or prints a secret. Names and paths only.

Related files:

- `docs/core/09-cicd-release.md`: the release guide, with the table of accounts
  and keys (section 7).
- `docs/core/25-pending-deploys.md`: what still waits for a deploy. This file
  does not copy it.

Commands run from the repository root, unless a step says otherwise. A line in
parentheses with `cd` runs one command inside a folder and returns.

---

## 1. Key loss

Read the part for the key you lost. Do not guess: a wrong "reset" can destroy
data that cannot come back.

### 1.1 Module signing key (release signing key)

There is **one** key for the release bundle and for module fixes. It is a
private file. The matching public key is in the repository and in every
installed app.

- Private file: `~/.rplus-release-key.pem`, or the path in the variable
  `R_PLUS_RELEASE_KEY_PATH`. Held by the owner. Backup copy: (owner must fill
  in).
- Public file: `packages/core/module-update-pubkey.pem`. HF and Neumo carry the
  same public key.

**How you know it is lost.** `npm run release:module` or
`node scripts/sign-release-bundle.mjs` stops with
`No se encontró la llave privada de release en …`. Or it says
`La firma no coincide con module-update-pubkey.pem`: this is the wrong key.

**What still works.** Every installed app. Nube. Documents. Updates with a
new installer are not tied to this key.

**What stops.** You cannot sign a release or a module fix with the old
public key. A release built without a valid signature fails the check when the
app starts (`packages/shared-signing/lib/module-boot-guard.mjs`). What the user
sees then is not confirmed.

**Steps if the file is gone and there is no copy.** Make a new key, ship a full
release, and update HF and Neumo too.

1. Make a new private key outside the repository. The tests use an EC key on
   the curve `prime256v1` with SHA-256, so make the same kind. This command
   creates the key file and does not print it:

   ```bash
   openssl ecparam -name prime256v1 -genkey -noout -out ~/.rplus-release-key.pem
   ```

   Keep the file private: `chmod 600 ~/.rplus-release-key.pem`. Whether the
   real key was this exact file format is not confirmed.

2. Write the new public half over the public file. This command writes the
   public key only:

   ```bash
   openssl ec -in ~/.rplus-release-key.pem -pubout -out packages/core/module-update-pubkey.pem
   ```

3. Copy the new public file to the same place in HF and Neumo. Ask the HF and
   Neumo owner first (not confirmed: how each app finds its public key).
4. Check that the key and the public file match. This builds and signs in a
   temporary folder and uploads nothing:

   ```bash
   npm run release:module
   ```

5. Ship a **full** release. Follow `docs/core/09-cicd-release.md` section 3.
   The new app carries the new public key.
6. Save two offline copies of the new private file. Write the places in
   section 7 of the release guide.

**What cannot be recovered.** The old key. Until a user installs the new
release, that app rejects every module signed with the new key. Do not use
`npm run release:module -- --publish` before step 5 is live.

### 1.2 Apple certificate and the Apple ID for notarization

See part 2. Short version: new Mac builds cannot be signed. Installed apps keep
running (not confirmed).

### 1.3 Cloudflare login

Holds all Workers, databases and the photo bucket. Account name and recovery
method: (owner must fill in).

**How you know it is lost.** `npx wrangler login` fails, or the Dashboard at
dash.cloudflare.com refuses you.

**What still works.** The desktop apps keep their local data. Patients, notes
and exports do not need Cloudflare.

**What stops.** Nube sync, R+ Móvil, Interno, the equipment queue, and the
update feed. The update feed address is in the installed apps.

**Steps.**

1. Use the recovery page of Cloudflare for the account email. This is not in
   the repository (not confirmed).
2. After you get in, log in the command line tool:

   ```bash
   (cd packages/core/cloud/sync-worker && npx wrangler login)
   ```

3. Check that the Workers answer (section 3.5 of this file).

**What cannot be recovered.** Secrets are write-only in Cloudflare. If you
lose the Cloudflare account **and** the offline copy of a secret, you cannot
read it again. Secret names are in 1.5.

### 1.4 GitHub login

Holds the code, the releases and the pages. GitHub locked this account once
(2026-08-14). Recovery codes and second owner: (owner must fill in).

- Still works: installed apps, until the update Worker tries GitHub.
- Stops: releases, updates, CI.
- Steps: use GitHub account recovery. Then `gh auth login`. Add a second
  owner for the repository.
- The GitLab backup does not work today (see release guide, section 1).

### 1.5 Nube admin codes and Worker secrets

Five things are called "admin". Do not mix them.

| Name | What it is | Where it lives |
|---|---|---|
| «PIN del servicio» | One PIN for the whole service, for sensitive changes such as the ward list. Used on each computer connected to Nube. Set in Mi perfil. | Hash in the Nube database (D1 `rplus-sync`, table `admin_pin`) |
| Admin PIN of one computer | The same kind of PIN, only for a computer that has never used the service PIN and has Nube off. | Hash inside that computer's database (`app_meta`, key `admin_access_code_hash`) |
| Role `admin` of a Nube user | A user account with the admin role | Nube database (D1 `rplus-sync`) |
| `SYNC_ADMIN_KEY` | Break-glass key for the Nube admin API | Cloudflare secret on `rplus-sync` |
| `EQUIPOS_ADMIN_KEY` | Admin key of the equipment queue | Cloudflare secret on `rmas-lista-de-espera`; a copy can be saved inside R+, but today no screen lets you type it (see below) |

**PIN del servicio lost.** It needs the Cloudflare account and one Nube account
with the admin role. Patient data is not touched.

1. Open Cloudflare › D1 › `rplus-sync` › **Console**.
2. Run this line. It deletes only the PIN:

   ```sql
   DELETE FROM admin_pin WHERE id = 1;
   ```

3. In R+, sign in to Nube with an account that has the admin role. Open
   Mi perfil and create the new PIN, 6 to 64 characters.
4. Write it in the service's safe place. All computers use the new PIN on
   their next check.

- Five wrong tries in 15 minutes block only that user, for 15 minutes.
- If you still know the PIN: Mi perfil › **Cambiar PIN**.
- Design and tests: `docs/core/33-server-admin-pin.md`.

**Admin PIN of one computer (Nube off).**

- How you know it is lost: R+ refuses the PIN. After five wrong tries it makes
  you wait 15 minutes.
- What still works: everything except the changes that ask for it.
- Recovery: none from the app. The in-app help says it cannot be recovered or
  erased. There is no supported way to clear it (not confirmed that no
  developer path exists). Each computer has its own PIN.
- If you still know it: Mi perfil › **Cambiar PIN**.
- Prevention: write it in the service's safe place.

**Lost Nube password of one person.**

1. If the person has their recovery code: on the Nube entry screen press
   **¿Olvidaste tu contraseña?** then **Recuperar cuenta**.
2. If not, an administrator does this on a computer inside Nube: ⇄ ›
   **Opciones** › **Administración** › **Usuarios**, press **⋯** on the person,
   then **Restablecer clave**. Type a temporary password of at least 10
   characters and hand it over.

**`SYNC_ADMIN_KEY` lost.** Make a new one. This command makes a random value
and gives it to Cloudflare. It does not print it:

```bash
(cd packages/core/cloud/sync-worker && openssl rand -hex 32 | npx wrangler secret put SYNC_ADMIN_KEY)
```

Then write the new value down offline. You cannot see it again. Every user
with the admin role is not affected.

**`EQUIPOS_ADMIN_KEY` lost.** Set a new one:

```bash
(cd packages/core/cloud/equipos-worker && npx wrangler secret put EQUIPOS_ADMIN_KEY)
```

Known gap (2026-12-28): R+ has no screen to type this key. The code that saves
it exists (`setEquiposCloudConfig` in `public/js/equipos-cloud-config.mjs`), but
no screen calls it. After a key change, or on a new computer, R+ cannot send the
ward list to the equipment queue, and says nothing. A developer must add a field
for the key first. So do not change this key unless it leaked.

**`WORKER_DATA_KEY`.** This key encrypts Nube room data at rest. **Do not
replace it.** A new value makes everything encrypted with the old one
unreadable. If it is lost: stop, do not deploy, and ask a developer. Which
rows still depend on it is not confirmed (the sync README and
`docs/core/15-security.md` disagree).

**`EQUIPOS_VAPID_PRIVATE_JWK`.** Phone notices for the equipment queue. If lost,
make a new pair with `npx @pushforge/builder vapid`, put the private half with
`npx wrangler secret put EQUIPOS_VAPID_PRIVATE_JWK` and the public half in
`cloud/equipos-worker/wrangler.toml` (`EQUIPOS_VAPID_PUBLIC_KEY`), then deploy.
Phones must subscribe again (not confirmed).

Offline copies of all four: (owner must fill in).

### 1.6 Team code (the code of a Nube room)

The "team code" is the **código de sala** of a Nube room. It also unlocks the
room key (the key is wrapped with the code).

- How you know it is lost: nobody can join the room.
- What still works: every computer already inside the room.
- Steps, on a computer already inside the room:
  1. Press ⇄ › **Opciones** › **Administración** › **Salas**.
  2. On the room card press **···** › **Copiar invitación**. This copies the
     code.
  3. If you want a new code: **···** › **Cambiar código**, confirm, then
     **Copiar invitación** again and send it to the team. Changing it does not
     remove people who are already inside.
- If the message says «Este equipo no tiene la llave de cifrado», use another
  computer of the room.
- **What cannot be recovered.** If no computer in the room has the key, the
  room cannot be opened. The admin rescue key
  (`lib/admin-rescue-key.mjs`, file `admin-rescue-key.json` in the app data
  folder of the computer that made the room) has **no button**. Do not delete
  or format that computer. A developer is needed.

### 1.7 A user's database password (one computer)

Each computer has its own local database. The password and the recovery code
belong to that computer.

- How you know it is lost: R+ does not open the database.
- What still works: other computers, Nube.
- Steps:
  1. On the screen **Recuperar acceso a la base**, type the recovery code of
     that computer. It was shown once, when R+ was set up there.
  2. Press **Recuperar acceso**.
- If both are lost: the app cannot open that database. **Do not delete
  anything.** Options: a full backup file (**Ajustes** › **Respaldos** ›
  **Respaldo completo** › **Restaurar…**) made earlier, or the data in the Nube
  room. A backup file is not encrypted and has patient data: keep it in a safe
  place of the hospital.
- Note: the main README says SQLCipher has no key since 8.4.2. Which screens
  appear on a clean install is not confirmed.

---

## 2. Apple certificate renewal

R+ for Mac is signed with a **Developer ID Application** certificate and
notarized by Apple. Windows is not signed.

### 2.1 Facts from the repository

- Build setting: `"notarize": true` and `hardenedRuntime` in `package.json`
  (`build.mac`).
- The script `packages/core/scripts/lib/mac-signing-prep.js` reads the
  certificate from the login keychain, and the notarization password from the
  keychain service `rplus-notarize`. It fills `APPLE_ID` and `APPLE_TEAM_ID`
  from constants `DEFAULT_APPLE_ID` and `DEFAULT_APPLE_TEAM_ID` if you do not
  set them.
- Neumo uses the same certificate and team (handoff doc).

### 2.2 When it expires

The repository does not state the date. Owner must fill in: certificate expiry
date, Apple Developer membership renewal date, who gets the Apple email.

Look at the certificate on the Mac that signs. This is a macOS tool, not a
repository script. It prints names and dates, not the key:

```bash
security find-identity -v -p codesigning
```

Then open **Keychain Access**, find the certificate, and read "Expires".
(Apple developer certificates last years, not days. The exact length is not in
the repository.)

### 2.3 What users see when it has expired

- Apps already installed and notarized: should keep opening (not confirmed).
- A **new** build signed after the expiry, or never notarized: macOS shows that
  Apple cannot check the app, and blocks the first open (not confirmed from the
  files). Windows is not changed.
- Auto-update: a new build must come from the same Apple team. A build from
  another team probably cannot update an installed Mac (not confirmed).

### 2.4 Steps to renew

1. Sign in at developer.apple.com with the account that owns the membership.
   Renew the membership first if it expired.
2. Make a new **Developer ID Application** certificate. Use the Apple page
   Certificates, Identifiers & Profiles, and a request made in Keychain
   Access. (Apple steps, not in the repository.)
3. Install the new certificate and its private key in the **login** keychain
   of the Mac that signs.
4. Keep the same team. Do not change `APPLE_TEAM_ID` unless the team changed.
5. If you have more than one certificate, set the name without the prefix
   `Developer ID Application:`:

   ```bash
   export CSC_NAME="Name (TEAMID)"
   ```

   `release:publish` removes the prefix if you paste it.
6. If the Apple ID password changed, make a new app-specific password at
   appleid.apple.com and store it. The command asks for the password:

   ```bash
   security add-generic-password -a "$APPLE_ID" -s rplus-notarize -w
   ```

7. Test with a build that does not publish. This signs and notarizes both
   Mac types on this Mac and can take many minutes. Do not use
   `build:mac:unsigned` or `build:mac:arm64-only`: they turn signing off
   (`CSC_IDENTITY_AUTO_DISCOVERY=false`).

   ```bash
   npm run build:mac
   ```

   Check the result:

   ```bash
   spctl --assess --verbose dist/mac-arm64/R+.app
   ```

   Expect `accepted` and `Notarized Developer ID`. (The folder name
   `dist/mac-arm64` is the electron-builder default, not confirmed.)
8. Ship the next release as usual: `docs/core/09-cicd-release.md` section 3.

### 2.5 Where the new certificate enters the release flow

Only at the step "Mac: `npm run prebuild:mac`, `node scripts/sign-release-bundle.mjs`,
`electron-builder --mac`" of `npm run release:publish`. `release.js` calls
`prepareMacSigning` just before that step. Nothing else in the repository
needs the certificate.

---

## 3. Worker deploy

Three Workers live on one Cloudflare account. The folders are in
`packages/core/cloud/`.

| Folder | Worker name | Has a database | Deploy command |
|---|---|---|---|
| `sync-worker` | `rplus-sync` | D1 `rplus-sync` | `npm run deploy` |
| `equipos-worker` | `rmas-lista-de-espera` | D1 `rplus-equipos`, R2 `rplus-equipos-photos` | `npm run deploy` |
| `update-worker` | `rmas-update-feed` | None | `npm run deploy` |

`sync-worker` has a staging copy: `rplus-sync-staging`
(`wrangler.staging.toml`, flag `NUBE_VERSION_GATE_ENABLED = false`).

### 3.1 Before you start

1. `git status` shows what a deploy sends. A deploy sends **every file** in the
   Worker folder, committed or not. Read `docs/core/25-pending-deploys.md`
   first. If it says "DO NOT deploy", wait.
2. Log in once: `(cd packages/core/cloud/sync-worker && npx wrangler login)`.
3. Install the packages in the folder: `npm ci` (the update Worker has no lock
   file: use `npm install`).

### 3.2 Order

Always: **database file first, then the Worker.** A new table that nothing
reads yet is safe. For a change that removes or renames a column, the order is
not confirmed: ask a developer.

**Sync Worker**

1. Database. This applies every new file in
   `packages/core/cloud/sync-worker/schema/` that the remote database does not
   have yet. It changes the real database. It cannot be undone:

   ```bash
   (cd packages/core/cloud/sync-worker && npm run db:migrate:remote)
   ```

2. Worker. The script first builds the phone pages
   (`build-cloud-mobile.mjs` and `build-cloud-interno.mjs`), then runs
   `wrangler deploy`:

   ```bash
   (cd packages/core/cloud/sync-worker && npm run deploy)
   ```

**Equipos Worker**

1. Database. The script `db:migrate:remote` runs all four files, `001-init.sql`
   to `004-device-keys.sql`. Run it before the Worker deploy:

   ```bash
   (cd packages/core/cloud/equipos-worker && npm run db:migrate:remote)
   ```

2. Worker. The script first builds the device page
   (`build-equipos-pages.mjs`):

   ```bash
   (cd packages/core/cloud/equipos-worker && npm run deploy)
   ```

**Update Worker.** Only when its code changed. It has no database:

```bash
(cd packages/core/cloud/update-worker && npm run deploy)
```

### 3.3 Settings in `wrangler.toml` (sync Worker, section `[vars]`)

Change a setting in the file, then deploy. Only these values:

| Setting | Today | Meaning | Turn off |
|---|---|---|---|
| `NUBE_VERSION_GATE_ENABLED` | `true` | Login and register are refused for apps older than the minimum Nube version | `false` |
| `PATIENT_SHARD_WRITE` | `"1"` | Each patient is saved in its own row | See the rollback rule below |
| `CLINICAL_OPS_STALE_GUARD` | `"1"` | Guard against old copies of the team list. On only when `"1"`. Spec: `docs/core/29-clinical-ops-stale-guard.md` | `"0"` |

Equipos: `EQUIPOS_VAPID_PUBLIC_KEY` (phone notices, public half). A custom
domain is only a comment in the file: not active.

Secrets (`SYNC_ADMIN_KEY`, `WORKER_DATA_KEY`, `EQUIPOS_ADMIN_KEY`,
`EQUIPOS_VAPID_PRIVATE_JWK`) are not in the file. See 1.5.

### 3.4 Staging first (sync Worker only)

The staging Worker does not run the page build. Run it first:

```bash
npm run build:cloud-mobile
```

```bash
npm run build:cloud-interno
```

```bash
(cd packages/core/cloud/sync-worker && npx wrangler deploy --config wrangler.staging.toml)
```

Its database `rplus-sync-staging` is separate. Migrating it needs the
`--config` option too (not confirmed command).

### 3.5 Check the deploy

Each line must answer. The first two use public addresses:

```bash
curl -s https://rplus-sync.rmas-workersdev.workers.dev/api/sync/v1/ping
```

Expect `{"ok":true,"service":"rplus-sync"}`.

```bash
curl -s https://rmas-update-feed.rmas-workersdev.workers.dev/health
```

Expect `"using":"github"`. (Today `gitlab` shows `fail`. That is a known gap.)

The equipment queue has an admin check at `/admin/ping`; its public address and
answer are not confirmed.

Then, in the app: open ⇄ and see that Nube connects, and open R+ Móvil on a
phone. Run the checks listed at the end of `docs/core/25-pending-deploys.md`.

### 3.6 Roll back

1. Settings first. A flag is the fastest undo: put the old value in
   `wrangler.toml` and deploy again. For the stale guard: set
   `CLINICAL_OPS_STALE_GUARD = "0"`, deploy.
2. Code. Check out the last good commit, then run the same `npm run deploy`
   in that folder. `npx wrangler rollback` may also work (not confirmed).
3. Database. A migration does not roll back. The sync README has a delete
   script for a reset day; it destroys data. Cloudflare D1 Time Travel may
   restore a database (not confirmed).
4. **Rule for `PATIENT_SHARD_WRITE`** (written in `wrangler.toml`): to go back,
   set it to `"0"`, deploy, then call `POST /admin/rooms/:id/refatten` for each
   room. Never deploy a Worker older than the one that first read schema 013
   while a room is split. It returns empty patient lists.

---

## 4. Ward change (add, rename, remove a ward)

A "ward" is a sala or a rotation: Sala 1, Torre HU, UCI and so on. Since
the «Servicio» screen was built, you change wards in the app. You do not edit
code.

### 4.1 The screen

Open **Ajustes** › **Servicio**.
(Code: `packages/core/public/js/features/settings-service-view.jsx`. Rules:
`packages/core/lib/clinical-ward-config.mjs`.)

What you see:

- **Nombre del servicio**. Shows in the census when the profile has no other.
- A table **Sala**: name, **Guardia** switch (**Sala** or **Aparte**), counts of
  patients and of doctors and teams, and a **Retirar** button. Under it
  **+ Agregar sala**.
- A table **Rotaciones fuera del servicio**, with **+ Agregar rotación**.
- **Retiradas (n)** with **Restaurar**.
- **Importar…** and **Exportar ajustes** (one JSON file; no patients, no
  passwords, no keys).
- Nothing changes until you press **Guardar cambios**. The bar lists each
  change. If the computer has an admin code, a field **Código de
  administrador** appears: type it.

### 4.2 Add a ward

1. Press **+ Agregar sala** (or **+ Agregar rotación**).
2. Change the name «Sala nueva» to the real name (up to 60 characters).
3. Choose **Guardia**: **Sala** (shares the guard of Sala 1, 2 and E) or
   **Aparte**.
4. Press **Guardar cambios**. Wait for the message. «Enviado a: Nube, Lista de
   espera de equipos» means both servers got the list.

The new ward gets a fixed id (its first name) and a fixed room name (`slug`)
for Nube. They never change.

### 4.3 Rename a ward

1. Type the new name in the row.
2. **Guardar cambios**.

Nothing moves. Patients and rooms keep the id. Only the shown name changes.
Notes and censuses already saved keep the old text.

### 4.4 Remove a ward

A ward is **retired**, never deleted.

1. Press **Retirar** on its row.
2. If it has patients, doctors or teams, R+ asks **Mover todo a** and lists
   active wards with their patient counts. Choose one and press **Mover y
   retirar**. Without a target R+ refuses to save.
3. **Guardar cambios**.
4. To undo: open **Retiradas** and press **Restaurar**.

At least one active sala must stay.

### 4.5 What needs the server table `service_config`

Only the Nube list:

- Sync Worker, table `service_config` (file
  `cloud/sync-worker/schema/017-service-config.sql`, one JSON row). The Worker
  reads it in `sala-allowlist.js`. It decides which wards Nube accepts.
- With no row, the Worker uses its built-in list. So an old database is safe.
- Step needed once: run the sync Worker database file (3.2). If it is missing,
  **Guardar cambios** works but shows **No se actualizó** with the Nube error.
- Equipos Worker, table `equipos_rotaciones` (file `003-rotaciones.sql`).
  Same rule, for the equipment queue. Needs the equipment admin key saved in R+,
  or R+ skips it silently. No screen can save that key today: see 1.5.
- Sending needs a Nube login with the admin role. A computer with no session
  skips Nube.

### 4.6 What a second computer sees

**It does not receive the list by itself.** The app only sends the list to the
servers. The Worker route `GET /admin/service-config` exists, but no screen
calls it (checked 2026-12-10 by search).

So for every other computer:

1. On the first computer: **Exportar ajustes**. Send the file.
2. On the second: **Ajustes** › **Servicio** › **Importar…**, choose the file,
   read the preview. For wards only that computer has, choose **Conservarlas**
   or **Retirarlas** (and where to move their people).
3. Press **Usar este archivo**, then **Guardar cambios**.

Until then the second computer shows the old names. Patients keep the same id,
so nothing is lost. The Nube room is the same for the same `slug`.

### 4.7 Old code path

`packages/core/lib/clinical-salas.mjs` still holds the first list of eleven
wards (Sala 1, Sala 2, Sala E, Torre HU, Área A/Pensionistas, Interconsultas,
UX, Eme, UCI, PostQx, Subespecialidad). It is only the **starting list**.
**Servicio** replaces it in memory with the saved list
(`applyClinicalWardConfig`). You edit that file only to change what a clean
install starts with, and it also changes what the Worker uses when no
`service_config` row exists.

The database no longer needs a schema change for a new ward. It keeps a table
`clinical_ward_ids` and a trigger that refuses an unknown ward id
(`lib/db/schema-migrate-v30-rotacion-sala.mjs`). **Guardar cambios** adds the
new id to that table.

Not confirmed: that a database made before version 30 of the schema has the
same guard on every table (the migration says it reports "skipped" in some
cases).

---

## Owner must fill in (list)

- 1.1: backup place of the private signing key.
- 1.3: Cloudflare account name and recovery method.
- 1.4: GitHub recovery codes and second owner.
- 1.5: offline copies of the four Worker secrets.
- 2.2: certificate expiry date, Apple membership renewal date, who gets the
  Apple email.
