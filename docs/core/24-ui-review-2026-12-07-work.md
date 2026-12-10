# UI review — work screens (2026-12-07)

Scope: the main work screens of R+, with synthetic patients only. Findings only. No product code was changed.
Method: E2E harness tours (`LINT_UI=1`, axe-core on each shot), throwaway tours in `.tmp/ui-review-work/`, and the `@enmera/ai-design-check` checker.
Screenshot paths are relative to `.tmp/ui-review-work/shots/` (ignored folder, not committed).

Status: complete for the screens listed in section 1. Gaps are in section 5.

## 1. Screen grades (1 = bad, 5 = good)

| Screen | Clear | Fast | Safe | Consistent | Accessible | Complete | Worst problem |
|---|---|---|---|---|---|---|---|
| Patient list / sala | 3 | 4 | 1 | 3 | 3 | 3 | "×" on a card deletes the patient at once, with no confirm and no undo |
| Sidebar | 2 | 4 | 2 | 3 | 3 | 4 | Names shortened to first + last word («DEMO GARZA») |
| Top bar | 2 | 3 | 3 | 2 | 2 | 4 | Cut labels («Eventual.», «Indic.») and a hover menu that covers the name |
| Resumen | 3 | 4 | 2 | 3 | 3 | 3 | Vitals show «toma 12:00 a.m.» for vitals typed at 15:47 |
| Labs paste | 4 | 4 | 3 | 3 | 3 | 4 | «Importar SOME» uses the copy icon |
| Labs day view / ⋯ menu | 3 | 4 | 2 | 3 | 3 | 3 | Delete actions mixed with view toggles, grey not red |
| Tablas del reporte | 1 | 3 | 1 | 2 | 3 | 2 | Columns mixed up: values and ranges in the wrong columns |
| Tendencias | 3 | 4 | 4 | 3 | 3 | 3 | Empty state has no action |
| Diagramas | 3 | 4 | 4 | 3 | 2 | 4 | Labels about 7px |
| Cultivos | 4 | 4 | 4 | 3 | 3 | 4 | First card stretched with empty space |
| Manejo / receta | 2 | 3 | 1 | 3 | 2 | 3 | Dose and frequency cut («1 g IV c/...») |
| Med-admin grid | 1 | 3 | 1 | 3 | 2 | 3 | 3 identical «INSULINA HUMANA RA...» rows |
| Estado actual / Registro | 3 | 3 | 1 | 3 | 3 | 3 | «Alerta» and «Sin datos» set by default, sent to the nota |
| Indicaciones | 3 | 3 | 3 | 2 | 2 | 3 | Primary button in another place than Nota |
| Nota de evolución | 3 | 4 | 3 | 2 | 2 | 3 | Past-notes modal see-through, text overlaps |
| Listado | 3 | 3 | 2 | 2 | 3 | 3 | Keeps an old date (16/09/2026 07:30) |
| Censo dialog / PDF | 3 | 4 | 3 | 2 | 2 | 4 | Escape does not close it; two modals stack |
| Pendientes | 3 | 4 | 4 | 3 | 2 | 3 | «QUIEN» shows dev id «@local_89b1b98f22» |
| Agenda | 3 | 4 | 2 | 4 | 3 | 4 | Next week repeats this week's procedures (tour check); cards cut the patient |
| Interconsulta | 3 | 4 | 3 | 2 | 2 | 4 | «Asignar» is two things; 52×13px buttons |
| Guardia handoff | 2 | 4 | 1 | 3 | 3 | 3 | «Sin labs» covers «No reanimar» on the census card |
| VPO | 3 | 4 | 3 | 3 | 3 | 3 | Empty fields show nothing; «Copiar valoración completa» works with no data |
| Guardia start | 3 | 4 | 2 | 3 | 3 | 4 | «Sala 1» is pre-picked while the text says «Elige» |

## 2. Findings

Severity: 1 = can lose or hide data or cause a wrong action. 2 = slows or confuses. 3 = looks wrong.
Component paths are relative to `packages/core/`.

| ID | Screen | What is wrong | Why it hurts | Sev | Screenshot | Component | Fix |
|---|---|---|---|---|---|---|---|
| W-01 | Sala cards | «×» on a card deletes the patient at once. No confirm. Toast «1 paciente eliminado» has no Deshacer. Button is 13px, next to Archivar. | One misclick loses a patient | 1 | gaps/12-card-delete-confirm.png | public/js/features/patients-select.mjs:346, patients-card-html.mjs:79 | tiny |
| W-02 | Guardia handoff | «Sin labs» text covers «Bueno» and «No reanimar» on the census card. Tour checks for 🚫 No reanimar failed. | Code status cannot be read | 1 | guardia-handoff/03-r2-census-after-handoffs.png | guardia census card CSS | tiny |
| W-03 | fixed (parser) | Root cause: the parser did not read one tab-separated line per study. Now one row per study. The table view (variant A) belongs to the design-board session. |
| W-04 | Manejo | Rows cut dose and frequency («Meropenem Día 6 1 g IV c/...», «40 mE...»). | Dose hidden | 1 | manejo-receta/10-manejo-rich.png | Manejo row CSS | tiny |
| W-05 | design-board session | Variant A built there. This session only did W-35 CSS. |
| W-06 | Estado actual | «Alerta» and «Sin datos» set by default with no input, then sent to the nota. | Note states a finding nobody checked | 1 | estado-actual-stress/01-alfa-empty.png | estado-actual panel defaults | tiny |
| W-07 | Sidebar | Names shortened to first + last word («DEMO GARZA», «DEMO UNO»). | Wrong-patient risk | 1 | sala-view, refactoring-ui-tour shots | sidebar name formatter | tiny |
| W-08 | Labs ⋯ menu | «Eliminar este día» / «Eliminar todos los estudios» grey, mixed with view toggles. Undo is in source but not in the built bundle. | Mass delete next to harmless toggles | 1 | gaps2 lab-menu shot | `#lab-bar-more` menu | tiny |
| W-09 | Censo dialog | Escape does not close it. It stays open across navigation. Two modals stack (censo over preview). | Confusing, blocks the screen | 2 | gaps/ censo shots, cultivos/05-censo-preview.png | censo export dialog | tiny |
| W-10 | Resumen | Vitals show «toma 12:00 a.m.» for vitals typed at 15:47 (Registro uses 00:00 «Turno en curso», hint hidden). Two time formats. I/O tile shows «0» where others show «—». | Time of vitals reads wrong | 2 | resumen-glance shots | estado-actual-panel-registro.mjs:374 | tiny |
| W-11 | fixed | A local-only device id («@local_…») never shows as the creator. Real usernames and «De @user» handoffs stay. «Volver al resumen» removed. |
| W-12 | design-board session | Built there. This session also changed the doc bar and saved toast before the hand-over. Hunks listed to the coordinator. Not fixed here: dialog focus trap. |
| W-13 | Nota | Past-notes modal see-through, text overlaps. | Old note unreadable | 2 | nota-evolucion/03-past-notes.png | past-notes modal | tiny |
| W-14 | design-board session | Owner gave it to the board session. This session already renamed «Salida rápida», «Desde censo» and the helper list. Hunks listed to the coordinator. |
| W-15 | Top bar | Cut labels at 1280px («Eventual.», «Meds», «Estado», «Indic.», «IC»). Many icon-only buttons. IC sidebar cuts servicio («Tra…»). | Hard to learn | 2 | top-bar shots | top bar | board |
| W-16 | Top bar | Area menu opens on hover, stays open, covers the patient name. | Hides who is open | 2 | top-bar/03, refactoring-ui-tour | area menu | tiny |
| W-17 | Interconsulta | «Es seguimiento» looks like a status on «Nueva» rows. «Recibida» is an underlined link. 52×13px buttons. | Status misread | 2 | interconsulta-triage shots | IC board | tiny |
| W-18 | Listado | Old date kept. «Elegir fecha» placeholder on 2 lines. Right fields cut at card edge. | Wrong date on export | 2 | listado shots | listado form | tiny |
| W-19 | fixed | «Pegar receta» uses the clipboard icon. ⇆ has a label. Diet pill: no CSS caps; its text is the SOME diet the doctor typed (e.g. «BLANDA PICADA…»), so it stays as typed; «kcal · g proteína» are already lower case. No change, by the rule. |
| W-20 | Empty sala | Offers «Buscar en la lista» with 0 patients. Two add buttons. Does not point to SOME paste. | Slows first use | 2 | gaps/ empty-sala | sala empty state | tiny |
| W-21 | Tendencias | Empty text says «sets de laboratorio», no action. | Dead end | 2 | lab-trends shots | trends empty state | tiny |
| W-22 | Diagramas | Labels about 7px. | Unreadable | 2 | gaps2 diagramas shot | lab diagrams modal | tiny |
| W-23 | Registro | «mmhg» (should be «mmHg»). «/» overlaps TAS/TAD boxes. Footer has 4 buttons. | Looks broken | 2 | estado-actual shots | registro panel | tiny |
| W-24 | All | Tracked uppercase headings (RESULTADOS, ALTERADOS, ACTIVOS…). Mono font in sidebar meta. 33 checker hits. | Off the design rules | 3 | many | CSS | board |
| W-25 | All | Title Case buttons («Generar Listado», «Añadir a Tratamiento»…). | Inconsistent | 3 | many | copy | tiny |
| W-26 | Nota | «Enviar a nota» green is a second primary color. | Inconsistent | 3 | nota shots | button | tiny |
| W-27 | Several | Text buttons with no pill («Salida rápida», «Anteriores», «Visto»…). Breaks the pill decision. | Off pick | 3 | several | buttons | tiny |
| W-28 | fixed | «kcal» and «g/día» placeholders. «Buscar estudio» fits (15ch). Toasts sit above the round copy button on Labs and Estado actual. «Completa / Nombre + Día» toggle is one line, equal halves. Seen on screen 2026-12-08, 1440 px. |
| W-29 | All | Checker: 256 button looks, 82 field looks, 36 heading looks. 1 error `focus-ring-removed` at estado-actual.css:2239. | Inconsistent, focus lost | 3 | design-check.txt | CSS | board |
| W-30 | Manejo | axe: 5 color-contrast on excluded rows (`.is-excluded .med-row-dose`). | Low vision | 3 | manejo-receta | manejo CSS | tiny |
| W-31 | Labs paste → confirm | «Confirmar laboratorios» opens on top of «Pegar SOME / Procesar». Both are see-through. Patient names, «Paciente no encontrado» and lab text overlap. May be a fade frame; the same see-through look is in W-13. | Patient match on the main flow cannot be read | 2 | labs-to-docx-copy/03-preview.png | lab paste modal + confirm modal | tiny |
| W-32 | fixed | Empty rows show «—». Copy with no data shows «Sin datos para copiar». Empty «Separar por +» shows its message at the field only, no toast, so no red toast next to a later green one. |
| W-33 | VPO | Labels in a narrow column wrap to 2 lines («Capacidad funcional», «Riesgo quirúrgico AHA/ACC») while the value column is wide and empty. | Looks broken | 3 | vpo-copy/02-vpo-busy.png | VPO panel CSS | tiny |
| W-34 | Guardia start | «Activar guardia» pre-picks «Sala 1». The text asks the user to choose. «Sala» label bigger than the select text. | Guardia starts on the wrong sala with one click | 2 | stress-layout-dark/021-guardia--1440-dark-100.jpg | guardia start panel | tiny |
| W-35 | Med-admin grid | Name column about 200px cuts every name («CEFTRIAXONA DE...», «PARACETAMOL D...»). The 3 time columns are wide and hold one ✓ each. | Drug name hidden (adds to W-05) | 1 | stress-layout-dark/012-exp-sala-clinico-medAdmin--1440-dark-100.jpg | med-admin grid CSS | tiny |
| W-36 | Labs grouping | lab-paste-rules tour: 5 of 131 checks fail on the built bundle. Gas sets do not pair with the nearest lab set. Toma headers count «alterados» across sets (12:00 shows labs + gases 08:30–09:30). Cito tipo edit button cannot be clicked. | Values shown under the wrong time | 1 | lab-paste-rules.log | lab grouping (lib) | board |
| W-37 | Agenda | Procedure cards are about 145px wide in a wider day column. Name, place and patient are cut («DEMO COLECIST», «QUIROFAN(», «DEMO ...»). | Patient for the procedure is hidden | 2 | agenda/01-two-on-wednesday.png | agenda week board CSS | tiny |
| W-38 | Agenda | agenda tour: 5 of 31 checks fail. Next week's board shows this week's procedures again (same day, same names). A second device does not get the edit and delete. Not confirmed by eye. | A procedure shows on the wrong week | 1 | agenda.log, agenda/03-r1-agenda.png | agenda week filter | board |

## 3. Top 10 by harm

W-01, W-07, W-03, W-36, W-04 + W-35, W-05, W-06, W-02, W-08, W-34.

## 4. Main flow speed

labs-to-docx tour (2 patients, fresh install, 28/28 checks pass): paste → preview 218 ms, admit → labs saved 1403 ms, complete admission 1139 ms, open note 72 ms, export → .docx 410 ms.

Clicks, new patient: Labs ⋯ → Pegar SOME → paste → Procesar → Agregar al censo → confirm registro → open patient → 3 fields (servicio, cuarto, cama) → Agregar Paciente → Nota → Generar nota. That is 9 clicks, 1 paste and 3 typed fields.
Clicks, patient already in the censo: Actualizar labs → paste → Procesar → Ver resultados → Nota → Generar nota. That is 5 clicks and 1 paste.
Slow point: «Pegar SOME» is inside the ⋯ menu in one path and is «Actualizar labs» in the other. Two names for one action (see W-14).

Layout probes (stress-layout, stress-layout-dark, 1497 checks): 0 sideways scroll, 0 overlap, 0 cut text, 0 contrast, 0 focus-ring and 0 focus-trap problems. Note: the probe does not catch text cut with «…» or a fixed-width column, so W-04, W-05 and W-35 pass the probe but are real on screen.

Dark mode: Resumen, Nota, labs, manejo, med-admin, guardia, sala cards and censo were seen in dark. No dark-only problem found. The hover area menu (W-16) also covers the name in dark.

## 5. Not seen

- Estado actual busy, sala-view busy, resumen-glance busy: tours are stale (selectors gone) and crashed.
- Ajustes, Perfil and Nube shots in refactoring-ui-tour: out of scope, not read. That tour also logged 3 page errors («Failed to fetch dynamically imported module … settings-nav-view-AGWCTT5E.js»). Cause: other sessions rebuild the bundle while tours run.
- Lab history view: `renderLabPrevDays` no longer in source.

## Status (2026-12-08)

This session: `tiny` fixes. W-03 view, W-05, W-12, W-14 belong to the design-board session. Nothing committed.

| ID | Status | Note |
|---|---|---|
| W-01 | fixed | «×» opens the shared confirm («¿Eliminar a …?»). Cancelar keeps the patient. |
| W-02 | fixed | Census card marks wrap. Chips are pills with a title. |
| W-03 | fixed | One row per study. A line that cannot be split with certainty shows as raw text. Board A «Unidad» column not built: unit stays next to the value. Seen on screen 2026-12-08, 1280 px: looks right after a fix (the raw line now spans the row; the view dropped it before). |
| W-04 | fixed | Dose and name wrap. No «…» cut. |
| W-05 | fixed | Dose, route and frequency under the name. «×» replaced by a labeled «⋯» menu. Menu has «Quitar de la lista» only. «Editar dosis» and «Suspender» not built: no action exists for them in this grid. Seen on screen 2026-12-08, 1280 px: looks right. |
| W-06 | fixed | No default for Alerta and Focalización. The nota shows «___» until the doctor picks. |
| W-07 | fixed | Full name with CSS cut and a title. |
| W-08 | fixed | Undo was already in the bundle. Danger items now red. |
| W-09 | fixed | Censo dialog closes on Escape and on a tab switch. Gap: other area switches still leave it open. |
| W-10 | fixed | 00:00 shows no time. 24 h times. I/O «—» with no data. |
| W-11 | fixed | Who column blank for raw ids. «Volver al resumen» removed. |
| W-12 | fixed | One top bar, «Generar» top right, labels, T.A. width, toast «Abrir carpeta». One signature line on Nota, Indicaciones and Listado: shows the names that print (from Mi perfil, or typed for this document), «Cambiar» opens the fields, no name = warning with the fields open. Stored values and printed text unchanged. Seen on screen 2026-12-08, 1280 px. nota-evolucion 67/67, labs-to-docx 28/28. |
| W-13 | fixed | Past-notes modal has a solid surface. |
| W-14 | fixed | Board A names. Top bar keeps the short word «Censo» (accessible name «Exportar censo»). Export button names the Ajustes format, «Exportar paciente (Word/HTML/TXT)», and changes with the setting at once (2026-12-08). Seen on screen 2026-12-08, 1280 px: looks right. |
| W-15 | no change | Owner kept the top bar. At 1280 and 1440 px «Pendientes» is cut while the «Estado de R+» pill shows (163 px). Open. |
| W-16 | fixed | Area menu no longer opens on hover. |
| W-17 | partly fixed | «Recibida» timer button is a pill. «Es seguimiento» look not changed. |
| W-18 | fixed | Old date resets to today. «Elegir fecha» on one line. Signature inputs fit. |
| W-19 | partly fixed | «Pegar receta» uses the clipboard icon. ⇆ has a label. Diet pill caps not changed. |
| W-20 | fixed | Empty sala points to the SOME paste. No search with 0 patients. |
| W-21 | fixed | Plain empty text with an action. |
| W-22 | fixed | Diagram labels 13 (was 10) in SVG units. |
| W-23 | partly fixed | «mmHg» and the «/» gap fixed. Footer still has 4 buttons. |
| W-24 | fixed | Sentence-case headings, mono only for lab values. One miss: layout.css `.topbar-area .app-tab::after` still mono. Seen on screen 2026-12-08, 1280 px: headings read right in sentence case. |
| W-25 | fixed | Sentence case on the listed buttons. |
| W-26 | fixed | «Enviar a nota» uses the primary color. |
| W-27 | fixed | «Anteriores», «Visto», «Traer de estado actual», export buttons are pills. |
| W-28 | partly fixed | «kcal» and «g/día» placeholders. Not fixed: «Buscar estudi» cut, toast over the copy button, «Nombre + Día» wrap. Not reached. |
| W-29 | partly fixed | Heading sizes on the scale, focus ring checked (replacement exists). Button and field looks not merged. Seen on screen 2026-12-08, 1280 px: headings look right; button and field looks not merged. |
| W-30 | fixed | Excluded rows use muted text at full opacity. Contrast not re-measured. |
| W-31 | fixed | Paste modal closes before the confirm opens. Gap: Cancelar does not reopen the paste modal. |
| W-32 | partly fixed | Empty rows show «—». Copy with no data shows «Sin datos para copiar». Error toast next to success toast not changed. |
| W-33 | fixed | Label column min 14rem. |
| W-34 | fixed | No sala pre-picked. «Empezar guardia» disabled until a pick. |
| W-35 | fixed | Name column 40 % and wraps. |
| W-36 | not mine | Bug session. |
| W-37 | partly fixed | Card text wraps to 2 lines. The narrow-card cause (one lane count per day) not fixed. |
| W-38 | not mine | Bug session. |
