---
type: "core"
name: "CI/CD & Release"
status: "active"
description: "How to release R+ from a clean Mac, how to roll back, and every account, certificate and key."
---

# CI/CD and release

Written 2026-12-07 from the repository files, at version 8.6.2. No release,
sign or deploy command was run to write it. **(not confirmed)** means the
files do not prove the step.

Rescue runbooks (lost keys, Apple certificate, Worker deploy, ward change):
`docs/core/30-rescue-runbooks.md`.

Run all commands from the repository root, unless a step says otherwise.

## 1. What a release is made of

| Part | What it is | Where it goes |
|---|---|---|
| App build | Mac DMG and ZIP (arm64, x64), signed and notarized. Windows `.exe` (x64), not signed: no Windows certificate is configured. | GitHub Release `vX.Y.Z` |
| Signed module bundle | `module-manifest.json`, `module-signature.txt`, `module-bundle.zip`. The app checks the signature at each start. | Inside the app, and on the same GitHub Release |
| Update manifests | `latest-mac.yml`, `latest.yml` | GitHub Release, and `dist/` on `main` |
| `stable-versions.json` | List of versions a user can go back to | `main` |
| `min-version.json` (repository root) | Oldest version allowed. Edit by hand. | `main` |
| Nube Workers | `rplus-sync` (sync, mobile, interno), `rmas-lista-de-espera` (equipment queue), `rmas-update-feed` (updates) | Cloudflare |
| Landing page | `packages/core/cloud/landing` | GitHub Pages, automatic |

Installed apps do not read GitHub first. They ask the Worker
`https://rmas-update-feed.rmas-workersdev.workers.dev/`. The Worker reads the
latest GitHub Release. Its second source is GitLab `rmas-group1/rmas`.

> **The GitLab backup does not work today** (2026-12-07). The Worker
> `/health` reports `gitlab: fail`. GitLab sends a public request to its
> sign-in page. `release.js` does not publish to GitLab.

The root folders `lib`, `public`, `scripts`, `cloud` and `data` are links into
`packages/core`. `packages/hf` and `packages/neumo` are other apps. This guide
does not release them.

## 2. Set up a clean Mac

You need the items in section 7 from the person who holds them.

1. Install Apple command line tools.

   ```bash
   xcode-select --install
   ```

   A full Xcode may be needed for notarization **(not confirmed)**. The
   owner's Mac has Xcode 27.2.

2. Install Node 22 (the version CI uses) and the GitHub CLI `gh`.
3. Add an SSH key to your GitHub account. Then:

   ```bash
   git clone git@github.com:mausalas99/r-mas.git
   ```

   ```bash
   gh auth login
   ```

4. Install the packages.

   ```bash
   npm ci
   ```

   This also builds the database module. It needs internet. Python may be
   needed if no ready-made module exists **(not confirmed)**.

5. Install the Apple **Developer ID Application** certificate, with its
   private key, in the login keychain. Import the `.p12` file with Keychain
   Access.
6. Store the Apple app-specific password. The script reads it from the
   keychain service `rplus-notarize`. The command asks for the password.

   ```bash
   security add-generic-password -a "$APPLE_ID" -s rplus-notarize -w
   ```

7. Set `APPLE_ID` and `APPLE_TEAM_ID` in your shell. If you do not, the script
   uses the owner's values, written in `scripts/lib/mac-signing-prep.js`
   (`DEFAULT_APPLE_ID`, `DEFAULT_APPLE_TEAM_ID`).

   Optional variables: `CSC_NAME` (if you have more than one certificate),
   `RELEASE_KEYCHAIN_PASSWORD` and `RELEASE_KEYCHAIN_PATH` (no screen),
   `RELEASE_SKIP_NOTARIZE` (see the warning below).

   > If the password is missing, the script does not stop by itself. Check the
   > result with section 4. `RELEASE_SKIP_NOTARIZE=1` only changes the log
   > message. `package.json` still has `"notarize": true` **(effect on the
   > build not confirmed)**.

8. Put the module signing key at `~/.rplus-release-key.pem`, or set
   `R_PLUS_RELEASE_KEY_PATH`. Never put it in the repository.
9. Test the signing key. This builds, signs in a temporary folder, checks the
   signature, and uploads nothing.

   ```bash
   npm run release:module
   ```

10. To deploy Workers, install and log in to Cloudflare in each Worker folder.

    ```bash
    (cd cloud/sync-worker && npm ci && npx wrangler login)
    ```

    ```bash
    (cd cloud/equipos-worker && npm ci)
    ```

    ```bash
    (cd cloud/update-worker && npm install)
    ```

## 3. Make a release

### 3.1 Before you start

- Be on `main`. Run `git pull`.
- **`git status` must be clean.** `release:publish` commits whole folders
  (`docs/`, `public/js/`, `cloud/`, `lib/db/` and more) and pushes them. Half
  finished work in those folders ships.
- Run the same checks as CI (`.github/workflows/ci.yml`), then the end-to-end
  tests.

  ```bash
  npm run build:ui
  ```

  ```bash
  npm run lint
  ```

  ```bash
  npm run metrics:check
  ```

  ```bash
  npm test
  ```

  ```bash
  npm run e2e
  ```

  `npm run e2e` runs the tours several at a time (default 5). For the release
  gate use the one command below. It takes the heavy-run lock, runs `build:ui`,
  `lint`, `metrics:check`, `check:templates`, the shard-plan check, `npm test` and
  the Worker tests, then every tour in parallel. It stops if the lid is closed, the
  display is off or a tracked file changes under it, and it exits 1 on any red.

  ```bash
  npm run e2e:gate                  # checks, then all tours, 4 at a time
  npm run e2e:gate -- --jobs=3      # fewer tours at a time (lower load)
  npm run e2e:gate -- --no-checks   # tours only
  npm run e2e:gate -- --retry-red   # rerun each red tour alone once (tells "red under load" from "broken")
  ```

  Output: `.tmp/release-gate-<time>/` with `summary.tsv` (name, exit, count,
  seconds, kind), one log per step and tour, and `load.tsv` (load and free memory
  every 30 s). A tour that passes only on the rerun is marked `rerun` and still
  makes the exit code 1.

  Clipboard: each tour has its own fake clipboard, so tours do not queue on the
  system clipboard. The switch is `E2E_FAKE_CLIPBOARD=1` (set by `run-all.mjs`;
  a tour run by hand without it uses the real clipboard). The harness does this
  from outside (`scripts/e2e/fake-clipboard.mjs`); the app has no test code for it.
  `REAL_CLIPBOARD` in `run-all.mjs` names the tours that keep the real OS clipboard
  and the real paste key: today only `paste-smart`. They run one at a time.

  The tours need Node 22 or newer. On an older Node they stop at once with
  «R+ tours need Node 22 or newer. You have vX. Run: nvm use 22». Run
  `nvm use` (the repo's `.nvmrc` says 22), then run the tour again.

### 3.2 Set the version

```bash
npm run release:bump -- patch
```

Use `patch`, `minor`, `major` or a number such as `8.6.3`. The script changes
`package.json`, `README.md`, the changelog, and creates
`docs/RELEASE_NOTES_X.Y.Z.txt`.

Then write the text by hand. Remove every `TODO`. The script only warns.

- `docs/RELEASE_NOTES_X.Y.Z.txt`
- `README.md`, section `## R+ X.Y.Z`
- `data/release-notes-highlights.mjs` (text shown inside the app)
- `min-version.json`, only to force old apps to update

If you changed `min-version.json`, commit it yourself. The script does not
stage it.

### 3.3 Publish

```bash
npm run release:publish -- --yes
```

The script does these steps in this order:

1. Checks that the notes file exists, and that tag and Release are new.
2. Syncs `build.files` in `package.json`.
3. Commits release paths (`chore(release): prepare X.Y.Z`).
4. Rebuilds the database module and runs `npm test`.
5. Pushes `main`.
6. Checks the native modules (`scripts/verify-release-natives.mjs`).
7. Mac: `npm run prebuild:mac`, `node scripts/sign-release-bundle.mjs`,
   `electron-builder --mac` (signs and notarizes).
8. Windows, on the same Mac: `npm run prebuild:win`, the sign script,
   `electron-builder --win`.
9. Checks the files in `dist/`.
10. Creates tag `vX.Y.Z` and pushes it.
11. Creates the GitHub Release and uploads the files.
12. Adds the version to `stable-versions.json`.
13. Commits `dist/latest-mac.yml` and `dist/latest.yml` and pushes.

Useful flags: `--mac-only`, `--win-only`, `--skip-tests`, `--skip-build`,
`--no-gh`, `--prerelease`.

Do **not** release with `npm run build:mac` alone. It does not sign the module
bundle. (`README.md` also names `build:mac:signed`. That script does not
exist.)

### 3.4 Commit what the script leaves behind

Step 12 happens after the last release commit. Apps read
`stable-versions.json` from `main`, so push it now. The module manifest and
signature also stay changed.

```bash
git add stable-versions.json packages/core/public/js/module-manifest.json packages/core/public/js/module-signature.txt
```

```bash
git commit -m "chore(release): update version catalog"
```

```bash
git push origin main
```

### 3.5 Deploy the Workers

A desktop release does not deploy them. Deploy sync and equipment in the same
release, so the web and mobile pages are not old.

If `cloud/sync-worker/schema/` has a new file:

```bash
(cd cloud/sync-worker && npm run db:migrate:remote)
```

The sync README says to run this after the deploy for older schema files. The
right order for a new file depends on the change **(not confirmed)**.

To try the sync Worker on staging first:

```bash
(cd cloud/sync-worker && npx wrangler deploy --config wrangler.staging.toml)
```

The staging command does not run the page build. Run
`npm run build:cloud-mobile` and `npm run build:cloud-interno` first.

```bash
(cd cloud/sync-worker && npm run deploy)
```

```bash
(cd cloud/equipos-worker && npm run deploy)
```

Only if `cloud/update-worker` changed:

```bash
(cd cloud/update-worker && npm run deploy)
```

### 3.6 Small fix without a new installer

For changes in the screen JavaScript only. Not for `main.js`, `preload.js`,
styles, HTML or assets.

```bash
npm run release:module
```

```bash
npm run release:module -- --publish
```

It uploads to the Release of the version in `package.json`. Installed apps of
that exact version take it at their next start.

### 3.7 Publish the same version again

```bash
npm run release:republish
```

This moves the tag with force and replaces the files. Use it only if the
Release failed half way.

## 4. Check that the release is good

All files are on the Release (installers, `.zip`, `.blockmap`, two `.yml`,
three `module-*`):

```bash
gh release view vX.Y.Z --repo mausalas99/r-mas --json assets --jq '.assets[].name'
```

The apps see the new version:

```bash
curl -s https://rmas-update-feed.rmas-workersdev.workers.dev/latest-mac.yml | head -3
```

```bash
curl -s https://rmas-update-feed.rmas-workersdev.workers.dev/latest.yml | head -3
```

The sync Worker answers:

```bash
curl -s https://rplus-sync.rmas-workersdev.workers.dev/api/sync/v1/ping
```

The Mac app is signed and notarized. Install from the DMG, then:

```bash
spctl --assess --verbose /Applications/R+.app
```

Expect `accepted` and `Notarized Developer ID`.

Then check by hand, on one Mac and one Windows PC:

1. An old installed version updates itself.
2. The app opens, with the old data.
3. Paste a SOME lab text and export a `.docx`. Use made-up data only.
4. Two computers in one Nube room see each other's change.

Check that CI is green on `main`.

## 5. Roll back

**Best way: fix and publish a higher version.** Apps on the stable channel do
not go down by themselves.

### Bad app release

1. Hide it, so "latest" points to the one before.

   ```bash
   gh release edit vX.Y.Z --repo mausalas99/r-mas --prerelease
   ```

   This also removes its module files from the feed. What users on the
   pre-release channel get is **not confirmed**.

2. In `stable-versions.json`, set `recommended` on the good version, remove
   the bad one, commit and push.
3. Computers that already updated: the user picks an older version in the app
   (the list comes from `stable-versions.json`), or installs the old DMG or
   EXE. Whether the old app opens a newer database is **not confirmed**. Make
   a backup first.
4. Do not set `min-version.json` above the version you go back to.

### Bad module fix

Check out the last good code, with the same `package.json` version, and run
`npm run release:module -- --publish`. The new module replaces the bad one.
Uploading the original release files again does **not** replace it.

An app also goes back by itself after two failed starts of a module.

### Bad Worker

Check out the last good commit and run `npm run deploy` in that Worker folder.
`npx wrangler rollback` may also work **(not confirmed)**.

- Database changes do not roll back. Restore from Cloudflare D1 Time Travel
  **(not confirmed)**.
- **Sync Worker danger** (`cloud/sync-worker/wrangler.toml`): first set
  `PATIENT_SHARD_WRITE = "0"`, deploy, then call
  `POST /admin/rooms/:id/refatten` for each room. Never deploy a Worker older
  than the first one that read schema 013 while a room is split. It returns
  empty patient lists.

## 6. What runs by itself

| Workflow | When | What it does |
|---|---|---|
| `.github/workflows/ci.yml` | Push to `main`, pull requests | `npm ci`, `build:ui`, `lint`, `metrics:check`, `test` on macOS |
| `.github/workflows/ci.yml`, job `e2e-labs-to-docx` | Same triggers, in parallel with `verify` | `npm ci`, `build:ui`, then `npm run e2e:labs-to-docx` (SOME paste, labs, `.docx`) in the real Electron app. Keeps `e2e-artifacts/labs-to-docx/` for 14 days. **It has never run on GitHub.** The first run comes with the next push. Expect about 7 to 10 minutes. |
| `.github/workflows/e2e-tours.yml` | Push to `main`, or by hand (`workflow_dispatch`, optional `tours` list) | Hybrid. Most tours run on 8 GitHub Linux runners (lists 1 to 8 of `packages/core/scripts/e2e/shard-plan.json`, ONE tour at a time per runner, xvfb, 1440 x 900; since 2026-12-11, because two busy tours on one runner made fixed-moment reads fail). The tours that cannot pass on Linux (the LAST list of `shard-plan.json`, today `manejo-receta`: a font width check) run in one small job, **`mac tours`**, on a macOS runner. The job **`E2E gate`** is the one result to read: green means every tour that ran passed on that commit. If GitHub gives no Mac runner, `mac tours` is cancelled, the push stays green, and the gate prints «mac tours: no result». Then run them on your Mac: `npm run e2e -- --shard=9/9`. `npm run e2e:gate` before a release runs every tour on your Mac, those too. Uploads only `summary.tsv` per shard, and the logs of red tours after a patient-data scan; the job log is printed only after the same scan. No screenshots, no secrets, `contents: read` |
| `.github/workflows/pages.yml` | Push that changes the landing page or release notes | Builds and publishes the landing page |

A new tour must be added to a shard in `shard-plan.json`
(`node scripts/e2e/shard-plan.mjs check` tells you; the gate runs it). A tour that can only
pass on a Mac goes in the last list, and nowhere else.
The GitHub tours need a push: the owner pushes `main`, then reads `E2E gate` on the
commit page. A tour that is red there is red on a clean machine; rerun one tour
with the Actions page, «Run workflow», `tours` = its name.

No workflow builds, signs or publishes a release. Both Workers with a database
have a daily timer at 06:00 UTC.

## 7. Accounts, certificates and keys

"Owner" is the person who built R+. Names and paths only. Never write a secret
value here.

| What | Where it lives | Who holds it | Expiry or renewal | If it expires or is lost |
|---|---|---|---|---|
| GitHub repository `mausalas99/r-mas` (public) and its login | github.com, personal account | Owner | No date. Two-step recovery codes: owner must fill in | No releases, no updates, no CI, no landing page. GitHub locked this account once (2026-08-14) and the releases were lost. |
| `gh` login and SSH key for GitHub | Owner's Mac | Owner | owner must fill in | Cannot publish or push from that Mac. Make new ones. |
| GitLab project `rmas-group1/rmas` (backup source) | gitlab.com | owner must fill in | Login on the owner's Mac is expired or revoked (seen 2026-12-07) | No backup if GitHub fails. This is the state today. |
| Apple Developer Program membership (paid, yearly) | developer.apple.com | Owner | owner must fill in | No new signed or notarized Mac builds. |
| Developer ID Application certificate and private key | Owner's login keychain | Owner | owner must fill in | No signed Mac builds. Apps already installed should still open **(not confirmed)**. A certificate from another team likely breaks Mac auto-update **(not confirmed)**. |
| Apple ID and app-specific password for notarization | Keychain service `rplus-notarize`. ID and team defaults in `scripts/lib/mac-signing-prep.js` | Owner | owner must fill in. Apple cancels it if the Apple ID password changes **(not confirmed)** | No notarization. Mac warns or blocks a new install. |
| Module signing private key | `~/.rplus-release-key.pem` or `R_PLUS_RELEASE_KEY_PATH` | Owner. Backup copy: owner must fill in | No date in the repository | No module fixes and no valid release for installed apps. A new key needs a new public key and a full release. HF and Neumo use the same public key. |
| Module public key (not secret) | `packages/core/module-update-pubkey.pem` | Repository | None | Must match the private key. |
| Cloudflare account and its login | dash.cloudflare.com, subdomain `rmas-workersdev` | Owner | owner must fill in | Sync, mobile, interno, equipment queue and updates all stop. Local data stays on each computer. |
| Cloudflare **Workers Paid** plan | Same account (`cpu_ms = 30_000` in `wrangler.toml`) | Owner | owner must fill in (billing date and card) | Sync fails on large rooms. |
| Workers `rplus-sync`, `rplus-sync-staging`, `rmas-lista-de-espera`, `rmas-update-feed` | `cloud/*/wrangler*.toml` | Owner's account | With the account | See the account row. |
| D1 databases `rplus-sync`, `rplus-sync-staging`, `rplus-equipos` | Same account | Owner's account | Backup plan: owner must fill in | Shared room data and accounts are lost. |
| R2 bucket `rplus-equipos-photos` | Same account | Owner's account | Payment method on file: owner must fill in | Equipment photos are lost. |
| Analytics dataset `rmas_update_telemetry` | Same account | Owner's account | With the account | Only update statistics are lost. |
| Secrets `SYNC_ADMIN_KEY`, `WORKER_DATA_KEY` | Cloudflare secrets on `rplus-sync` | Owner. Offline copy: owner must fill in | No date | No break-glass admin. Without `WORKER_DATA_KEY`, data encrypted with it cannot be read. |
| Secrets `EQUIPOS_ADMIN_KEY`, `EQUIPOS_VAPID_PRIVATE_JWK` | Cloudflare secrets on `rmas-lista-de-espera` | Owner. Offline copy: owner must fill in | No date | No equipment admin, no phone notices. |
| Nube program admin account | Inside the sync database | owner must fill in | None | Nobody can reset users or approve requests without `SYNC_ADMIN_KEY`. |
| Domain | None found. The app uses `*.workers.dev` addresses and GitHub Pages | Cloudflare and GitHub | owner must fill in if a domain was bought elsewhere | Nothing today. |
| Electron version pin | `package.json` `devDependencies.electron` is `^44.4.5` (the lock file fixes the exact version; 44.4.5 is installed). The Electron version is also written in `README.md` line 159 (44) and in lines 13 of `CLAUDE.md` and 354 of `README.md` (41, out of date). HF and Neumo pin `^41.2.0`. | Whoever builds | Each Electron major goes out of support after a few months (the schedule is not in the repository: **not confirmed**). A bump is a code change: rebuild the native modules, run `npm test` and `npm run e2e`, then a full release | An old Electron gets no security fixes, in an app that holds patient data. Installed apps keep the Electron they came with until a full release | Owner must fill in: who bumps it and how often. A developer runs the bump. Fix the old numbers in the two docs at the same time |
| Hard-coded years | Search run 2026-12-10 over `lib`, `public/js`, `packages/im/main.js`, `packages/shared-signing/lib` and the three Workers (`*.js`, `*.mjs`, `*.cjs`, `*.jsx`, tests and bundles left out). No year is used as a limit in the logic. What is left: (1) `public/js/tend-core.mjs` lines 27 and 47 use the current year, and the year before, when a lab text has no year. (2) Source labels such as `CLSI M100, 36.ª ed., enero 2026` in `public/js/cultivo-breakpoints.mjs` and `cultivo-intrinsic-resistance.mjs`, and the guideline names in `vpo-text.mjs` and `vpo-calc.mjs`. (3) Demo and tour data with 2026 dates (`pitch-demo-export.mjs` and `tour-*.mjs`). (4) The sample date `08/04/2026` in `lib/doc-generators/note-xml-fill.js` line 62 (not confirmed to be only a sample). (5) A comment in `lib/admin-rescue-key.mjs` names a plan file with a year in its path | Repository | (1) Bites in January: a lab without a year may be read as the old year. Which rule the lab parser uses today is **not confirmed**: the lab date rule takes the year from the report. (2) Bites when CLSI or EUCAST publish a new table: the cutoffs are not updated by themselves | (1) A wrong sample date. (2) Old resistance cutoffs shown as current. (3) to (5) none | Yearly in January: a developer reads the CLSI and EUCAST tables and changes the labels with the data. Check one lab paste with no year |
| Other paid plans | None found for the build. CI uses GitHub macOS runners (free for a public repository, **not confirmed**) | owner must fill in | owner must fill in | A private repository may make CI cost money. |

Developer tools such as Claude Code and Jev (`TYPESAFE_API_KEY`) are not
needed to build or run R+.

The admin rescue key and admin access code inside the app are not release
items. Their recovery steps are not written yet.

## 8. Three ways to hand this over

The owner has not chosen.

### A. Move everything to accounts of the hospital service

Do:

- Name one person and one backup. Make a GitHub organization, an Apple
  Developer account, and a Cloudflare account with a payment method.
- Move the repository. Change the old name in `scripts/release.js`,
  `scripts/publish-module.mjs`, `package.json` (`build.publish`),
  `lib/update-downgrade.mjs` and `.js`, `public/js/min-version-fetch.mjs` and
  `cloud/update-worker/src/origins.mjs`. Search for `mausalas99` to find more.
- Move the Cloudflare account, or move the Workers, data and secrets. If the
  `workers.dev` address changes, change it in `lib/update-feed.mjs` and `.js`,
  `public/js/features/cloud-sync/settings.mjs`,
  `public/js/features/platform/updater/state.mjs` and
  `public/js/equipos-cloud-config.mjs`. Search for `rmas-workersdev`.
- Ship a release with the new addresses **while the old ones still work**.
- Replace the Apple defaults. Plan one hand install on each Mac if the Apple
  team changes.
- Give the signing key to the new holder. Do one full release with them.

Breaks if nobody does it: installed apps keep the old addresses and lose
updates and sync when the old accounts close. A new Cloudflare or Apple bill
with no owner stops the service.

### B. Keep everything under the owner's name

Do:

- Keep paying Apple and Cloudflare. Check the card dates.
- Write the renewal dates in section 7 and set calendar reminders.
- Keep an offline copy of the signing key and the Worker secrets.
- Choose a trusted person for emergencies. Tell the service who to call.

Breaks if nobody does it: a failed payment stops sync. A lost Mac loses the
signing key. A locked GitHub account stops updates, with no working backup.
Nobody else can fix anything. The owner stays responsible for the service.

### C. Freeze R+ after one last stable release

Do:

- Publish and check the last release. Keep the installers in a second place.
- Decide about Nube. To keep sync: keep Cloudflare paid. To end it: tell
  users, export what they need, then close the Workers.
- Check what the app does with Nube and the update feed turned off **(not
  confirmed)**.
- Keep `min-version.json` and `NUBE_VERSION_GATE_ENABLED` from blocking the
  last version.
- Tell users there are no more fixes. Name who handles their data.

Breaks if nobody does it: new macOS or Windows versions may stop the app
**(not confirmed)**. Electron gets no security fixes. A ward change needs no code: Ajustes › Servicio
(`packages/core/public/js/features/settings-service-view.jsx`) edits wards and
rotation names. But the list does not reach other computers by itself. A person
must carry the exported settings file to each one. If Cloudflare stays and nobody pays,
sync stops without warning.
