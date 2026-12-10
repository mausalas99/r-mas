# Polish and motion audit (2026-12-08)

Rule from the owner: keep the layout. Only polish and better motion. No new control, no removed control, no theme change.

Checked on the real app, dark theme, 1280x872, synthetic DEMO patients. Screenshots: `.tmp/polish-audit/shots/` (not in git). All paths below are under `packages/core/public/`. `app.bundle.css` is built output. Do not edit it.

Not checked: light theme, other window sizes, layout jumps during slow loads. Hover and focus were checked in the CSS, not by hand.

## 1. Polish faults

"Tiny" = a few lines of CSS, build direct. "Owner" = changes behaviour, meaning or a past choice.

| # | Screen | Element | What is wrong | File and rule | Fix | Mark |
|---|--------|---------|---------------|---------------|-----|------|
| 1 | Estado actual | «Persona» chip | Cut at the right edge. The screen gets a side scroll bar | `styles/estado-actual.css` `.estado-actual-panel .ea-top-grid .ea-field` | `flex-wrap: wrap; min-width: 0` | tiny |
| 2 | Estado actual | «Litros de oxígeno» | Label cut: «Litros de oxíge…» | `styles/estado-actual.css` `.ea-soporte-tier-litros .ea-label` (near line 4225) | `white-space: normal; overflow: visible` | tiny |
| 3 | Estado actual | `.ea-pill` (Alerta, Tiempo, Sin datos) | No hover, press or focus style | `styles/estado-actual.css:4267` `.ea-pill` | add `:hover` border accent, `:active` scale, `:focus-visible` outline | tiny |
| 4 | Estado actual | Vitals box | Stretched to the height of the right column. Large empty area | `styles/estado-actual.css:4108` `.ea-top-grid` | see section 3 | owner |
| 5 | Estado actual | FOUR, Glasgow, RASS fields | No border and no fill. You cannot see where to type | `styles/estado-actual.css` `.estado-actual-panel .ea-input` | `border-bottom: 1px solid var(--border)` | owner (flat fields were a choice) |
| 6 | Nota | Signos vitales row | T.A. and F.R. look like one box. Labels do not sit over their boxes | `styles/workbench-kit.css:1366` `.fit-vitals` | give each `label input` `width:100%; min-width:0` and a 1px border | tiny |
| 7 | Nota | Tratamiento line | Placeholder cut: «…vía y period» | `styles/workbench-kit.css` `.nota-fit-grid` indication input | `text-overflow: ellipsis` | tiny |
| 8 | Indicaciones | «Otros» box | Starts 8 px lower than the two boxes beside it. The button makes its title taller | `styles/workbench-kit.css:1326` `.fit-block h4` | `h4 .wb-btn { margin-block: -4px }` | tiny |
| 9 | Eventualidades | Intro line | Sits in a half card: no top edge, round bottom | `styles/eventualidades.css:21` `.ev-panel__head` | `background:none; border:0` | tiny |
| 10 | Pendientes | «Sin pendientes» text | Does not line up with the filter above (12 px off) | `styles/workbench-surfaces.css:488` `.exp-pendientes-mount .todo-empty` | `padding-inline: 12px` (a later rule cancels the 12 px at line 281) | tiny |
| 11 | Listado | Signature and date fields | No visible edge. Nota has edges for the same fields | `styles/expediente.css:57` `#listado-form .listado-input` | same border as Nota fields | tiny |
| 12 | Resumen | Glu and I/O tiles | Label and number sit lower than in the other five tiles | `styles/patient-dashboard.css:432` `.patient-dash .vitals` children | `align-content: start` | tiny |
| 13 | Sidebar | «· incompleto» | Cut to «·inco…» | `styles/sidebar.css:440` `.patient-card--incomplete .p-name::after` | let the name cell shrink, not the tag | tiny, built: tag sits on the name's right edge, the name ends in «…» first (inside `@media (hover: hover)`) |
| 14 | Ajustes | Left list | «Zona de peligro» is cut at the bottom | `styles/settings.css:382` `.settings-nav` (`overflow: hidden`) | `overflow-y: auto` | tiny, built: the list already scrolled (`overflow-y: auto` at line 2940) but was 21 px too tall. Item `min-height` 38 → 34 px, the list fits |
| 15 | Top bar | «Censo» | 24 px high, 11 px text. Neighbours are 30–32 px | `styles/layout.css:1467` `#btn-export-censo-header` | `height: 30px` | tiny, built: the top-bar rule is `.header-work-cluster .btn-export-censo-header` (line 392), now `height: 30px` |
| 16 | All | Focus ring | Blue glow `rgba(37,99,235,.25)` on a teal app. 48 `outline: none` rules. Many buttons have no ring | `styles/base.css:290-320` | one ring: `outline: 2px solid var(--action); outline-offset: 2px`, for all `button, summary, [tabindex]` `:focus-visible` | tiny, built: one `!important` rule in `base.css` (buttons, links, `summary`, `select`, roles, `[tabindex]`, check/radio). Blue glow removed. Text fields keep their own border or shadow focus |
| 17 | Page titles | Title text | 16 px (VPO), 20 px (Listado, Agenda), 22–24 px (Labs, Resumen). VPO also has more side space | `styles/vpo.css` title | VPO title 20 px, same padding as Listado | tiny, built 2026-12-08 |
| 18 | Manejo, Pendientes | Card corners | 28 px here, 8–12 px on other screens | card rules in `styles/med-pharm-profile.css`, `styles/workbench-surfaces.css` | 12 px | owner |
| 19 | Labs | Arrows on «Alterados» | «BUN 22 ↓» is HIGH and «Hb 11.85 ↑» is LOW. The arrow shows the change from the last day. It can be read as high or low | labs result view (JS, not CSS) | show the change another way, or add «vs 05/03» | owner, clinical |
| 20 | Sala (cards) | Top tabs | You click Estado, Meds or Listado. The tab lights up. The card grid stays | behaviour (JS) | owner says what a tab does with no patient open | owner |

### Tiny fixes by CSS file

| File | Fixes | Numbers |
|------|-------|---------|
| `styles/estado-actual.css` | 3 | 1, 2, 3 |
| `styles/workbench-kit.css` | 3 | 6, 7, 8 |
| `styles/eventualidades.css` | 1 | 9 |
| `styles/workbench-surfaces.css` | 1 | 10 |
| `styles/expediente.css` | 1 | 11 |
| `styles/patient-dashboard.css` | 1 | 12 |
| `styles/sidebar.css` | 1 | 13 |
| `styles/settings.css` | 1 | 14 |
| `styles/layout.css` | 1 | 15 |
| `styles/base.css` | 1 | 16 |
| `styles/vpo.css` | 1 | 17 |

Total tiny: 15. Owner: 5.

### Polish unit A result (2026-12-08)

Checked on screen before and after: synthetic patient, 1440 px light and 1280 px dark.

| # | Result |
|---|--------|
| 1 | built: `.ea-sys-fields .ea-field` can shrink and wrap (`flex: 0 1 auto; min-width: 0; flex-wrap: wrap`). At 1280 px «Persona» ran 57 px past the card; now it fits. |
| 2 | built: labels in `.ea-soporte-params-grid` wrap (`white-space: normal`). «Litros de oxígeno» is full on two lines at 1280 px. |
| 3 | built: `.ea-pill` hover border `--action`, press scale 0.97, `:focus-visible` ring. Reduced motion: no transition, no scale. |
| 6 | built, root cause differs: the T.A. input (`min-width: 8ch`) ran 17 px under F.R. in a `minmax(0,1fr)` column. Fix: first column `minmax(min-content, 1fr)`. No border added (flat fields are the owner's choice, row 5). |
| 7 | built: `text-overflow: ellipsis` on `.nota-fit-grid .fit-block input`. |
| 8 | built: `.fit-block h4 .wb-btn { margin-block: -4px }`. «Otros» title is 24 px like the others. |
| 9 | built, root cause differs: the bare `header {}` rule for the app top bar (`layout.css:21`, and `html.dark header`) styles every `<header>`. Fixed at the root: `layout.css`, `base.css` and `mobile.css` now scope the rule to `body > header`. The local reset in `eventualidades.css` was then removed; the head is pixel-equal, light and dark. |
| 10 | built: the 4 px side padding in `workbench-surfaces.css` `.exp-pendientes-mount .todo-empty` is now 12 px. Text and filter both start at x = 299. |
| 11 | built: `#listado-form .listado-input` border `var(--border)`. It was transparent and the fields could not be seen in dark mode. |
| 12 | skipped, not reproduced: with vitals filled, every tile label sits 4 px from its top, with the current `justify-content: center` too. No Glu tile showed. |
| 18 | built (owner: B approved): `workbench-surfaces.css` `#appcontent-med > .med-active-shell > #med-work-area .card, #appcontent-med .med-pharm-root .card` and `.exp-pendientes-mount .todo-shell` now use `var(--radius-container)` (12 px) in place of `var(--radius-lg)` (28 px). The card header and `.todo-list` (radius: inherit) follow it. Labs cards stay 28 px. |

## 2. Motion today

### Tokens (`tokens.css`)

| Token | Default (Mixto) | Sobrio | Expresivo | Reduced motion |
|-------|-----------------|--------|-----------|----------------|
| `--dur-press` | 140 ms | 140 | 140 | 1 ms |
| `--dur-fast` | 140 ms | 100 | 190 | 1 ms |
| `--dur-normal` / `--dur-ui` | 200 ms | 160 / 200 | 300 / 200 | 1 ms |
| `--dur-slow` | 300 ms | 200 | 420 | 1 ms |
| `--modal-in-dur` | 499 ms spring, 3.7 % overshoot | 160 | 499 | 1 ms |
| `--modal-out-dur` | 253 ms | 100 | 253 | 1 ms |
| Easings | `--ease-out`, `--ease-in-out`, `--ease-drawer`, `--ease-spring` | | | |

The user can pick a preset in Ajustes → Animaciones.

### What the files use

- Durations: 150 ms written by hand 81 times, 120 ms 25 times. 32 rules are over 200 ms (`tendencias.css`, `estado-actual.css`, `motion.css`).
- Easings: `var(--ease-out)` 156, plain `ease` 112, five hand-made curves.
- 15 rules animate size (`width`, `max-height`, `flex-basis`). These can shift the layout.
- Reduced motion: tokens go to 1 ms and 17 files add their own rules. Rules with a number written by hand are only covered if their file remembers them.

### Places with no motion or rough motion

| Kind | Today | Proposal |
|------|-------|----------|
| Modal | In: 499 ms with overshoot. Out: 253 ms | In 180 ms, out 120 ms, no overshoot |
| Toast | Fade and 10 px move, 200 ms. Good | 160 ms in, 120 ms out |
| Tab and panel switch | Instant switch plus fade, 200 ms | 120 ms fade only |
| Collapse and expand | Most `details` jump open. Some use `max-height` 200–300 ms | 160 ms fade of the content, no height motion |
| List rows | Add 480 ms. Done 640 ms. Only some lists | Add 160 ms fade. Remove 140 ms fade |
| Menus and popovers | No motion: labs «⋯», help menu, med row menu, `.wb-menu-panel`, Nube popover, antibiotic popover | 120 ms fade and 4 px drop |
| Copy confirmation | Only a toast far from the button | Button text turns «Copiado ✓» in place for 1.2 s (small JS, `ui-motion.mjs` already swaps labels) |
| Button press | 7 button classes shrink. `.ea-pill`, `.sv-card`, tabs do not | 100 ms scale 0.97 on every button |
| Focus ring | Blue glow, missing on many | Teal ring, instant |
| Loading | Spinner and label swap on some buttons. Skeleton shimmer 1.1 s | Keep. Add nothing |

### Recommended values

No new tokens. Change the default (Mixto) values only. Sobrio and Expresivo stay.

| Token | Now | New |
|-------|-----|-----|
| `--dur-press` | 140 ms | 100 ms |
| `--dur-fast` | 140 ms | 120 ms |
| `--dur-normal` | 200 ms | 160 ms |
| `--dur-slow` | 300 ms | 200 ms |
| `--modal-in-dur` / ease | 499 ms spring | 180 ms `var(--ease-out)` |
| `--modal-out-dur` / ease | 253 ms | 120 ms `var(--ease-out)` |

The modal spring was a deliberate choice earlier. The owner must say yes to remove it.

Reduced motion: add one last rule in `motion.css` that sets every `animation-duration` and `transition-duration` to 1 ms, one run only.

## 3. Estado actual: can density alone reach 220 px?

Yes for the vitals box. No for the whole screen. Measured at 1280x872 by adding test CSS in the running app.

| Step | Box height | Screen scroll left | Cost |
|------|-----------|--------------------|------|
| Today | 533 px (the tour on a wider window says 499) | 451 px | |
| A. Stop the stretch (`#ea-snapshot { align-self: start }`) | 309 px | 451 px | None |
| B. A + less padding | 246 px | 451 px | Rows feel tighter |
| C. B + line height 1.25, numbers 13.5 px | **203 px** | 451 px | Numbers are smaller and lines are close. Harder to scan on rounds |
| D. C + everything on the screen squeezed to 24 px controls | 215 px | **202 px** | Hard to read and to tap. Not advised |

No element moves in any step. The screen cannot fit with no scroll: the right column and the 8 medicines are too tall. That needs a layout change, which is out of scope. The two tour checks stay red unless the owner changes the limit or the layout.

Advice: do step A and B (246 px, readable). Then set the tour limit to 250 px. Or do C if 220 px must hold.

## Owner decisions on the five "owner" rows (2026-12-08)

| # | Decision |
|---|----------|
| 4 | "Leave it as it is". Not built. The two layout checks of the `estado-actual` tour are removed. |
| 5 | "A denied". The fields stay flat. Not built. |
| 18 | "B approved". 12 px corners on Manejo and Pendientes. Build by `p3-ui-work`. |
| 19 | "Add the date it compares to", then "it should only show in alterados, not in the result rows". Built: «vs dd/mm» in the «Alterados» chips only. |
| 20 | "leave it". The tab click is remembered and the next patient opens in that tab. Not a fault. |
