# UI review 2026-12-07 — screens around the main work screens

Scope: first run, database unlock and login, recovery code, Ajustes (each panel), Mi perfil,
Respaldos (backup, restore, import, export), Equipos, admin panel and admin code, Nube panel,
Ayuda (help menu, Centro de ayuda, Aprender R+, feature hints), update and version text,
dialogs and messages, and the phone pages. Patient screens, «Servicio» and «Estado de R+» are out of scope.

## How this review was made (read first)

- **Images.** `.claude/settings.json` denies reading `e2e-artifacts/`. The owner then allowed the tours to
  save new screenshots in `.tmp/ui-review-around/shots/` (harness option `E2E_ARTIFACT_DIR`) and read them there.
  No old file was copied. The other evidence is **page state** read inside the running app: visible text, accessible names,
  Tab order, element boxes (size, cut text, sideways scroll), computed styles (button shapes, type
  sizes), and axe-core (WCAG 2.1 A/AA, serious and critical only). Each finding says where it comes from:
  - `image` = seen in a screenshot in `.tmp/ui-review-around/shots/` (`small/` holds 1000 px copies).
  - `page` = seen in page state (text, Tab order, sizes, axe).
  - `test` = seen in an E2E run result (check text), not in an image.
  - `code` = read in the source only, not seen in the app.
- App: the bundle on disk (8.6.2 + uncommitted work of other sessions), launched only through
  `packages/core/scripts/e2e/harness.mjs`, throwaway profile, synthetic data, local Nube Worker
  (`nube-worker.mjs`). Light and dark: by the app's own `dark` class and `theme` key.
- Throwaway tour scripts: `.tmp/ui-review-around/tour2.e2e.mjs`, `tour3.e2e.mjs` (R2 path) (+ `probe.mjs`). Raw probe data:
  `.tmp/ui-review-around/probes/*.json`. Screenshots: `.tmp/ui-review-around/shots/{local,local2,extra,nube,r2}/NN-<label>-light.png` and `-dark.png`.
  The "Screenshot" column names the label.
- Existing E2E runs (2026-12-07, `--no-build`): 14 of 18 pass. `backup-restore` 26/27, `admin-panel` 33/34,
  `nube-leave` 1/2, `nube-session-expired` needs a staging URL (not run).
- **Contrast:** my own probe could not read gradient backgrounds, so its numbers are not used. Only
  axe contrast results are in this file. Contrast on gradient or image backgrounds is **not proven**.
- The `ai-design-check` checker (`npx @enmera/ai-design-check`) is not installed. `npx` would download it,
  so it did not run. Its written rules were used.

Grades: 1 = bad, 5 = good. C = Clear, F = Fast, S = Safe, K = Consistent, A = Accessible, P = Complete.

## Screen grades

| Screen | C | F | S | K | A | P | Worst problem |
|---|---|---|---|---|---|---|---|
| First run: mode choice | 2 | 4 | 4 | 2 | 3 | 4 | Three names for the service and the word «equipo» means both "this computer" and "team" (A-07, A-08). |
| First run: Nube sign-up (3 sub-steps) | 2 | 3 | 3 | 3 | 4 | 3 | Step counter stays «Paso 2 de 3» on three screens; server address shown to the doctor (A-09, A-10). |
| First run: recovery code | 4 | 4 | 3 | 4 | 4 | 3 | Only «Copiar». No save to a file or print, and the code is never shown again (A-13). |
| First run: local only | 4 | 5 | 4 | 4 | 4 | 4 | Two clicks, clear. Header controls are live behind the setup screen (A-11). |
| App, empty state | 4 | 4 | 5 | 3 | 4 | 4 | Good next-step text. Scan lead 19.6 is already fixed. |
| Database unlock / boot errors | 3 | — | 3 | — | — | 3 | Messages say «Contacta soporte», but after Feb 2027 there is no support (A-14). |
| Ajustes › Apariencia | 3 | 5 | 5 | 2 | 2 | 3 | «Modo de vista» has one choice. Choice buttons are 23 px tall with 11 px text (A-20, A-21). |
| Ajustes › Respaldos | 1 | 3 | 1 | 3 | 3 | 3 | Auto-backup is off. Four names for "full backup". `.db` copy has no restore (A-03, A-04). |
| Ajustes › Laboratorio | 4 | 5 | 4 | 4 | 4 | 3 | Address field too narrow; no note on what fails while empty (A-57). |
| Ajustes › Documentos | 3 | 4 | 5 | 4 | 4 | 4 | Jargon: «Copiar prompt IA», «FIUX», «pancenso» (A-24). |
| Ajustes › Plantillas | 4 | 4 | 3 | 3 | 4 | 4 | «Restablecer en blanco» looks like plain text (A-54). |
| Ajustes › Seguridad | 4 | 4 | 4 | 4 | 4 | 4 | Raw folder path as text (A-26). |
| Ajustes › Aplicación | 2 | 4 | 2 | 4 | 4 | 4 | GitHub, «native binding», pre-release channel and 19 old versions offered to a doctor (A-23). |
| Ajustes › Zona de peligro + «Borrar» dialog | 2 | 4 | 1 | 4 | 4 | 3 | «Borrado completo» leaves patients behind. «Solo caché» deletes the backups (A-01, A-02). |
| Mi perfil (local only) | 2 | 4 | 4 | 2 | 4 | 3 | Nube-only controls for a local doctor; bottom is three columns, pick R2 is one (A-28, A-55). |
| Equipos (R2): team gate «Únete a un equipo» | 2 | 4 | 4 | 2 | 4 | 3 | Points to «Mi rotación → Explorar», which the next screen does not show (A-59). |
| Equipos (R2): «Equipo» view | 3 | 4 | 4 | 3 | 4 | 3 | Small card in a wide empty panel. All-caps heading (A-45, A-49). |
| Equipos: «Crear equipo» dialog | 3 | 4 | 4 | 3 | 3 | 3 | Escape does not close it. English bubble for an empty name (A-60, A-61). |
| Nube: sync offline | 2 | — | 2 | 3 | 2 | 2 | Only a thin red ring on one icon. No words (A-62). |
| Admin code dialog | 3 | 4 | 3 | 3 | 3 | 2 | English browser bubble for a short code; no message for a mismatch (A-30). |
| Admin panel (Nube) | 2 | 4 | 3 | 4 | 4 | 3 | «Clave de administración» here and «código de administración» in Mi perfil are two different secrets (A-46). |
| Nube quick look (⇄ popover) | 3 | 5 | 4 | 4 | 4 | 4 | Invite code shown with no label (A-40). |
| Nube panel: home | 3 | 4 | 3 | 3 | 4 | 4 | Title «Conexión · R+ Cloud», menu name «Nube y equipo» (A-08). |
| Nube panel: Opciones and 7 sub-views | 2 | 3 | 3 | 3 | 3 | 4 | «Dashboard», «URL del servicio», «QR internos»; dark contrast fail (A-41, A-42). |
| Nube messages (sync errors, session expired) | 2 | — | 3 | — | — | 3 | `clinicalOps`, «push», «ciclo de sync» in doctor text (A-34). |
| Ayuda menu («?») | 3 | 2 | 5 | 4 | 4 | 3 | Only two items. The help articles are behind «Atajos de teclado» (A-15). |
| Centro de ayuda | 3 | 3 | 5 | 3 | 2 | 3 | Text names old screens. Article pane not reachable by keyboard (A-16, A-17). |
| Atajos de teclado sheet | 4 | 4 | 5 | 3 | 4 | 4 | All-caps group titles (A-35). |
| Aprender R+ hub + tour dock | 4 | 4 | 5 | 3 | 2 | 4 | Tab leaves the dialog into the page behind (A-18). |
| Phone: R+ Móvil login | 2 | 3 | 4 | 3 | 2 | 2 | Wrong password shows nothing on screen; the error appears only after a later good login (A-44). |
| Phone: after login (empty sala) | 3 | 4 | 4 | 2 | 2 | 2 | Notice unreadable in dark mode; «+» half off screen; sideways scroll (A-50, A-51). |
| Phone: interno page, bad link | 4 | — | 5 | 3 | 4 | 3 | Clear line, but no R+ name or way back (A-58). |

## Findings

Severity: 1 = can lose data, lock the doctor out or cause a wrong action. 2 = slows or confuses. 3 = looks wrong.
Paths are under `packages/core/` unless they start with `.tmp/` or `e2e-artifacts/`.

| ID | Screen | What is wrong | Why it hurts the doctor | Sev | Source | Screenshot | Component | Fix | Status |
|---|---|---|---|---|---|---|---|---|---|
| A-01 | Zona de peligro › Borrar › «Borrado completo» | The dialog says «R+ se reiniciará vacío». After the wipe and restart, the census still holds both demo patients. | A doctor who wipes the laptop before handing it on believes the patients are gone. They are not. | 1 | test (`backup-restore` check «after «Borrar todo» the census is empty» FAIL; the test notes an open bug in `offline-wipe-all.test.mjs`: the wipe keeps `rplus-clinical.db`) | `e2e-artifacts/backup-restore/<run>/…-after-wipe.png` | `public/js/features/platform/offline.mjs`, `public/partials/modals/root.html` (`#rpc-wipe-modal`) | tiny (code fix, then copy stays) | already fixed (another session). Dialog text kept. `backup-restore` E2E checks the census is empty after the wipe. |
| A-02 | «Borrar» dialog › «Solo caché y temporales» | The option named "cache" deletes the pre-import backup, the auto-backups and the bitácora. | A doctor who wants to free space deletes the only backups. Nothing in the name says "backups". | 1 | page | `ui-review-around-local` `wipe-modal` | `public/partials/modals/root.html` (`#rpc-wipe-modal`) | tiny (rename to say "copias de seguridad automáticas", or keep backups out of this option) | fixed |
| A-03 | Ajustes › Respaldos | Auto-backup is off on a new install: status reads «Sin respaldos todavía · Auto-respaldo desactivado». First run never asks. | With no developer, a disk failure or a bad update loses every patient. Nothing reminds the doctor. | 1 | page | `ajustes-backup-sync` | `public/js/features/settings-backups-view.jsx`, `public/js/features/platform/import-backup/auto-backup.mjs` | tiny (default on, or one first-run question) | fixed |
| A-04 | Ajustes › Respaldos | Four names for a full backup on one panel: «Exportar Todo», «Importar Copia completa», «Copia de la base (.db)», «Copia en texto (JSON)». The `.db` copy has no restore in the app. | The doctor cannot tell which file brings everything back. A `.db` copy looks like the safest backup and cannot be restored without a developer. | 1 | page + code (no `.db` import path; see sibling note `p2-help-guide.md`, gap 3) | `ajustes-backup-sync`, `ajustes-backup-sync` bottom | `public/js/features/settings-backups-view.jsx` | board | fixed Seen on screen 2026-12-08, 1280 px: looks right; VPO is back after restore. |
| A-05 | Ajustes › Respaldos | «Exportar Todo» says «Pacientes, notas e indicaciones.» It does not say if labs, Manejo and Agenda are in the file. | The doctor cannot trust the backup is complete. | 2 | page | `ajustes-backup-sync` | `public/js/features/settings-backups-view.jsx` | tiny (after a check of what the file holds) | fixed |
| A-06 | Ajustes › Respaldos | 7 buttons have the same name «Exportar…» and 3 have «Importar…». No `aria-label` tells them apart. | A screen reader or voice control user hears 7 identical buttons. | 3 | page | `ajustes-backup-sync` | `public/js/features/settings-backups-view.jsx` | tiny | fixed |
| A-07 | First run, Mi perfil, Seguridad, Nube, «Borrar» dialog | «equipo» means "this computer" and also "my team". Example in Mi perfil: «Tus cambios se guardan en este equipo, pero no se comparten con tu equipo.» The computer is also «esta Mac», «esta computadora» and «este dispositivo». | A new doctor cannot tell if an action touches the laptop or the team. This matters most in «Borrar datos de R+ en este equipo». | 2 | page + code | `onb-welcome`, `ajustes-danger`, `wipe-modal` | `public/js/features/clinical-onboarding-view.jsx`, `public/js/features/profile-modal-view.jsx`, `public/partials/modals/root.html` | tiny (one word, «esta computadora», everywhere) | fixed |
| A-08 | First run, Ajustes, Nube panel, help | The shared service has four names: «Nube», «R+ Cloud», «Conexión», «LiveSync». Examples: card «Guardia con R+ Cloud» with body «… por Nube»; Ajustes «Activar guardia con R+ Cloud…» next to menu item «Nube y equipo ↗»; panel title «Conexión guardia» (screen-reader title «Conexión · R+ Cloud»); Ajustes banner «sin ⇄ LiveSync, Mi rotación ni sala compartida»; help «R+ Cloud (⇄ Conexión)». | Two names make the doctor think there are two things. Help search for one name misses the other. | 2 | page | `onb-welcome`, `ajustes-appearance`, `nube-home`, `help-search-respaldo` | `public/partials/modals/settings-dropdown.html`, `public/partials/modals/root.html`, `public/js/features/clinical-onboarding-view.jsx`, `public/js/features/settings-help/help-content.mjs` | tiny | fixed |
| A-09 | First run › Nube | The counter reads «Paso 2 de 3 · Perfil» on all three sub-screens (@usuario, nombre, rotación + contraseña). | The doctor sees no progress and does not know how many screens are left. | 3 | page | `onb-nube-user`, `onb-nube-name`, `onb-nube-rank` | `public/js/features/clinical-onboarding-shell.mjs` | tiny | fixed |
| A-10 | First run › Nube › contraseña | Under the password field: «Obligatoria en Sala / Torre HU. URL: http://127.0.0.1:9750». | A server address means nothing to a doctor and adds doubt at sign-up. | 2 | page (local Worker; a real build shows the real address) | `onb-nube-weak-pass` | `public/js/features/clinical-onboarding-forms-view.jsx` | tiny | fixed |
| A-11 | First run, all steps | The app header stays live behind the setup screen. Tab reaches ⌘K, Atajos, Mi Perfil, Aprender R+ and Ajustes before the mode cards. | The doctor can open Ajustes or Mi perfil before setup ends and get lost. Keyboard users must pass 9 stops first. | 2 | page (`tab-onb-welcome`) | `onb-welcome` | `public/js/features/clinical-onboarding-shell.mjs` | tiny (make header `inert` during setup) | fixed |
| A-12 | First run › Nube › contraseña | The rule «mínimo 10 caracteres» shows only after a failed «Guardar perfil». | One extra failed try for each new doctor. | 3 | page | `onb-nube-rank`, `onb-nube-weak-pass` | `public/js/features/clinical-onboarding-forms-view.jsx` | tiny | fixed |
| A-13 | First run › recovery code | The only action is «Copiar». The text says «No lo volveremos a mostrar.» | A copied code is easy to lose. A lost code plus a forgotten password means no way back into the Nube account (sibling note `p2-help-guide.md`, gap 7). | 2 | page | `onb-recovery` | `public/js/features/clinical-onboarding-view.jsx` | tiny (add «Guardar como archivo» / print) | fixed |
| A-14 | Database unlock and boot errors | Messages say «Faltan metadatos de cifrado… Contacta soporte o restaura un respaldo.» and «La recuperación no está disponible para esta base de datos.» | After Feb 2027 there is no support. The message gives no step the doctor can do. | 2 | code | — | `public/js/features/db-unlock-errors.mjs` | tiny | fixed |
| A-15 | Ayuda menu («?») | The menu has only «Atajos de teclado» and «Aprender R+». The Centro de ayuda (24 articles, including the six «A cargo:» guides) opens only from Atajos › «Centro de ayuda completo», from Aprender R+ › «Buscar en el centro de ayuda», or from the Ajustes top bar. | The person in charge after Feb 2027 will not find the «A cargo» guides. It takes 3 clicks under a name that says "keyboard shortcuts". | 2 | page | `help-menu`, `help-center` (extra run) | `public/partials/chrome/header.html`, `public/js/features/settings-help/shortcuts-modal.mjs` | tiny (add «Centro de ayuda» to the menu) | fixed |
| A-16 | Centro de ayuda | Article text names screens that do not exist now: «Ajustes → Respaldos, sync y recuperación» (now «Respaldos»), «R+ Cloud (⇄ Conexión)», «paquete sync», «exportar/importar JSON». Learn module «Equipo (LiveSync)». | The doctor follows the help and cannot find the place it names. | 2 | page | `help-search-respaldo` | `public/js/features/settings-help/help-content.mjs`, `public/partials/chrome/header.html` | tiny | fixed |
| A-17 | Centro de ayuda | axe serious: `#help-article-content` scrolls but cannot get keyboard focus (`scrollable-region-focusable`). Empty search leaves a `listbox` with no options (`aria-required-children`). | A keyboard user cannot scroll a long article. | 2 | page (axe) | `help-center`, `help-search-empty`, `help-article-acargo` | `public/partials/chrome/header.html`, `public/js/features/settings-help/help-content.mjs` | tiny | fixed |
| A-18 | Aprender R+ hub | Tab leaves the open dialog after 7 stops and goes to `#btn-sidebar-auto-hide` and `#patient-search` behind it. | Keyboard focus is lost behind the dialog. | 2 | page (`tab-learn-hub`) | `help-aprender-r-` | `public/js/features/settings-help/learn-hub.mjs` | tiny | fixed |
| A-19 | Aprender R+ hub | «1 pasos · ~1 min». | Looks careless. | 3 | page | `help-aprender-r-` | `public/js/features/learn-hub-view.jsx` | tiny | fixed |
| A-20 | Ajustes › Apariencia | «Modo de vista» offers one choice only («Normal»). | A dead control. The doctor looks for the other choice. | 3 | page | `ajustes-appearance` | `public/js/features/settings-appearance-view.jsx` | tiny (remove the row) | fixed |
| A-21 | Ajustes › Apariencia | 11 choice buttons (Tema, Tamaño de texto, Alto contraste, Animaciones) are 23 px tall with 11 px text. Ajustes text buttons use 11–12 px text. | Under the 24 px target size. Hard to read for tired eyes. | 3 | page | `ajustes-appearance` | `public/js/features/settings-appearance-view.jsx`, `public/styles/settings.css` | tiny | fixed |
| A-22 | All screens in scope | 26 different button looks were measured (height 23–44 px, text 11–16 px, corners 6 px, 8 px, 20 px, 28 px, pill). Inside one Ajustes panel: 32 px pill, 23 px pill, 36 px «Cerrar» with 8 px corners. Help menu items have 8 px corners. | No one look per element. Text buttons that are not pills break the owner's rule. | 3 | page | all | `public/styles/settings.css`, `public/partials/chrome/header.html` | board | not fixed: board item, not in the 13 owner picks built here |
| A-23 | Ajustes › Aplicación | Doctor-facing text: «Pre-releases incluye borradores de GitHub», «(p. ej. «native binding»)», «Solo versiones con instalador en GitHub Releases», «Enviar telemetría anónima… Activado por defecto». A list of 19 old versions with «Restaurar versión seleccionada». | One wrong pick moves the doctor to a test build or an old version. The words need a developer. | 2 | page | `ajustes-updates` | `public/js/features/settings-app-view.jsx` | board | not fixed: board item, not in the 13 owner picks built here |
| A-24 | Ajustes › Documentos | «Ocultar «Copiar prompt IA»» (on by default, so on = hidden: a double negative), «FIUX es fijo», «Incluye pancenso». The VPO calculator on/off switch lives here. | Words a new doctor does not know. A feature switch in the wrong place. | 3 | page | `ajustes-documents` | `public/js/features/settings-documents-view.jsx` | tiny | fixed |
| A-25 | Ajustes › Respaldos | «Deshacer última operación — Usa una copia en memoria del momento previo.» It does not say the copy is lost when R+ closes. Also «Paquete sync», «passphrase», «JSON», «bitácora» in doctor text. | The doctor may trust an undo that is gone after a restart. | 2 | page | `ajustes-backup-sync` | `public/js/features/settings-backups-view.jsx` | tiny | fixed |
| A-26 | Ajustes › Seguridad; «Borrar» dialog | «Carpeta de datos» shows the full raw folder path as text. The dialog says «conserva el hash del PIN». | Developer words. | 3 | page | `ajustes-security`, `wipe-modal` | `public/js/features/settings-security-view.jsx`, `public/partials/modals/root.html` | tiny | fixed |
| A-27 | «Borrar» dialog | It says «Se registrará en la bitácora antes de borrar.» Both options then delete the bitácora. Title says «este equipo», the confirm says «esta computadora». | The dialog contradicts itself in the one place where trust matters most. | 3 | page | `wipe-modal` | `public/partials/modals/root.html` | tiny | fixed |
| A-28 | Mi perfil, local-only install | It shows Nube-only parts to a doctor with no Nube: «Sala de guardia… pasas a la sala en Nube», «+ Crear equipo», «Tengo un código», «Médico tratante: Elige de tu equipo en Nube», «Privilegios de administración». The user name shows as «@local_8ae3d43e0a». | The doctor tries controls that cannot work without Nube. | 2 | page | `perfil-local` | `public/js/features/profile-modal-view.jsx` | board | fixed Seen on screen 2026-12-08, 1280 px: looks right. |
| A-29 | Mi perfil | «Rango clínico» offers R1, R2, R3. First run offers R1–R4. | Two lists for one value. An R4 cannot find their rank later. | 3 | page | `perfil-local`, `onb-nube-rank` | `public/js/features/profile-modal-view.jsx` | tiny (or a note that R4 needs the admin code) | fixed |
| A-30 | Admin code dialog | With a 2-letter code, «Guardar y activar» shows the browser's own English bubble: «Please lengthen this text to 6 characters or more (you are currently using 2 characters).» A different repeat gets no message on the page. | English in a Spanish app, and no answer for a mismatch. | 2 | image + page | `local2` `admin-code-mismatch` | `public/js/features/clinical-teams/shared.mjs`, `public/partials/modals/root.html` | tiny | fixed |
| A-31 | Admin panel › Registro | An entry reads «Rev. 1 · 1 KB · settings/4e958b09-be16-495d-8971-af48ef653ad2». | A raw key path. The size and revision mean nothing to the doctor. | 3 | test (`admin-panel` check «Registro names the person, not a user ID» FAIL) | `e2e-artifacts/admin-panel/<run>/` | `public/js/features/cloud-sync/panel-admin-html.mjs` | tiny | fixed |
| A-32 | Phone › R+ Móvil login | axe serious `label`: the «Contraseña» `<label>` is not tied to `input[data-cloud-login-pass]`. The other fields in the file use the same untied labels. | A screen reader reads an unnamed password field. Taps on the label do not focus the field. | 2 | page (axe, first tour run) | `ui-review-around` `phone-login` | `public/js/features/cloud-mobile/login-ui-view.jsx` | tiny | fixed |
| A-33 | Phone › lab sync notes | «Sin contacto estable con Nube (Failed to fetch / red intermitente)… usa Forzar pull…», «El último pull no trajo labSidecars…». | English and developer words on a ward phone. | 2 | code (scan lead 8.12 confirmed in source) | — | `public/js/features/cloud-mobile/lab-sync-diagnostics.mjs` | tiny | fixed |
| A-34 | Nube sync messages | «Desaparecerá de Integrantes al sincronizar clinicalOps con la sala.», «Labs en un solo push (R+ antiguo)», «El último ciclo de sync falló», «Configura la URL del servicio en ⇄ → Avanzado.» | The doctor cannot act on these words. | 2 | code | — | `public/js/features/clinical-teams/teams-roster-manage.mjs`, `public/js/features/cloud-sync/cloud-sync-diagnostics-human-issues.mjs`, `public/js/features/cloud-sync/cloud-nube-fix-guides.mjs` | tiny | fixed |
| A-35 | Atajos de teclado sheet; tour dock | All-caps titles: «PESTAÑAS PRINCIPALES», «MODOS DE TRABAJO», «RUTA RÁPIDA». Row «Importar JSON · sobrescribir conflictos». | All-caps is harder to read. Developer words. | 3 | page | `help-atajos-de-teclado`, `tour-dock` | `public/js/features/settings-help/shortcuts-modal.mjs` | tiny | fixed |
| A-36 | Header | The help button is named «Aprender R+» during first run and «Ayuda» after. | One control, two names. | 3 | page | `onb-welcome`, `app-empty-local-body` | `public/partials/chrome/header.html` | tiny | fixed |
| A-37 | Header | The date «Abrir calendario» control is 8 × 8 px. | Too small to hit. | 3 | page | `onb-welcome` | `public/partials/chrome/header.html` | tiny | fixed |
| A-38 | First run, Nube sign-up | «Recuperar mi usuario», «Ya tengo cuenta Nube» and «Cambiar modo» show on every sub-screen under the form, after the main button. | Three extra links on each step slow the doctor and invite a wrong path. | 3 | page | `onb-nube-user` | `public/js/features/clinical-onboarding-forms-view.jsx` | tiny | fixed |
| A-39 | Nube panel | Home has «Salir de la sala» right under «Código para invitar · Copiar». | A slip next to a common button. The confirm step was not seen (the `nube-leave` E2E stopped early). | 2 | page | `nube-home` | `public/js/features/cloud-sync/panel-conexion-view.jsx`, `public/js/features/cloud-sync/panel-conexion-handlers.mjs` | tiny | fixed |
| A-40 | Nube quick look | The invite code (6 letters) shows with no label: «Sala 1 Diciembre 2026 B6G6KB En espera 0». «En espera 0» is not explained. | The doctor does not know what the code is for. | 3 | page | `nube-popover` | `public/js/features/cloud-sync/cloud-sync-header-chrome.mjs` | tiny | fixed |
| A-41 | Nube › Opciones | Row names: «Diagnóstico nube — Dashboard de estado y alertas», «Avanzado — URL del servicio», «QR internos — Vitales desde el celular por sala», «Equipo y administración › Equipo, cuenta y administración». «Avanzado» holds an editable server address with «Guardar» and no warning. «Diagnóstico nube» offers «Forzar sync» and «Informe técnico (soporte)». | English and developer words. A label that repeats itself. One wrong edit of the address stops all sync. | 2 | page | `nube-options` | `public/js/features/cloud-sync/panel-conexion-view.jsx` | tiny | fixed |
| A-43 | Phone › R+ Móvil login (390 px) | On screen the app behind the login card is covered (image). But it is still in the page: Tab goes through the app header (⇄, theme, area tabs) before the login fields, and a screen reader reads «Actualizar labs», «+ Agregar» and «la lista de la izquierda». The «Entrar» button touches the password field with no gap and looks less important than the «Entrar» tab above. | Keyboard and screen-reader users meet the hidden app first. The main button does not look like the main button. | 3 | page + image | `nube` `phone-login` | `public/js/features/cloud-mobile/login-ui.mjs`, `public/js/features/cloud-mobile/login-ui-view.jsx` | tiny (make the app `inert` while the card shows) | fixed |
| A-44 | Phone › login | Login errors do not show during login. After a wrong password the screen does not change (image): the toast «Usuario o contraseña incorrectos.» is behind the login card. It shows **after** the next, good login, at the bottom of the app. | A doctor with a wrong password gets no answer and tries again. After a good login, the old error says it failed. | 2 | image + page | `nube` `phone-login-wrong`, `phone-after-login` | `public/js/features/cloud-mobile/login-ui.mjs` | tiny | fixed |
| A-45 | Nube › Opciones › Equipo (R4, no team) | «No hay otros equipos en Sala 1. Los tuyos aparecen arriba.» Nothing is above. All-caps «EXPLORAR · SALA 1», «OTRAS OPCIONES». Row «Directorio LAN». | The doctor looks for teams that are not there. «LAN» is a developer word. | 3 | page | `ui-review-around-nube3` `nube-view-equipo` | `public/js/features/clinical-teams/` (browse view), `public/js/features/cloud-sync/panel-conexion-view.jsx` | tiny | fixed |
| A-46 | Nube › Administración; Mi perfil | Two secrets with almost the same name: «Clave de administración (solo esta sesión) para promover tu cuenta» in the Nube admin view, and «código de administración» in Mi perfil › Privilegios. «Promover a admin» is an anglicism. | The person in charge after Feb 2027 will mix them up. Each one is lost in a different way (sibling note `p2-help-guide.md`, gaps 1 and 5). | 2 | page | `nube-view-admin`, `admin-code-setup` | `public/js/features/cloud-sync/panel-admin-html.mjs`, `public/js/features/clinical-teams/shared.mjs` | tiny (rename one, and say in one line what each one opens) | fixed |
| A-47 | Nube › QR internos | Each sala row reads «Activo Activo» and offers «Rotar token». | Repeated word. «token» is a developer word; the doctor cannot tell that it breaks the printed QR. | 3 | page | `nube-view-interno-qr` | `public/js/features/cloud-sync/panel-conexion-view.jsx` | tiny | fixed |
| A-48 | Ajustes › Respaldos | After «Todo › Exportar…» the status card still reads «Sin respaldos todavía». (The empty profile gave a clear red toast: «Respaldo descargado sin pacientes. Si esperabas datos, revisa la lista y exporta de nuevo.») | The doctor makes a backup and the screen says there is none. Manual exports are not counted. | 2 | image | `local` `respaldos-after-export` | `public/js/features/settings-backups-view.jsx` | tiny | fixed |
| A-49 | Nube panel | The panel changes width between views: home and «Opciones» are about 750 px wide; «Equipo» and «Administración» fill the window. In «Equipo», the row «Cambiar de rotación» starts with an empty circle that looks like a radio button. Codes and values use a monospace font («3F9C6X», «ahora», «@demo_revisor», and «8.6.2» in Aplicación). | The window jumps as the doctor moves. A row looks like a choice, not a link. Two fonts for plain text. | 3 | image | `nube-options`, `nube-view-equipo`, `nube-view-admin`, `nube-popover` | `public/js/features/cloud-sync/panel-conexion-view.jsx`, `public/js/features/cloud-sync/panel-admin-html.mjs` | board | not fixed, part: one width and plain fonts done. The «Cambiar de rotación» ring is the app-wide collapse marker. Owner call. Seen on screen 2026-12-08, 1280 px: panel width is steady; ring marker on «Cambiar de rotación» stays. |
| A-50 | Phone › after login (dark) | The notice «Sin pacientes en la nube. En el Mac del turno deja R+ abierto unos 20 s…» is a light box with light text in dark mode. It cannot be read. | The one next step on an empty phone is invisible at night. | 2 | image | `nube` `phone-after-login` dark | `public/js/features/cloud-mobile/` (empty-sala notice) and its mobile style | tiny | fixed |
| A-51 | Phone › after login (390 px) | The notice box covers the top right. The green «+» button sits half off the right edge. A sideways scroll bar shows at the bottom. | The doctor cannot reach «+» and the page slides sideways. | 2 | image | `nube` `phone-after-login` | mobile styles (`public/styles/`, copied to `cloud/sync-pages/public/mobile/styles/`) | tiny | fixed |
| A-52 | First run › recovery code dialog | «Continuar» is a white secondary button. «Copiar» is plain grey text, not a button. | The main step and the copy action do not look like actions. | 3 | image | `nube` `onb-recovery` | `public/js/features/clinical-onboarding-view.jsx` | tiny | fixed |
| A-53 | Nube › Administración (R4, not admin) | It opens with a red error «Se requiere rol admin o clave de administración.» before any action, and shows all admin tabs (Salas, Pacientes, Usuarios, Solicitudes, Registro, Zona de peligro). «Guardar clave» is plain text next to the primary «Promover a admin»; the order of the two steps is not said. | An error with no mistake. Tabs that cannot work. The doctor does not know which button comes first. | 3 | image | `nube` `nube-view-admin` | `public/js/features/cloud-sync/panel-admin-html.mjs` | tiny | fixed |
| A-54 | Nube sub-views, Plantillas, recovery dialog | Actions drawn as plain grey text, not as buttons: «Mostrar QR», «Rotar token» (QR internos), «Código de recuperación», «Cerrar sesión Nube» (Cuenta), «Guardar clave» (Administración), «Restablecer en blanco» (Plantillas), «Copiar» (recovery code). | The doctor cannot tell what can be clicked. «Restablecer en blanco» resets the formats but looks like a note. | 3 | image | `nube-view-interno-qr`, `nube-view-cuenta`, `nube-view-admin`, `local` `ajustes-templates`, `onb-recovery` | `public/js/features/cloud-sync/panel-conexion-view.jsx`, `public/js/features/cloud-sync/panel-admin-html.mjs`, `public/js/features/settings-templates-view.jsx` | board | fixed Seen on screen 2026-12-08, 1280 px: looks right. |
| A-55 | Mi perfil | The top is one column (name, Sala de guardia chips, Equipo). The bottom is three columns side by side: «Mi cuenta», «Modo de trabajo», «Equipo en el censo». The pick note says Mi perfil R2 is one column. | Does not match the pick. Three narrow columns wrap labels into 3 lines («Privilegios de administración», «Servicio predeterminado»). | 3 | image | `local2` `perfil-local` | `public/js/features/profile-modal-view.jsx` | board (check against the R2 artboard first) | fixed |
| A-56 | Toasts | The red toast «Respaldo descargado sin pacientes…» stays on screen until closed. It was still there minutes later over Mi perfil and the admin code dialog. | Old errors sit over new screens and look like new errors. | 3 | image | `local2` `perfil-local`, `admin-code-mismatch` | toast code in `public/js/` (`showToast`) | tiny | fixed |
| A-57 | Ajustes › Laboratorio | The portal address field is about 125 px wide and shows only the placeholder «https://…/index.aspx». A new install has it empty. The panel does not say what fails while it is empty. | The doctor cannot read a long address in the field and does not know «Actualizar labs» needs it. | 3 | image | `local` `ajustes-laboratorio` | `public/js/features/settings-lab-view.jsx` | tiny | fixed |
| A-58 | Phone › interno page, bad link | Only one red line: «Enlace inválido. Escanea el QR de tu sala.» No R+ name, no way back. | The intern does not know which app this is. | 3 | image | `nube` `phone-interno` | `cloud/sync-pages/public/interno/interno-app.mjs` (built file; source not traced) | tiny | fixed |
| A-59 | Equipos (R2) › team gate «Únete a un equipo» | The text says «En Mi rotación → Explorar verás equipos…» and «Listo. Abre Mi rotación…». The button opens a panel titled «Equipo» with the heading «EQUIPOS EN SALA 1». There is no «Mi rotación» title and no «Explorar» tab. «Listo.» shows before the doctor has a team. | The doctor looks for words that are not on the next screen, and «Listo» says the job is done when it is not. | 2 | image | `r2` `team-gate`, `mi-rotacion` | `public/js/features/clinical-onboarding-view.jsx` | tiny | fixed |
| A-60 | Equipos › «Crear equipo» dialog | Escape does not close the dialog. The Escape handler closes only the users, admin code and teams panels (`teams-roster-modal-chrome.mjs` lines 50–68). In the tour, the dialog also stayed open after a «Cancelar» click, and blocked the next steps (not checked by hand). | A doctor who opens it by mistake has one way out. Other R+ dialogs close with Escape. | 2 | page + code | `r2` `create-team` | `public/js/features/clinical-teams/teams-roster-create-view.jsx`, `teams-roster-modal-chrome.mjs` | tiny | fixed |
| A-61 | Equipos › «Crear equipo» dialog | «Crear equipo» with an empty name shows the browser's own English bubble «Please fill out this field.» The label «Nombre del equipo (residente líder)» with the hint «Dr. Gutiérrez» does not say if this is a team name or a person. | English in a Spanish app (same cause as A-30). The doctor may type a team name where a person is meant, or the other way round. | 3 | image | `r2` `create-team-empty` | `public/js/features/clinical-teams/teams-roster-create-view.jsx` | tiny | fixed |
| A-62 | Nube › sync offline (Worker stopped) | When the Nube server stops, only the header Nube icon changes: it gets a thin red ring. The page shows no words. The team gate still says «Tu perfil y Nube están listos». | The doctor keeps working and does not know the work is not sent. The red ring is the only sign, and color alone fails WCAG 1.4.1. | 2 | image | `r2` `sync-offline` | `public/js/features/cloud-sync/cloud-sync-header-chrome.mjs` | board | fixed Seen on screen 2026-12-08, 1280 px: looks right («Sin conexión» pill). |
| A-63 | Toasts after Nube sign-up | Three success toasts show at once and stack: «Sala nube lista», «Nube sincronizada.», «Perfil guardado.» They cover the bottom right of the team gate. | Three messages for one action is noise. The doctor learns to ignore toasts, also the red ones. | 3 | image | `r2` `team-gate`, `mi-rotacion` | `public/js/features/cloud-sync/ensure-turn-room.mjs` | tiny | fixed |
| A-42 | Nube › Opciones (dark) | axe serious `color-contrast` on the meta line of «Diagnóstico nube». | Low contrast text in dark mode. | 3 | page (axe) | `nube-options` dark | `public/js/features/cloud-sync/panel-conexion-view.jsx` (`.cloud-sync-options-row-meta`) | tiny | fixed |

## Top 10 by harm

1. **A-01** «Borrado completo» does not delete the patients, but says it does.
2. **A-02** «Solo caché y temporales» deletes the backups.
3. **A-03** Auto-backup is off on a new install, and nothing asks.
4. **A-04** Four names for a full backup; the `.db` copy cannot be restored in the app.
5. **A-15** The «A cargo» help guides are hidden behind «Atajos de teclado».
6. **A-23** Aplicación offers pre-release builds and 19 old versions in developer words.
7. **A-07** «equipo» means both "this computer" and "team", also in the wipe dialog.
8. **A-14** Unlock errors say «Contacta soporte»; there will be no support.
9. **A-13** Recovery code can only be copied, and is never shown again.
10. **A-44** Phone login: a wrong password shows nothing on screen.

Next in line: A-08 (four names for one service), A-62 (offline shown only by a red ring), A-50 (phone notice unreadable in dark).

## Counts

| Severity | Count |
|---|---|
| 1 | 4 |
| 2 | 28 |
| 3 | 31 |
| All | 63 |

| Status (2026-12-08) | Count |
|---|---|
| fixed | 59 |
| already fixed | 1 |
| not fixed | 3 |

## What is good (keep)

- Empty patient list now gives a next step (scan lead 19.6 is fixed).
- «Usuario inválido. Usa 3–32 letras minúsculas (a-z, 0-9, _)…» is a clear error with an example.
- Local-only setup is two clicks.
- «Zona de peligro» offers «Ir a Respaldos primero». Full wipe asks to type BORRAR. Escape closes the wipe dialog.
- No control without an accessible name was found on any probed screen. A focus mark (outline or shadow) was on every Tab stop checked.
- The Nube panel keeps Tab inside itself.
- axe found no serious issue on first run, Ajustes, Mi perfil or the admin code dialog.

## Screens seen as images

All screens on the list below "Could not see" were seen as images, in light and dark.
Ajustes matches pick A. Mi perfil does not match pick R2 (A-55).
Shots: `.tmp/ui-review-around/shots/{local,local2,extra,nube,r2}/`.

## Could not see

| Screen or state | Cause |
|---|---|
| Contrast on gradient or image backgrounds | Only axe results are used. axe skips those. Checked by eye in the images only. |
| Session expired screen | `nube-session-expired.e2e.mjs` needs `STAGING_URL`. The brief forbids staging and real servers. Copy read in code only. |
| Database unlock overlay | The test profile unlocks by itself (`db-unlock` E2E 7/7). The overlay never shows in a tour. Copy read in code. |
| Join code: wrong code message | The tour could not close the «Crear equipo» dialog (A-60). The next steps were blocked. |
| «Salir de la sala» confirm | Same cause as above. The `nube-leave` E2E also stops: `#btn-clinical-team-create-open` not found. |
| Rotate code, owner key, sala switch | Their E2E tests pass. Not probed in a tour. |
| Restore and import dialogs | Covered by `backup-restore` and `prompt-dialogs` tests (pass). Not probed. |
| Update available / downloading messages | The dev build skips the update check («application is not packed»). |
| Feature hint bubbles | `feature-hints` E2E passes 48/48. Not probed. |

The last tour mark that failed («nube local view») is not an app bug. In local-only mode the ⇄ button
`#btn-header-team-sync` is hidden by design, so the tour click timed out.
