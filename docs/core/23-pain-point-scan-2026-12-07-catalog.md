# Pain-point scan catalog — 2026-12-07

Raw output of 20 fast scan agents, merged by script. **Each block is an unverified claim.**
Several were wrong when checked by hand. The checked list and the ranking are in
[`23-pain-point-scan-2026-12-07.md`](23-pain-point-scan-2026-12-07.md). Verify in the code before you act on a block.

# Findings catalog

## doc-generation

### 1.1 Export error toast always says "Error de conexión" for non-network errors
- sev: P1
- kind: ux
- where: public/js/censo-export.mjs:186-188 — `if (!(e && e.reported)) rt.showToast('Error de conexión al generar el ' + successLabel.toLowerCase(), 'error');`
- user sees: When the PDF fails for a non-network reason, the doctor reads "Error de conexión", which points them the wrong way.
- fix: Show `e.message` (or the server message) when present; keep "Error de conexión" only for fetch/network failures.
- effort: S
- confidence: medium (did not trace which errors set `reported`)

### 1.2 Server 500 message hides the cause; no retry guidance beyond "intenta de nuevo"
- sev: P1
- kind: reliability
- where: lib/doc-export-http.js:16-26 (sendDocxBuffer) and :42-52 (sendPdfBuffer) — `res.status(500).json({ error: 'No se pudo generar el documento. Intenta de nuevo.' })`, then `throw e`
- user sees: Any generation failure (bad data, template error, disk full) shows the same vague sentence. Nothing says what to fix. The error is logged, but not shown.
- fix: Map known codes (OUTPUT_DIR_NOT_ALLOWED, OUTPUT_DIR_NOT_WRITABLE, BAD_REQUEST, template error) to specific Spanish messages in one shared helper; keep the generic text only for unknown errors.
- effort: S
- confidence: high

### 1.3 Output-folder errors give no path or fix step on the export screen
- sev: P1
- kind: ux
- where: lib/doc-export-service.js:24-27 — `'La carpeta de exportación no está autorizada. Configúrala en Mi Perfil.'`; lib/output-dir-policy.js:82-86 — `catch { return null; }` in the reader that loads the approved folder
- user sees: The doctor is told to open Mi Perfil but not which folder is missing or why. A corrupt approved-folder file (output-dir-policy.js:69-71 also swallows parse errors) looks the same as "never set".
- fix: Log the parse error and return a distinct code for "file corrupt" vs "not set"; include the folder name in the message.
- effort: S
- confidence: medium

### 1.4 Dead temp-file code in docx sender
- sev: P2
- kind: debt
- where: lib/doc-export-http.js:9 `let tmpPath = null;` and :28-31 `if (tmpPath) { ... unlink ... }` — tmpPath is never set.
- user sees: Nothing. It is misleading code and adds an unused fs require.
- fix: Delete `tmpPath` and the finally block; keep the rest.
- effort: S
- confidence: high

### 1.5 Duplicate sender functions
- sev: P2
- kind: debt
- where: lib/doc-export-http.js:8-33 vs :35-54 — same try/catch/log logic, only MIME and default name differ.
- user sees: Nothing. A fix to one path can miss the other.
- fix: One `sendBuffer(res, {buf, fileName, mime, type, patient})` helper.
- effort: S
- confidence: high

### 1.6 Census file name uses the first service name; default is hard-coded
- sev: P2
- kind: copy
- where: public/js/censo-build.mjs:207 — `String(settings.defaultServicio || sorted[0]?.servicio || 'GUARDIA').trim()`; lib/doc-export-service.js:74 — `censoFileName(servicio || (header && header.servicio) || 'guardia', now)`
- user sees: Two different fallbacks ('GUARDIA' in the UI, 'guardia' on the server). File name and header may not match when settings are empty.
- fix: Use one constant for the default service label, read by both sides.
- effort: S
- confidence: medium

### 1.7 Month name in census header uses es-MX locale with capitalization hack
- sev: P2
- kind: doc-output
- where: public/js/censo-export.mjs:121 — `now.toLocaleString('es-MX', { month: 'long' }).replace(/^./, ...)`
- user sees: Month names depend on the runtime ICU data. Not wrong today, but it can differ from the server-side PDF date format.
- fix: Use one date formatter shared by preview and PDF; keep the locale fixed.
- effort: S
- confidence: low

### 1.8 Hard-coded logo embedded in preview module
- sev: P2
- kind: debt
- where: public/js/doc-preview-html.mjs:4 — `var DOC_PREVIEW_LOGO = 'data:image/png;base64,iVBORw0...'`
- user sees: The preview always shows the same logo. A different hospital or service cannot change it. The file is also large and loads with the UI bundle.
- fix: Move the logo to a static asset or a setting; reference it by path.
- effort: M
- confidence: medium

### 1.9 Listado AI prompt forces all-caps output
- sev: P2
- kind: doc-output
- where: public/js/listado-problemas-ai-prompt.mjs:36 `TODO EN MAYÚSCULAS.` and :58 `... TODO EN` (uppercase instruction)
- user sees: The generated problem list may come back in all caps, which is harder to read and hard to edit in Word. Whether this is a product choice is not known from the code.
- fix: Confirm with the owner whether all caps is required; if not, drop the rule.
- effort: S
- confidence: low (product intent not in code)

### 1.10 Preview vs real file: not verified
- sev: P1
- kind: doc-output
- where: public/js/doc-preview-html.mjs (286 lines) and public/js/censo-preview-html-render.mjs (320 lines) vs generate-censo.js (1135 lines)
- user sees: The preview may not match the exported file. Not checked in this pass.
- fix: Compare the preview and export builders on one shared fixture; add a test that fails on drift.
- effort: M
- confidence: low (not read in full)

## labs

### 2.1 Sample year guessed from today when paste has no year — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: packages/core/public/js/tend-core.mjs:30 and :71 (`var y = mNum[3] ? ... : new Date().getFullYear()`)
- user sees: A lab dated "28/12" pasted in January is filed under the current year. It lands on the wrong day, or in the future.
- fix: Infer the year from the nearest past date (or from the report's own header) instead of the wall-clock year. Add a test for a late-December paste with a January date.
- effort: S
- confidence: high

### 2.2 Time that does not parse becomes midnight, no warning
- sev: P1
- kind: bug
- where: packages/core/public/js/tend-core.mjs:50 (`if (!m) return '';`)
- user sees: A lab with a garbled hour is saved with no time. Its trend order and day view are wrong, and nothing says so.
- fix: Return a flag for bad hora. Show it in the bulk preview as a warning line, the same way unknown rows are shown.
- effort: S
- confidence: high

### 2.3 Text results (NEGATIVO, POSITIVO) are dropped with no feedback
- sev: P1
- kind: reliability
- where: packages/core/public/js/lab-bulk-paste.mjs:300 (comment) and :319 (`!matchValorLab_(result)` return)
- user sees: A row with a text result is not saved, and no warning names it. Only numeric unknown rows get the "fila no reconocida" message.
- fix: Add a list of text-result rows that are skipped, and show them with the existing unknown-row warning at lab-bulk-paste.mjs:340.
- effort: M
- confidence: high

### 2.4 Decimal comma with 3 decimals read as thousands
- sev: P1
- kind: bug
- where: packages/core/public/js/labs-extract.mjs:12 (`-?\d{1,3}(?:,\d{3})+`) and :18 (`.replace(/,/g, '')`)
- user sees: A Spanish-style value such as "1,250" or "0,500" becomes 1250 or 500. No warning.
- fix: Decide the rule from the SOME format (it uses a dot decimal per the comment on line 6). If SOME never uses commas as thousands, drop the thousands branch. Otherwise flag ambiguous values in the preview.
- effort: S
- confidence: medium (depends on real SOME output, which I did not check)

### 2.5 Identical line on same day in a second paste is dropped
- sev: P1
- kind: bug
- where: packages/core/public/js/lab-bulk-paste.mjs:595-613 (`stripDuplicateNonGasoChunksAcrossPayloads`), key uses day only at :599
- user sees: Two tomas on the same day with the same report line (e.g., a second toma with identical values) keep only the first. The second is removed with no message.
- fix: Include the time of sample in the seen key, or only dedupe when the source text is identical. Show a count of removed duplicates in the preview.
- effort: M
- confidence: medium (not confirmed with a real two-toma case)

### 2.6 2-hour window merges separate tomas of the same type
- sev: P1
- kind: bug
- where: packages/core/public/js/lab-consolidation-cluster.mjs:12 (`LAB_CONSOLIDATION_WINDOW_MS = 2 * 60 * 60 * 1000`)
- user sees: Two blood counts drawn 90 minutes apart may show as one lab set. The earlier one can disappear from the view.
- fix: Check the window on real data first. Consider a per-type window, and show a merge note on the result.
- effort: M
- confidence: low (I did not trace the merge output)

### 2.7 Global paste of a registro: import failure is silent
- sev: P1
- kind: reliability
- where: packages/core/public/js/features/paste-smart.mjs:263 (`void import('../patient-registro-tunnel.mjs').then(...)`)
- user sees: Paste a registro, nothing opens, and no error is shown. The promise rejection is not caught.
- fix: Add `.catch` that shows a toast.
- effort: S
- confidence: high

### 2.8 Generic error toast on parse failure, no line or report named
- sev: P2
- kind: ux
- where: packages/core/public/js/features/lab-panel-parse.mjs:119 (`rt.showToast('Error al procesar el reporte', 'error')`)
- user sees: "Error al procesar el reporte". No idea which report failed. The pasted text is not kept for retry in this branch.
- fix: Include report index and first line in the toast. Keep the pasted text in the input.
- effort: S
- confidence: medium

### 2.9 Parse-error status label has no reason
- sev: P2
- kind: copy
- where: packages/core/public/js/lab-bulk-paste.mjs:858-860 (`bulkPreviewStatusLabel`, `'Error al parsear'`)
- user sees: "Error al parsear" with no hint of what to fix.
- fix: Show the first failing line next to the label, from the existing `parseReportChunkFailure` data (lab-bulk-paste.mjs:101).
- effort: S
- confidence: medium

### 2.10 Single unknown-patient paste skips the preview
- sev: P2
- kind: ux
- where: packages/core/public/js/lab-bulk-paste.mjs:826-828 (`blocks.length === 1 && ... 'no-patient') return false`)
- user sees: One report for a patient not in the census goes straight to the save or format path with no preview. The user may not notice the patient was not matched.
- fix: Show a one-line toast naming the registro or name that did not match, in the direct path.
- effort: S
- confidence: low (the code comment says this is intended)

### 2.11 UI refresh errors swallowed
- sev: P2
- kind: reliability
- where: packages/core/public/js/lab-history-maint.mjs:262, :266, :334, :400 (`catch (_e) { void _e; }`)
- user sees: After a save or repair, the lab panel can stay stale with no sign of error.
- fix: Log with `console.error` at minimum. Show a toast on the panel refresh failure.
- effort: S
- confidence: high

### 2.12 Invalid calendar dates roll over silently
- sev: P2
- kind: bug
- where: packages/core/public/js/tend-core.mjs:73 (`new Date(y, m-1, d)`)
- user sees: "31/02" becomes 3 March with no warning.
- fix: Check that the date round-trips (getDate() equals the input day). Otherwise flag it.
- effort: S
- confidence: high

### 2.13 Lab panel and workbench have almost no ARIA or label markup
- sev: P2
- kind: a11y
- where: packages/core/public/js/features/lab-panel-workbench.mjs (0 matches for `aria-|role=`), lab-panel-workbench-store.mjs (0), lab-panel-history.mjs (1), lab-panel.mjs (3)
- user sees: Screen readers and keyboard users get unlabeled controls in the lab workbench.
- fix: Add labels to the paste input and the action buttons first. Check focus order after paste.
- effort: M
- confidence: medium (grep count only, not a full UI audit)

### 2.14 IDEA: show parsed vs ignored counts per block in the paste preview
- sev: IDEA
- kind: idea
- where: packages/core/public/js/lab-bulk-paste.mjs:496 (`buildBulkLabPreview`)
- user sees: Today the user sees a status and some warnings. Not a clear count of saved, skipped, and duplicate rows.
- fix: Return counts per block (saved, unknown, text-only, duplicate, bad time) and render one summary line above the Guardar button.
- effort: M
- confidence: medium

## patient-chart

### 3.1 Vitals inputs accept any number, no range check on entry
- sev: P1
- kind: reliability
- where: public/js/features/estado-actual-panel-registro-form-view.jsx:25 `type="number"` (inputs at lines 25-31 have no min/max); ranges exist only in public/js/features/estado-actual-ranges.mjs:2 `tas: { min: 90, max: 140 }`
- user sees: A typo like 1400 for FC is accepted with no warning; the range colour only shows later.
- fix: Compare the value to RANGES on input and show an inline "fuera de rango" hint; confirm before save if far out of range.
- effort: S
- confidence: medium

### 3.2 Auto-advance step moves focus while doctor is still typing
- sev: P1
- kind: ux
- where: public/js/features/estado-actual-registro-steps.mjs:296 `var STEP_WAIT_MS = 500;` and :329-331 `stepTimer = setTimeout(function () { if (currentStep(shell) === from) setEaRegistroStep(form, from + 1); }, STEP_WAIT_MS);`
- user sees: After a 0.5 s pause on the last box of a step, the screen jumps to the next step, even if the doctor paused to read a value.
- fix: Make auto-advance opt-in per step, or only advance on Enter/Tab; keep the existing `[data-ea-auto]` toggle as the switch.
- effort: S
- confidence: medium

### 3.3 Two registro layouts kept alive by a stored flag
- sev: P1
- kind: debt
- where: public/js/features/estado-actual-registro-steps.mjs:149 `return localStorage.getItem(LAYOUT_KEY) === 'legacy';` and :157 `localStorage.setItem(LAYOUT_KEY, on ? 'legacy' : 'steps');`; branch at :330 `if (isLegacy(shell)) {`
- user sees: Two different entry flows; a bug fixed in one may stay broken in the other. Some users may be stuck on the old view.
- fix: Pick the steps layout, delete the legacy branch and the LAYOUT_KEY flag.
- effort: M
- confidence: high

### 3.4 No draft restore or unsaved-change guard found in chart screens
- sev: P1
- kind: reliability
- where: public/js/features/estado-actual-registro-steps.mjs:141 `return localStorage.getItem(AUTO_KEY) !== '0';` (only a UI preference is stored, not the entered values)
- user sees: If the app closes or the patient changes mid-entry, typed vitals and I/O may be lost. No warning appears.
- fix: Persist the registro form state per patient on input (debounced), restore on open, and clear on save; add a beforeunload guard while dirty.
- effort: M
- confidence: medium

### 3.5 Focal exam pill labels are ambiguous
- sev: P2
- kind: copy
- where: public/js/features/estado-actual-panel-clinico-view.jsx:189 `options={[['', 'Sin datos'], ['con', 'Con datos']]}`
- user sees: "Sin datos" is the same word for "not examined" and "not recorded"; the doctor cannot record a normal exam versus no exam.
- fix: Use three options (no explorado / normal / alterado) or relabel to "No explorado" and "Explorado".
- effort: S
- confidence: medium

### 3.6 Same error copy with inconsistent spacing across notes
- sev: P2
- kind: copy
- where: public/js/features/notes-indicaciones.mjs:200 `rt.showToast('Error de conexión','error');` (also :373, and :411 uses `'Error de conexión', 'error'`)
- user sees: Same message, different spacing in code only; visible text is the same. Low user impact, but the sites should share one constant.
- fix: Move the string to one shared constant and reuse it at all three sites.
- effort: S
- confidence: high

### 3.7 Template choice is validated after click, not before
- sev: P2
- kind: ux
- where: public/js/features/notes-indicaciones.mjs:299 `if (!sel || !sel.value) { rt.showToast('Elige una plantilla', 'error'); return; }`
- user sees: The doctor clicks generate with no template and gets an error toast instead of a disabled button or a highlighted select.
- fix: Disable the generate button until a template and patient are set; keep the toast as a fallback.
- effort: S
- confidence: high

### 3.8 Event-sync projector falls back to a fixed 1.5 s timer
- sev: P2
- kind: reliability
- where: public/js/features/eventualidades-render.mjs:333 `setTimeout(run, 1500);` with error swallowed to `console.warn` at :326 `console.warn('[eventualidades] sync projector failed', err);`
- user sees: On browsers without requestIdleCallback, the eventualidades sync runs late; a failure is only logged, not shown to the doctor.
- fix: Surface a toast on projector failure; keep requestIdleCallback as the main path.
- effort: S
- confidence: low

### 3.9 Duplicate snapshot render paths (html and jsx)
- sev: P2
- kind: debt
- where: public/js/features/estado-actual-panel-snapshot-html.mjs (406 lines, wc) and public/js/features/estado-actual-panel-snapshot-view.jsx (181 lines, wc)
- user sees: Nothing directly; two versions of the same snapshot can drift and print different text.
- fix: Keep one renderer and delete the other after checking which one is wired.
- effort: M
- confidence: low

### 3.10 Dead legacy HTML view file still in features
- sev: P2
- kind: debt
- where: public/js/features/estado-actual-panel-shell-view-old-html.json (237 lines, wc)
- user sees: Nothing; it adds confusion for maintainers.
- fix: Delete if no import references it (grep the repo first).
- effort: S
- confidence: medium

### 3.11 Very large chart modules
- sev: IDEA
- kind: debt
- where: public/js/features/interconsulta-mode-chrome.mjs (942 lines, wc); public/js/features/estado-actual-panel-registro.mjs (920 lines, wc); public/js/features/estado-actual-panel-actions.mjs (584 lines, wc)
- user sees: Nothing today; slows every future fix in these screens.
- fix: Split by screen section when next touched. No change needed now.
- effort: L
- confidence: low

## meds-calc-trends

### 4.1 Potassium duration uses the rate as the volume when no volume is written
- sev: P0
- kind: bug
- where: public/js/potassium-repos-detect.mjs:84-87 `var m = sources[i].match(new RegExp('(\\d+(?:[.,]\\d+)?)\\s*' + CC_ML_RE + '\\b', 'i'));` and :173 `return formatPotassiumReposHours(volumeMl / ccPerHour);`
- user sees: A printed infusion time ("A N HORAS") can be wrong. For "KCL 40 MEQ VEL.INF 20 ML/HR" the code reads 20 mL as the volume, so it prints "A 1 HORAS".
- fix: Only search the text before "VEL.INF" for the volume. Do not fall back to the whole blob, or exclude matches followed by "/ HORA".
- effort: S
- confidence: medium (reasoned from regex; not run)

### 4.2 Prandial insulin says "PREVIO A COMIDAS" when a meal is missing — FIXED (checked 2026-12-28)
- sev: P0
- kind: doc-output
- where: public/js/insulin-prandial-display.mjs:84-92 `unitValues.length >= 2 && unitValues.length === slots.length` then `return formatInsulinPrandialUnits(unitValues[0]) + ' PREVIO A COMIDAS';`
- user sees: If only desayuno and cena are written with the same dose, the note says "X UI SC PREVIO A COMIDAS" as if all three meals get it.
- fix: Compare against PRANDIAL_MEAL_ORDER.length (3), not slots.length, before using the "PREVIO A COMIDAS" text.
- effort: S
- confidence: high

### 4.3 VPO number parser accepts partial text and has no range guard — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: public/js/vpo-calc.mjs:127-130 `const num = (v) => { var n = parseFloat(String(v == null ? '' : v).replace(',', '.')); ...` ; :266 `age: num(state.edad)`, :267 `hours: num(state.duracionCirugiaHoras)`
- user sees: "1.2.3" becomes 1.2 with no warning. "45 min" becomes 45 (read as hours). Age 250 or hours 45 feed the scores with no warning. Scores print as if the input were valid.
- fix: Use a strict parse (Number on trimmed text, reject partial) and a range check per field (age 0-120, hours 0-24, SpO2 0-100) that returns missing, not a number.
- effort: S
- confidence: medium

### 4.4 VPO creatinine has no unit guard — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: public/js/vpo-calc.mjs:270 `cr: num(state.creatinina),`; input is plain text in public/js/features/vpo-calc-form.jsx (NumField, ~line 61)
- user sees: A creatinine in µmol/L (e.g. 110) would be used as mg/dL. Gupta/AUB inputs then change a lot with no warning.
- fix: Show the unit next to the field and reject values above a plausible mg/dL max (e.g. >20), asking the user to confirm.
- effort: S
- confidence: medium (did not check the unit of the lab value that autofills this field)

### 4.5 Insulin units have no upper bound
- sev: P1
- kind: bug
- where: public/js/insulin-prandial-detect.mjs:64-67 `var n = Number(...); return Number.isFinite(n) && n > 0 ? n : null;`
- user sees: A typo like "100 UI" for 10 UI is accepted and printed with no check.
- fix: Add a max (for example 200 UI per dose) and return null above it, so the text falls back to the raw dose.
- effort: S
- confidence: medium

### 4.6 Trend chart clips points above the cap
- sev: P1
- kind: doc-output
- where: public/js/tend-group-chart-helpers.mjs:80 `return { min: 0, max: Math.min(100, ...) }` and :83 `return { min: 0, max: Math.min(60, roundAxisBound(max + pad, 'up')) };`
- user sees: For percent-rbc or bh-quality charts, a value above 60 is drawn off the top of the chart and is not visible. The chart looks like the value is missing.
- fix: Set the cap from the data: max = max(cap, data max + pad). Never cut below the highest plotted value.
- effort: S
- confidence: medium

### 4.7 Trend lines bridge long time gaps
- sev: P1
- kind: doc-output
- where: public/js/tend-group-charts-render.mjs:461 `spanGaps: true,` with category labels at :629 `data: { labels: chartLabels, datasets: datasets },`
- user sees: Labs 6 months apart look like neighbors on the line. The x-axis is a category axis, so spacing does not show the real time.
- fix: Use a time x-axis (dates) and set spanGaps to false, or mark gaps longer than N days.
- effort: M
- confidence: medium

### 4.8 Legacy undo stack is deleted before it is saved
- sev: P1
- kind: reliability
- where: public/js/features/productivity.mjs:98 `localStorage.removeItem(UNDO_STACK_KEY);` then :103 `await idbPut(db, IDB_STORE, IDB_KEY, arr.slice(0, UNDO_STACK_MAX));` inside a try whose catch (around :104) is `void _e;`
- user sees: If the IndexedDB write fails, the saved undo history is gone and nothing is shown.
- fix: Move the removeItem to after a successful idbPut. Log the error in the catch.
- effort: S
- confidence: medium

### 4.9 Potassium duration singular copy
- sev: P2
- kind: copy
- where: public/js/potassium-repos-detect.mjs:73-79 `return 'A ' + label + ' HORAS';`
- user sees: "A 1 HORAS" (should be HORA).
- fix: Pick HORA when the label equals 1.
- effort: S
- confidence: high

### 4.10 VPO numeric inputs are plain text
- sev: P2
- kind: ux
- where: public/js/features/vpo-calc-form.jsx (NumField, ~line 61) `<input type="text" class="ea-input" data-vpo-field={k} ...`
- user sees: On a tablet, no numeric keypad. Decimal and stray text are easy to type.
- fix: Use inputmode="decimal" with min/max attributes that match the calc guards.
- effort: S
- confidence: high

## list-shell

### 5.1 Command palette (⌘K) fails silently when its module fails to load
- sev: P1
- kind: reliability
- where: public/js/app-shell-lazy-panels.mjs:26-28 — `void import('./features/command-palette.mjs').then(function (mod) { mod.openCommandPalette(); }).catch(function () {});`
- user sees: Pressing ⌘K does nothing, with no message, if the chunk fails to load.
- fix: In the catch, show a visible toast or log via the existing error reporter, so the failure is not invisible.
- effort: S
- confidence: high

### 5.2 Background list reconcile errors are swallowed, default patient may not re-select
- sev: P1
- kind: reliability
- where: public/js/app.js:592-597 — `.refreshClinicalPatientListForScope().then(selectDefaultPatientAndLoadLabs).catch(function () {});`
- user sees: If the team/Nube pull fails, the list stays stale and no sign appears. The default patient is not re-selected.
- fix: Log the error and call `selectDefaultPatientAndLoadLabs` in the catch too, so selection still happens. Show a small sync-status hint.
- effort: S
- confidence: medium (I did not trace what `refreshClinicalPatientListForScope` does on failure)

### 5.3 Duplicate-patient warning is a bare div with no dialog role or Escape handling
- sev: P1
- kind: a11y
- where: public/js/features/patients-modal-dialogs-view.jsx:13 — `<div class="lab-conflict-modal">` (compare `features/patients-modal-dialogs-view.jsx:33` which has `role="dialog" aria-modal="true"`)
- user sees: Screen readers do not announce the "Paciente similar encontrado" dialog. Focus is not moved into it, and it is not clearly modal.
- fix: Add `role="dialog" aria-modal="true" aria-labelledby` to the wrapper, and focus the cancel button on open. Escape should call `onCancel`.
- effort: S
- confidence: medium (I did not check whether a generic focus trap wraps this view)

### 5.4 Keyboard cheat sheet (⌘/) fails silently
- sev: P2
- kind: reliability
- where: public/js/app-shell-keyboard.mjs:106-108 — `openShortcutsModalFromShortcut` uses `.catch(function () {})`
- user sees: Pressing ⌘/ or Ctrl+/ does nothing if the module fails to load. The user cannot learn that the shortcut failed.
- fix: Same as the ⌘K finding. Show an error toast in the catch.
- effort: S
- confidence: high

### 5.5 Duplicate dialog colors are hard-coded hex inline styles
- sev: P2
- kind: debt
- where: public/js/features/patients-modal-dialogs-view.jsx:9-10 — `const CANCEL_STYLE = 'background:#F3F4F6;...color:#1f2937;'` and `OK_STYLE = 'background:#065F46;...'`
- user sees: These buttons ignore the app's theme and dark mode, and look different from other modal buttons (for example `wb-btn wb-btn-secondary` used at line 37 of the same file).
- fix: Replace with the existing `wb-btn` classes and delete both constants.
- effort: S
- confidence: high

### 5.6 Patient list filter runs three times per render
- sev: P2
- kind: perf
- where: public/js/features/patients-list.mjs:232, :321, :489 — each calls `patientsVisibleInSidebar().filter(patientMatchesSearch)`.
- user sees: With a large census, every reorder or keystroke repeats the full filter. The list may feel slow.
- fix: Compute `filtered` once per refresh and pass it down. Add a memo keyed by the scope and search string.
- effort: M
- confidence: low (I did not profile with a large list)

### 5.7 Shortcut key `?` also triggers the cheat sheet, with no input guard visible
- sev: P2
- kind: bug
- where: public/js/app-shell-keyboard.mjs:95-98 — `if (key === '/' || key === '?') return true;` in `isShellSlashShortcut`
- user sees: Possibly, typing `?` or `/` in a field could open the shortcut sheet. I did not confirm this, because the guard is in the caller.
- fix: Confirm the caller returns early when the target is an input, textarea or contenteditable. If not, add that guard.
- effort: S
- confidence: low (guard may live in the caller; not opened)

## handoff-teams

### 6.1 Critical chip logic disagrees between two helpers
- sev: P1
- kind: bug
- where: lib/entrega/entrega-chip-markers.mjs:16-21 (`if (critical) ids.push('critico');` only from is_critical) vs lib/entrega/guardia-chip-critical.mjs:13 (`return critical || handoff.vasopressor.active || handoff.ventilation.active;`)
- user sees: A patient on vasopressor or ventilation may show red-outline critical in one place but no CR marker in the chip row.
- fix: Make entregaChipMarkerIds use the same critical rule as isGuardiaChipCritical (or call it), then delete the duplicate.
- effort: S
- confidence: medium (I confirmed both lines; did not confirm which one the board UI calls for the CR chip. Grep shows guardia-board-chrome.mjs imports one of them.)

### 6.2 Push subscribe failures are silent
- sev: P1
- kind: reliability
- where: public/equipos/equipos-push.mjs:155-158 (`} catch (_e) { return null; }` around service worker register) and :261-264 (`await waitForRegistrationReady(reg); } catch (_e) { void _e; }` then continues to fetch VAPID key)
- user sees: The user gets no message when push does not turn on. The app just shows the push state as off, or never asks again.
- fix: Return a reason on each failure path (the subscribe function already returns `{ ok: false, reason: 'no_sw' }` at :255-257) and show it in the push state UI.
- effort: S
- confidence: medium

### 6.3 Queue entry removed after send, even if the server POST threw
- sev: P1
- kind: reliability
- where: public/equipos/equipos-push.mjs:330-337 (`} catch (_e) { void _e; }` around the subscription POST, then `await removePushSyncQueueEntry({` on the next statement)
- user sees: A push subscription update can be dropped with no retry if the network failed during the POST.
- fix: Only remove the queue entry after the POST returns ok; keep it when the POST fails so the next sync retries.
- effort: S
- confidence: medium (read the try block at :320-340 only partly; verify the removal is not gated by an earlier check)

### 6.4 Generic error toasts give no reason
- sev: P2
- kind: copy
- where: public/equipos/equipos-app.mjs:689 `showToast('Error al tomar.');`, :748 `showToast('Error al entregar.');`, :786 `showToast('Error.');`
- user sees: A doctor taps take or hand-off and sees "Error." or "Error al tomar." with no cause, so they cannot tell if they should retry or call someone.
- fix: Include e.message (already Spanish in api layer, see public/equipos/equipos-api.mjs:26) or a short cause such as "sin conexión" when offline.
- effort: S
- confidence: high

### 6.5 Raw server or English error text shown on load failure
- sev: P2
- kind: copy
- where: public/equipos/equipos-app.mjs:969 and :930 `e.message || 'Error al cargar.'`; public/equipos/equipos-admin.mjs:230 `<p class="equipos-error-screen"><p>${esc(...)}</p></p>`
- user sees: A load failure can show a raw technical message, and admin shows a nested <p> inside <p> (invalid HTML, layout may break).
- fix: Map known codes to Spanish copy (the code already does this for auth at :913-928). Fix the nested <p> in admin.
- effort: S
- confidence: high

### 6.6 Board poll errors are swallowed
- sev: P2
- kind: reliability
- where: public/equipos/equipos-app.mjs:833 `setInterval(() => void pollBoardStamp().catch(() => {}), ms);` and :960 `setInterval(() => void refreshBoard().catch(() => {}), POLL_MS);`
- user sees: If the connection drops, the board silently stops updating. No "sin conexión" banner, and the doctor may act on stale ownership.
- fix: Count consecutive poll failures and show a stale-data banner with last-updated time after 2 or 3 failures.
- effort: M
- confidence: medium (only the :833 and :960 lines read; banner absence not confirmed in grep)

### 6.7 Interno connection error has no retry or stale state
- sev: P2
- kind: ux
- where: public/interno/interno-app.mjs:525-526 `showToast('Error de conexión');` and `markFieldInvalid(document.getElementById('interno-sheet-hecho'), 'Error de conexión');`
- user sees: A failed save says "Error de conexión" and marks the field invalid, but the text typed is not kept for retry (not verified).
- fix: Keep the draft in the field and offer a retry button; do not mark the field as invalid, since the input was valid.
- effort: S
- confidence: low (did not read the surrounding save function)

### 6.8 Delete-history confirm uses native dialogs
- sev: P2
- kind: ux
- where: public/equipos/equipos-admin.mjs:292-298 (`!confirm('¿Borrar TODO el historial ...')` and `if (!confirm('Confirmación final: ...'))`)
- user sees: Two native browser dialogs in the middle of the app. They look out of place and cannot show the impact (count of sessions, photos).
- fix: Use the app's own modal with the counts, and require typing a word. Keep the two-step rule.
- effort: M
- confidence: high

### 6.9 Silent prune of gone push subscriptions
- sev: P2
- kind: reliability
- where: cloud/equipos-worker/src/push.js:54-57 (`if (result.gone) { ... console.warn(...pruned gone sub...) }`)
- user sees: A user whose device lost push stops getting alerts, with no sign in the app that push is dead.
- fix: Return a flag for the app to read (`push_status: gone`) so the app asks to re-enable push.
- effort: M
- confidence: medium

### 6.10 Idea: critical-patient rule in one shared module
- sev: IDEA
- kind: idea
- where: lib/entrega/guardia-chip-critical.mjs:1-14 and lib/entrega/entrega-chip-markers.mjs:12-24
- user sees: Doctors see the same "critical" meaning everywhere (census, chips, handoff header).
- fix: One exported rule (is_critical OR vasopressor OR ventilation) used by all chip and header code, with a unit test.
- effort: S
- confidence: high

## nube-sync

### 7.1 Note merge replaces the whole note doc when the incoming doc wins LWW
- sev: P1
- kind: reliability
- where: public/js/features/sync-apply/patient-entries.mjs:305-312 (`var nextNote = mergeIncomingDoc(getNotes()[existing.id], entry.note || {});`)
- user sees: A note edited on another computer can replace the local note text. Only the `anteriores` history is unioned.
- fix: Add a test that sends a note with an older or missing body field and confirm the local body survives. If it does not, merge field by field instead of whole-doc LWW.
- effort: M
- confidence: medium (mergeIncomingDoc at line 298 is read; the LWW helper it calls is not read)

### 7.2 Null note from a remote entry is treated as an empty doc
- sev: P1
- kind: reliability
- where: public/js/features/sync-apply/patient-entries.mjs:309 (`entry.note || {}`) and :316 (`entry.indicaciones || {}`)
- user sees: If a peer sends `note: null` (cleared or a partial), the local note becomes `{}` after LWW if the empty doc wins. This is the same bug class as the 2026-09-17 note wipe.
- fix: Skip the merge when `entry.note` is null, and only treat an explicit empty object as a clear.
- effort: S
- confidence: medium

### 7.3 Lab shard over the size limit fails the whole push with a Spanish message only
- sev: P1
- kind: ux
- where: cloud/sync-worker/src/sync.js:572-576 (`throw new SyncError('payload_too_large', ...)` with the 1.9 MB `labShardMaxBytes` limit from quotas.js:26)
- user sees: A push that includes a large lab result is rejected with a generic "superó el límite" text. The doctor is not told which patient or lab set caused it, and the queued op can keep retrying.
- fix: Include patientId and setId in the error details, and mark the op as rejected so it leaves the queue (recordRejectedCloudOps exists in sync-runtime-pull-push.mjs:4).
- effort: M
- confidence: medium (the throw is read; the queue behavior after the throw is not traced)

### 7.4 Raw error codes reach the status layer
- sev: P2
- kind: copy
- where: public/js/features/cloud-sync/sync-runtime-pull-push.mjs:488 and :577 (`code: cloudSyncErrorCode(err)`); public/js/features/cloud-sync/panel-conexion-handlers.mjs:511 (`code: snap?.code || ''`)
- user sees: Diagnostic rows show internal codes such as `pull_locked` (line 120) next to Spanish text. A doctor cannot act on a code.
- fix: Map each code to one Spanish sentence with a next step (for example: "Reintentar" or "Revisar la sesión"). Keep the code in the Diagnóstico detail only.
- effort: S
- confidence: medium (call sites read; the mapping table in cloud-sync-diagnostics.mjs:195 not read)

### 7.5 Backoff errors are not retried and the user gets no wait message
- sev: P1
- kind: ux
- where: public/js/features/cloud-sync/sync-runtime-pull-push.mjs:345-352 (comment: "a backoff-class error (503/D1-overload/429) is NOT retried here; it throws back to drainCloudOps"); :577-578 (`ctx.setStatus('error', message)`)
- user sees: During D1 overload or rate limit, the status shows an error instead of "En espera, se reintentará". The doctor may think data is lost and re-enter it.
- fix: Set a distinct status (for example `waiting`) for backoff-class errors, with a countdown or "se reintentará automáticamente" text.
- effort: S
- confidence: medium

### 7.6 Repull cool-down hides the real sync state for ten minutes
- sev: P2
- kind: ux
- where: public/js/features/cloud-sync/sync-runtime-pull-push.mjs:200 (`const KEYED_REPULL_RETRY_MS = 10 * 60_000;`) and :208
- user sees: After a locked pull, sync may stay stuck for up to ten minutes with no visible reason.
- fix: Show the lock reason and time-until-retry in the status line.
- effort: S
- confidence: low (the constant is read; the UI effect is inferred)

### 7.7 IDEA: show a per-patient "edited elsewhere" marker before overwrite
- sev: IDEA
- kind: idea
- where: public/js/features/sync-apply/patient-entries.mjs:297 (LWW comment: "LWW picks the doc")
- user sees: Two doctors can edit one patient. The later save wins silently. A small banner ("Cambiado por otro equipo hace 3 min") with a "ver versión anterior" link would make the win visible.
- fix: Record the losing doc in `anteriores` (already done) and surface the last `anteriores` entry in the patient header.
- effort: M
- confidence: medium

## mobile-landing

### 8.1 Offline banner is hidden on cloud mobile, so no offline signal reaches the doctor
- sev: P1
- kind: reliability
- where: public/js/features/cloud-mobile/boot.mjs:128-132 — `offline.classList.remove('visible'); offline.hidden = true;`
- user sees: On bad hospital Wi-Fi the app gives no visible "offline" warning, so the doctor may trust old labs.
- fix: Keep a small offline/last-sync chip on mobile instead of hiding it; drive it from navigator.onLine plus last successful pull time.
- effort: M
- confidence: medium (banner hidden by design here; no alternate indicator found in these files)

### 8.2 No last-sync timestamp or pull-to-refresh found in mobile code
- sev: P1
- kind: ux
- where: public/js/features/cloud-mobile/runtime.mjs:20 (`refreshCloudMobileCensusUi`) — no `lastSync`/`updatedAt` label shown; grep for pull/refresh/stale in these files finds only diagnostics
- user sees: The census looks current even when the last pull was hours ago.
- fix: Show "Actualizado hace N min" in the census header and add a pull-down or refresh button that calls the existing pull.
- effort: S
- confidence: medium (checked these files only; header may live elsewhere)

### 8.3 Tap targets 34-36px on mobile controls
- sev: P1
- kind: a11y
- where: public/styles/mobile.css:552-554 `min-height: 36px;` (census filter toggle); public/styles/mobile.css:561 `min-height: 34px;` (collapsed filter toggle); public/styles/mobile-surfaces.css:60 `min-height: 36px;` (header mode seg button)
- user sees: Small buttons are hard to hit with a thumb during rounds, and misses happen.
- fix: Raise these to 44px min-height in the `rpc-mobile-web` scope; keep padding so layout still fits.
- effort: S
- confidence: high

### 8.4 Header mode active chip 36px, expanded chip 40px
- sev: P2
- kind: a11y
- where: public/styles/mobile-surfaces.css:81 `min-height: 36px;` and public/styles/mobile-surfaces.css:98 `min-height: 40px;`
- user sees: Mode switch target is slightly under the 44px touch guideline.
- fix: Use min-height 44px on the same selectors.
- effort: S
- confidence: high

### 8.5 Lab attribute chips are 24px tall
- sev: P2
- kind: a11y
- where: public/styles/mobile.css:133-135 `min-height: 24px; box-sizing: border-box;` (`.cultivos-atb-chips .atb-chip`)
- user sees: Antibiotic chips are tiny; fine if display-only, hard if tapped.
- fix: Confirm they are display-only (cursor: default at line 134 suggests so); if they open anything, raise to 44px hit area with padding, not visible size.
- effort: S
- confidence: low (interactivity not checked in JS)

### 8.6 Focus outline removed on patient search
- sev: P2
- kind: a11y
- where: public/styles/mobile-surfaces.css:209-210 `html.rpc-mobile-web aside.patient-sidebar #patient-search:focus-visible { outline: none;`
- user sees: No visible focus ring on the search field for keyboard or switch users.
- fix: Replace with a border or box-shadow focus style instead of none.
- effort: S
- confidence: medium (replacement style may follow on next lines, not read)

### 8.7 Select focus outline removed in extra templates
- sev: P2
- kind: a11y
- where: public/styles/mobile.css:351-352 `.indica-extra-tmpl select:focus { outline: none;`
- user sees: No focus ring on template dropdowns.
- fix: Same as above: use a visible border-color change.
- effort: S
- confidence: medium

### 8.8 Keyboard covering inputs: no visualViewport handling found
- sev: P1
- kind: ux
- where: grep for `visualViewport|scrollIntoView` in public/js/mobile-web.mjs and features/cloud-mobile/ returns nothing
- user sees: On a phone, the on-screen keyboard may hide the field being typed in note or indicaciones.
- fix: Listen to window.visualViewport resize and scroll the focused input into view; test on iOS Safari.
- effort: M
- confidence: low (may be handled in shared CSS not in scope; needs device check)

### 8.9 Landscape: no orientation rules in mobile CSS
- sev: P2
- kind: ux
- where: public/styles/mobile.css:405 `@media (max-width: 899px)` and public/styles/mobile-surfaces.css:22 are width-only; grep for `orientation|landscape` finds none
- user sees: Phone in landscape gets the portrait layout; the header and sidebar may eat the height.
- fix: Add a `(orientation: landscape) and (max-height: 500px)` block that hides non-essential header rows.
- effort: S
- confidence: medium

### 8.10 Safe areas and dvh handled
- sev: P2
- kind: ux
- where: public/styles/mobile.css:445 `min-height: 100dvh;`; public/styles/mobile-surfaces.css:438 and :458 use `env(safe-area-inset-top)`; public/mobile/index.html:5 `viewport-fit=cover`
- user sees: Looks handled. Verify the bottom bar on iPhone with home indicator (mobile.css:419 uses env with fallback 0px, OK).
- fix: No change. Device check only.
- effort: S
- confidence: medium

### 8.11 Phone cannot write labs or meds (write allowlist)
- sev: IDEA
- kind: idea
- where: public/js/features/cloud-mobile/mutation-gate.mjs:1-9 `const ALLOWED = [ ... /^entries\/[^/]+\/monitoreo$/, ... /^todos\/[^/]+$/ ];`
- user sees: At the bedside the phone can edit monitoreo, estadoActual, note, indicaciones and todos, but not labs or medication from the gate's view.
- fix: Decide with the owner which bedside writes the phone needs (for example a quick lab-value note or a todo done). Then add the minimal path to ALLOWED. Do not extend by default.
- effort: M
- confidence: medium (allowlist read; UI not checked)

### 8.12 Sync diagnostics shows English and dev jargon to the doctor
- sev: P1
- kind: copy
- where: public/js/features/cloud-mobile/lab-sync-diagnostics.mjs:146 `'Sin contacto estable con Nube (Failed to fetch / red intermitente). ...'`; line 166 mentions `labSidecars`
- user sees: A Spanish sentence with an English error name and internal field names. Confusing on a ward phone.
- fix: Replace "Failed to fetch" with "sin conexión" and keep the raw error in the debug trace only; rename labSidecars to "estudios de laboratorio" in the text.
- effort: S
- confidence: high

### 8.13 Join page shows only static text if JS fails
- sev: P2
- kind: reliability
- where: public/mobile/join.html:10 `<p ...>Conectando a R+…</p>` and :7 `<script type="module" src="/js/lan-join-boot.mjs">`
- user sees: If the module fails to load, the page says "Conectando" forever with no error or retry.
- fix: Add a `<noscript>` or a timeout message that says "No se pudo conectar. Revisa la red y vuelve a escanear el código."
- effort: S
- confidence: medium

### 8.14 Token-in-URL sharing and sala regex bug in mobile entry
- sev: P2
- kind: bug
- where: public/mobile/index.html:19 `if (/^sala-[12e]|torre-hu|area-a-pensionistas$/i.test(sala))`
- user sees: The regex anchors only the first branch. A sala like "torre-hu-x" or "xarea-a-pensionistas" matches, and a bad room may be saved.
- fix: Use `/^(sala-[12e]|torre-hu|area-a-pensionistas)$/i`.
- effort: S
- confidence: high

### 8.15 Mobile CSP allows any http/https host and inline scripts
- sev: P2
- kind: debt
- where: public/mobile/index.html:6 `connect-src 'self' http: https: ws: wss:; script-src 'self' 'unsafe-inline'`
- user sees: Nothing visible. Weak protection if a page is injected.
- fix: Narrow connect-src to the configured hostUrl pattern and drop unsafe-inline once inline boot script moves to a file.
- effort: M
- confidence: medium

### 8.16 Join token stays in the URL and history
- sev: P2
- kind: debt
- where: public/mobile/index.html:14 `var token = String(params.get('token') || params.get('code') || '')` followed by `location.replace('/?' + params.toString())` at :44
- user sees: Nothing. The team code remains in the address bar and any host logs.
- fix: Store the token and then strip it from the URL; the replace at :44 keeps `token` in the query string, so remove token/code before replace.
- effort: S
- confidence: high

### 8.17 Landing has no Open Graph, canonical or social tags
- sev: P2
- kind: idea
- where: cloud/landing/index.html:5-7 has only viewport, title and description; grep finds no `og:`, `twitter:` or `canonical` in any cloud/landing/*.html
- user sees: Shared links on WhatsApp or Slack show a bare URL, no preview.
- fix: Add og:title, og:description, og:image (use img/tendencias.jpg) and a canonical link to index.html; repeat per page via the same partial.
- effort: S
- confidence: high

### 8.18 Landing never tells a phone visitor how to use R+ Móvil
- sev: P1
- kind: idea
- where: cloud/landing/index.html:31 `Disponible para macOS y Windows`; cloud/landing/site.js:9 (mobile branch) and :22 `sub: 'App de escritorio. Descárgala en tu Mac o PC.'`
- user sees: A resident on a phone is told to download a desktop app and gets no explanation of the phone companion or how to join a team.
- fix: For mobile visitors, add a short block: "Abre R+ Móvil con el código de tu equipo" with the join explanation; link to the join flow doc, not a download.
- effort: M
- confidence: medium (depends on whether a public phone entry URL exists; not verified)

### 8.19 Landing hero copy omits iPhone
- sev: P2
- kind: copy
- where: cloud/landing/index.html:21 `tus compañeros ven lo mismo desde su Mac o iPad.`
- user sees: The page names Mac and iPad but not iPhone, the device on rounds.
- fix: Say "desde su Mac, iPad o iPhone" if the companion is live on iPhone; confirm first.
- effort: S
- confidence: low (product status not verified in code)

### 8.20 Two privacy pages with different language and links
- sev: P2
- kind: copy
- where: cloud/landing/_header.html:6 links `privacidad.html`; cloud/landing/_footer.html:6 links `privacy.html`; privacy.html:106 `<div lang="en">` (bilingual block)
- user sees: Header and footer send visitors to different privacy pages, one mixed Spanish and English.
- fix: Keep one privacy page (privacidad.html, Spanish) and redirect privacy.html to it; keep an English block only if the owner wants it.
- effort: S
- confidence: high

### 8.21 English block in support page and mixed title
- sev: P2
- kind: copy
- where: cloud/landing/support.html:55 `<div lang="en">`; cloud/landing/privacy.html:6 `Política de privacidad / Privacy Policy · R+`
- user sees: Mixed-language titles and blocks on a Spanish site.
- fix: Keep English only where the store listing needs it; state it as a deliberate choice.
- effort: S
- confidence: medium

### 8.22 Landing tagline and trust copy are clear
- sev: P2
- kind: copy
- where: cloud/landing/index.html:54-55 ("R+ no interpreta tus labs ... No da interpretaciones ni diagnósticos"); cloud/landing/_footer.html:3 (limits statement)
- user sees: Clear "what R+ does not do" message, repeated in footer. Good trust signal. No change needed; listed so the owner keeps it.
- fix: None.
- effort: S
- confidence: high

### 8.23 Landing: no lang-specific alt text audit
- sev: P2
- kind: a11y
- where: cloud/landing/index.html:38 has alt text on the hero image; not checked on other pages or on icon-only links
- user sees: Possibly missing labels on icon-only buttons.
- fix: Run an alt/aria check on all landing pages.
- effort: S
- confidence: low

### 8.24 Download script hides mobile route behind releases list
- sev: P2
- kind: ux
- where: cloud/landing/site.js:9-10 (os detection) and :22 (mobile branch sends to `BASE + '/latest'`)
- user sees: A phone tap on "Ver descargas" opens a GitHub releases page with desktop installers.
- fix: Covered by the phone-visitor finding above; no separate change.
- effort: S
- confidence: high

## onboarding-settings-updates

### 9.1 Full backup card description understates what it saves
- sev: P1
- kind: doc-output
- where: public/js/features/settings-backups-view.jsx:53 `<Card title="Todo" desc="Pacientes, notas e indicaciones."><Act fn="exportDataBackup" /></Card>`
- user sees: The "Todo" export says it has patients, notes and indications, so a doctor may not know labs, Manejo or other saved data are in the file or are missing from it.
- fix: Read the full key list of `buildBackupDataFromMemory` (public/js/features/platform/import-backup/backup-payload.mjs:11) and make the copy match it exactly.
- effort: S
- confidence: low (I saw only the first 12 lines of the payload builder; the lab key `lhPersist` at line 23 suggests labs are included.)

### 9.2 Updates download and install silently on quit
- sev: P1
- kind: ux
- where: packages/im/main.js:380-381 `_autoUpdater.autoDownload = true;` / `_autoUpdater.autoInstallOnAppQuit = true;`
- user sees: A new build downloads in the background and installs on the next quit, with no clear sign to the doctor which version runs next.
- fix: Keep the download, but show the pending version in the Ajustes status row until restart, and make the install-on-quit state visible.
- effort: M
- confidence: medium

### 9.3 Background update-check failures are hidden
- sev: P1
- kind: reliability
- where: public/js/features/platform/updater/electron-handlers.mjs:213-219 `function handleUpdateError(msg) { var show = shouldSurfaceUpdateCheckError(updaterState); ... if (!show) return;`
- user sees: If the automatic check fails, nothing appears. The doctor never learns the app is stuck on an old version unless they press "check" by hand.
- fix: Add a small persistent status line (last successful check date) in Ajustes > Acerca de, so silent failure is visible without a modal.
- effort: S
- confidence: high

### 9.4 Boot failure dialogs show raw detail and point to reinstall
- sev: P1
- kind: copy
- where: packages/im/main.js:1415 `dialog.showErrorBox('R+ no pudo iniciar', detail);` and main.js:1498-1499 `Reinstala desde GitHub o contacta soporte.`
- user sees: At startup a raw JS error message is shown, or the user is told to reinstall from GitHub. There is no in-app recovery step and no error code to give support.
- fix: Map known causes to a short Spanish message plus a code (for example `BOOT-MODULE-VERIFY`), and keep the raw detail in the log only.
- effort: M
- confidence: high

### 9.5 Unlock fallback message is raw text
- sev: P2
- kind: copy
- where: public/js/features/db-unlock-errors.mjs:86 `return detail || 'No se pudo desbloquear la base de datos.';`
- user sees: If the native layer gives no code, the doctor sees the internal `cause` or `message` string.
- fix: Return the generic Spanish message and keep `detail` for the log.
- effort: S
- confidence: medium

### 9.6 Locked-DB copy sends user to a recovery code with no path shown
- sev: P2
- kind: ux
- where: public/js/features/db-unlock-errors.mjs:100 `'La base clínica está bloqueada. Usa tu código de recuperación en el diálogo de desbloqueo — ' +`
- user sees: The message says to use the recovery code, but it does not say where the code is or what to do if the doctor has lost it. Forgotten-password recovery is not explained at this point.
- fix: Add one line on where the recovery code was saved (at first setup) and the next step if it is missing.
- effort: S
- confidence: medium

### 9.7 Rollback override dialog is technical
- sev: P2
- kind: copy
- where: packages/im/main.js:716-724 `message: \`¿Mantener la versión ${version} aunque falle la verificación o el arranque?\`` and `detail: 'Esto desactiva la restauración automática...'`
- user sees: An IT-style choice ("Mantener versión pese a fallos") is shown to a doctor who has no way to judge it.
- fix: Keep it for support use only, or move it behind a support-only setting. Do not show it to a normal user at boot.
- effort: S
- confidence: medium

### 9.8 Empty catches hide main-process failures
- sev: P2
- kind: debt
- where: packages/im/main.js:390 `} catch (_e) { /* noop — falls back to electron-builder's baked-in feed */ }`; also main.js:83, 111, 183, 212, 857 (same pattern).
- user sees: When a setting or feed fails, nothing is logged or shown, so support has no trail.
- fix: Log each catch with `console.warn` and the setting name. One line per catch.
- effort: S
- confidence: high

### 9.9 Minimum window width is 960 px
- sev: P2
- kind: ux
- where: packages/im/main.js:245 `minWidth: 960,`
- user sees: On a small or split-screen Mac window, the layout may cut off controls. No test was found for narrow widths in this scan.
- fix: Measure the narrow layout of the Labs and Paciente panes at 960 px; if they break, set the minimum by layout need.
- effort: S
- confidence: low

### 9.10 IDEA: One-page first-run checklist
- sev: IDEA
- kind: idea
- where: public/js/features/settings-help/tour-flow-onboarding.mjs (tour flow present; not deeply read)
- user sees: A new doctor must find the tour, then the templates, then a first patient, with no short path to a first .docx.
- fix: A first-run card that links to one synthetic patient and the paste-to-.docx path, with a Spanish step count.
- effort: M
- confidence: low

## data-layer

### 10.1 Change log marked synced before cloud outbox flush — FIXED (checked 2026-12-28)
- sev: P0
- kind: reliability
- where: public/js/clinical-repo-sync-drain.mjs:43 `enqueueCloudMutation(item.clientMutationId, item.ops);` ; :51 `const marked = await markClinicalChangesSynced({` ; :65 `await flushCloudSyncOutbox();`
- user sees: If the app quits or the network drops after the change is marked synced but before the upload, that edit never reaches Nube. Nothing tells the user.
- fix: Flush (or persist the outbox durably) before marking changes synced. Only mark after the server ack.
- effort: M
- confidence: medium (outbox durability in mutate-bridge not verified: public/js/features/cloud-sync/mutate-bridge.mjs:69-82 only shows enqueue in memory via bridgeRuntime.outbox)

### 10.2 Passphrase change rekeys in place with no backup — FIXED (checked 2026-12-28)
- sev: P0
- kind: reliability
- where: lib/db/db-manager-auth-unlock-flows.mjs:407 `db.pragma('journal_mode = DELETE');` ; :408 `db.pragma(\`rekey = "x'${newKeyHex}'"\`);`
- user sees: If the rekey fails midway (crash, power loss), the database may be unreadable with both old and new passphrase.
- fix: Copy the DB file (or VACUUM INTO) to a backup before rekey, and delete the backup only after success.
- effort: S
- confidence: high

### 10.3 Writes queued during lock can run against a closed DB — FIXED (checked 2026-12-28)
- sev: P0
- kind: reliability
- where: lib/db/db-manager.mjs:18-22 `assertUnlocked(); const db = getDb(); return queue.enqueue(() => db.transaction(...`; lib/db/db-manager-auth-internals.mjs:86 `db.close();`
- user sees: A save started just before lock can fail with a raw SQLite error, or the write is lost. The db handle is captured at call time, not run time.
- fix: Resolve db inside the queued callback and drain the queue before close in lockDb.
- effort: S
- confidence: medium

### 10.4 Write queue is in memory only
- sev: P1
- kind: reliability
- where: lib/write-queue.js:3-11 (`let chain = Promise.resolve();` only, no persistence, no retry)
- user sees: Pending writes are lost on quit. Failed writes are swallowed (`chain = run.catch(() => {})`), and the caller gets the rejection but nothing persists it.
- fix: Persist pending work or add retry, or at least block quit while the queue is non-empty.
- effort: M
- confidence: medium

### 10.5 Change log grows forever
- sev: P1
- kind: debt
- where: lib/clinical-repo/change-log.mjs:51-72 (INSERT only); no DELETE on clinical_change_log anywhere in lib/. Compare lib/db/clinical-access-users.mjs:216 which prunes user_activity_log.
- user sees: Nothing today. Over years the table and the unsynced index grow and slow sync reads.
- fix: Delete rows where synced_at is older than N days after a successful sync.
- effort: S
- confidence: high

### 10.6 Mark-synced loop runs one UPDATE per id
- sev: P2
- kind: perf
- where: lib/clinical-repo/change-log.mjs:119-129 (stmt.run per id inside transaction)
- user sees: Slow sync on a backlog. Transaction keeps it safe.
- fix: One `UPDATE ... WHERE change_id IN (...)` in chunks of 500.
- effort: S
- confidence: high

### 10.7 Unsynced-change query has no patient index
- sev: P2
- kind: perf
- where: lib/clinical-repo/change-log.mjs:96-106; index at lib/db/schema-migrate-v23-clinical-change-log.mjs:15-16 covers (synced_at, id) only.
- user sees: Nothing at current scale.
- fix: None needed now. Revisit if per-patient queries are added.
- effort: S
- confidence: low

### 10.8 Unknown JSON in blob keys is silently ignored
- sev: P2
- kind: debt
- where: lib/clinical-repo/change-log.mjs:16-22 `} catch { /* ignore */ }`
- user sees: A corrupt blob-key list becomes an empty change with no log line. Sync may skip data silently.
- fix: Log a warning with the change id.
- effort: S
- confidence: high

### 10.9 Bed sort key collides on odd labels
- sev: P1
- kind: bug
- where: lib/patient-bed-sort-key.mjs:5-10 (`bedLabel.match(/\d+/g)`; `n0 * 1000 + n1`)
- user sees: A label like "Cama 1 Sala 3" sorts as 1003 and can land among real bed 1003. Labels with no digits return null and fall to the end.
- fix: Parse only the first pattern (e.g. /^(\d+)\s*[-.]?\s*(\d+)?/) and sort unknowns last explicitly.
- effort: S
- confidence: medium

### 10.10 Bed sort uses fixed 1000 multiplier
- sev: P2
- kind: bug
- where: lib/patient-bed-sort-key.mjs:10 and :17 (`* 1000`)
- user sees: Bed numbers 1000 and above break ordering. Rare in practice.
- fix: Use a tuple compare instead of a packed number.
- effort: S
- confidence: high

### 10.11 Eventualidad dedupe drops distinct entries with the same first 160 chars — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: lib/drive-import/merge-eventualidades.mjs:8-10 (key = day + first 160 chars); :28-30 (`skipped += 1; continue;`)
- user sees: Two different events on the same day with the same opening text: the second is dropped and counted as "skipped". The user never sees it.
- fix: Include the full normalized text (or a hash) in the key, and show the skipped count in the import summary.
- effort: S
- confidence: high

### 10.12 Import skip count is not shown to user
- sev: P1
- kind: ux
- where: lib/drive-import/merge-eventualidades.mjs:35 returns `{ toAdd, skipped }`; no caller reviewed in this scan.
- user sees: Import reports nothing about dropped rows.
- fix: Surface `skipped` in the import result toast.
- effort: S
- confidence: low (caller not read)

### 10.13 Dead no-op passed to auth deps
- sev: P2
- kind: debt
- where: lib/db/db-manager.mjs:92 `schedulePendingAudit: () => {},`
- user sees: Nothing.
- fix: Delete the no-op or wire it to the real scheduler.
- effort: S
- confidence: medium

### 10.14 Backup export uses VACUUM INTO with string interpolation
- sev: P2
- kind: reliability
- where: lib/db/ipc-handlers-register-core.mjs:371 `db.exec(\`VACUUM INTO '${escaped}'\`);` ; :373 `fs.copyFileSync(dbPath, filePath);`
- user sees: A path with quotes is escaped by hand. Fallback copies the live file while WAL is open, which can produce an inconsistent backup.
- fix: Use VACUUM INTO only. Drop the copyFileSync fallback or checkpoint first.
- effort: S
- confidence: medium

### 10.15 Migration-probe renames files with no check
- sev: P2
- kind: reliability
- where: lib/db/migration-probe.mjs:100-101 `fs.renameSync(hostPath, hostBackup);`
- user sees: Nothing unless rename fails across volumes.
- fix: Wrap in try and log the error.
- effort: S
- confidence: low

### 10.16 Idea: automatic pre-migration snapshot
- sev: IDEA
- kind: idea
- where: lib/db/db-manager-auth-internals.mjs:104 (`conn.pragma('journal_mode = WAL')`) is the open path; no snapshot before schema migrations.
- user sees: A bad migration on a live clinical DB has no quick rollback.
- fix: Copy the DB to a dated backup before running any migration, keep the last 3.
- effort: M
- confidence: medium

### 10.17 Idea: restore from backup in the UI
- sev: IDEA
- kind: idea
- where: lib/db/ipc-handlers-register-core.mjs:313-375 (export only; no restore handler seen in this scan)
- user sees: Backups can be made but not easily restored.
- fix: Add a guided restore with a confirm step.
- effort: L
- confidence: low

## styles-a11y

### 11.1 Soap modal input focus: outline removed, only border tint left
- sev: P1
- kind: a11y
- where: public/styles/modals.css:154 `.soap-modal input[type="text"]:focus, ... textarea:focus {` and :158 `  outline: none;`
- user sees: keyboard user tabs into SOAP fields and sees only a faint border tint change, no clear focus ring.
- fix: replace with `:focus-visible { box-shadow: var(--focus-ring); }` as base.css:715-721 already does for other fields.
- effort: S
- confidence: high

### 11.2 Fit-block inputs: focus outline removed, border-only feedback
- sev: P1
- kind: a11y
- where: public/styles/workbench-kit.css:1287 `.fit-block input:focus,` and :1291 `  outline: none;`
- user sees: focused field shows only a border color change. Same pattern at settings.css:790-796 (`.settings-acc-select--compact:focus`, outline none) and mobile.css:348-354 (`.indica-extra-tmpl select:focus`, outline none).
- fix: use `:focus-visible` with `var(--focus-ring)` box-shadow, keep the border tint.
- effort: S
- confidence: high

### 11.3 Mobile surfaces: no :focus-visible rule at all
- sev: P1
- kind: a11y
- where: public/styles/mobile.css:352 `  outline: none;` (0 `focus-visible` matches in file)
- user sees: on touch-plus-keyboard devices, focused controls in mobile.css have no ring.
- fix: add one `:focus-visible` ring rule for interactive mobile controls, or reuse base.css focus rules.
- effort: S
- confidence: medium (the grep count is 0; some rules may come from base.css)

### 11.4 Looping pulse with no reduced-motion guard in base.css
- sev: P1
- kind: a11y
- where: public/styles/base.css:542 `  animation: pjp-pulse 1.4s ease-in-out infinite;` (no `prefers-reduced-motion` in base.css)
- user sees: pending-jobs pill pulses forever even when the OS asks for less motion. base.css:484, :504, :536 also animate (fade-in).
- fix: add `@media (prefers-reduced-motion: reduce) { .pending-jobs-pill.visible { animation: none; } }` in base.css. Docs say reduced motion collapses all motion (design.md:16).
- effort: S
- confidence: high

### 11.5 Muted ink text fails WCAG AA on paper background
- sev: P1
- kind: a11y
- where: DESIGN.new.md:7-9 (`ink-muted: "#6c6c70"`, `ink-tertiary: "#717176"`, `paper: "#eceae6"`)
- user sees: secondary labels on the grey paper background are low contrast (computed: ink-muted on paper 4.35:1, ink-tertiary on paper 4.04:1; both below 4.5:1 for normal text). On surface #f8f7f4 they pass (4.88, 4.53).
- fix: darken ink-muted to about #62626a or stop using muted text on paper. Check where `--paper` is the background before changing.
- effort: S
- confidence: medium (contrast computed by me from the hex values; not checked against the real rendered elements)

### 11.6 Design doc says contrast passes, numbers say otherwise
- sev: P1
- kind: a11y
- where: design.md:83 `contrast: pass (tokens + HC)`
- user sees: nothing directly. Future work trusts a false "pass".
- fix: re-run contrast on paper-backed text and update the line, or fix item above first.
- effort: S
- confidence: medium

### 11.7 Colored left-border stripes on cards (owner rule bans them)
- sev: P1
- kind: ux
- where: public/styles/modals.css:352 `  border-left: 4px solid var(--action);` (`#tour-dock.tour-dock--guardia .tour-dock-inner`)
- user sees: a thick teal bar on the left edge of a card. Owner calls this AI slop (memory: no side-stripe accents).
- fix: remove the border-left, use shade + spacing (`--shadow-1`) per workbench-tokens.css:36-37.
- effort: S
- confidence: high

### 11.8 More colored left-border stripes (3px and 2px)
- sev: P2
- kind: ux
- where: public/styles/mobile.css:175-177 (`.atb-ris-hover-panel--r/--i/--s { border-left: 3px solid ...}`); mobile.css:303 `border-left: 2px solid var(--action); padding: 4px 8px; border-radius: 4px;`; public/styles/med-pharm-profile.css:962 `border-left: 2px solid color-mix(in oklab, var(--primary) 55%, var(--border));`
- user sees: colored side bars on hover panels and a list item.
- fix: remove or swap to hairline or background tint. Note `var(--primary)` at med-pharm-profile.css:962 is not in workbench-tokens; check it is defined.
- effort: S
- confidence: high

### 11.9 Text-button and card radius not from tokens
- sev: P2
- kind: debt
- where: public/styles/mobile.css:303 `border-radius: 4px;` (same line as border-left stripe); counts across files: `border-radius: 8px` 47x, `12px` 22x, `16px` 15x, `4px` 18x
- user sees: nothing directly. Shapes drift from the token scale (design.md:75 says buttons are pill, 8px only for icon buttons/menus).
- fix: map each to `--radius-*` token. Start with buttons (design.md:75 rule).
- effort: M
- confidence: medium

### 11.10 Pill button list is a manual selector list
- sev: P2
- kind: debt
- where: public/styles/soft-ui.css:50-68 (`/* Tier C — buttons (pill) */` list with `!important`)
- user sees: a button not in this list keeps its old shape, so the owner rule (text buttons pill-round) depends on memory.
- fix: one rule `button:not(.icon-btn)` in base.css, then remove list. Check ui-policy.json:65 (`button, [role=button]`) first.
- effort: M
- confidence: medium

### 11.11 Focus-visible rule missing in many files
- sev: P2
- kind: a11y
- where: 0 `focus-visible` matches in public/styles/soft-ui.css, components.css, overlays.css, ui-overlay.css, skeleton.css, rams-tufte-workbench.css, eventualidades.css, mobile.css (grep count)
- user sees: keyboard focus on controls in these surfaces relies on base.css only, or nothing.
- fix: confirm via one keyboard pass in the app; add focus ring in the shared overlay rule.
- effort: M
- confidence: low (count only; base.css may cover)

### 11.12 `outline: 0` on search input with no replacement in window
- sev: P2
- kind: a11y
- where: public/styles/lab.css:3526 `  outline: 0;` (`.lab-search-input`)
- user sees: search box shows no focus ring if the wrapper has no focus style.
- fix: add `.lab-search-input:focus-visible` ring on the wrapper.
- effort: S
- confidence: low

### 11.13 Command palette input has no visible focus style in window
- sev: P2
- kind: a11y
- where: public/styles/cmdk.css:41 `  outline: none;` (input block 37-43)
- user sees: cmdk input focus is not visible in this rule. Parent may add it.
- fix: add focus ring on `.cmdk` input, or confirm parent styles.
- effort: S
- confidence: low

### 11.14 Input-like element with outline none and no ring
- sev: P2
- kind: a11y
- where: public/styles/ui-patterns.css:99-105 (`outline: none;` at :103, font 13px)
- user sees: unknown without the element. Check what uses this class.
- fix: add `:focus-visible` ring.
- effort: S
- confidence: low

### 11.15 Spinner loops with no reduced-motion guard
- sev: P2
- kind: a11y
- where: public/styles/mobile-surfaces.css:556 `  animation: rpc-cloud-mobile-spin 0.8s linear infinite;`
- user sees: spinning icon always spins. A spinner is needed for progress, so keep it but slow it under reduced motion.
- fix: reduced-motion block with `animation-duration: 2s`.
- effort: S
- confidence: high

### 11.16 Hard-coded dark-mode colors outside tokens
- sev: P2
- kind: debt
- where: public/styles/workbench-tokens.css:62-64 (`--card-bg: #1a1e26;`, `--sunken-bg: #0e1015;`, `--chip-bg: #232833;`)
- user sees: dark cards do not follow token changes in the light set.
- fix: derive from `--color-*` tokens with color-mix, as the light values do (lines 43-45).
- effort: S
- confidence: medium

### 11.17 Two radius/type systems in one token file
- sev: P2
- kind: debt
- where: public/styles/workbench-tokens.css:41 `--card-radius: 16px;` vs `--wb-card-radius: var(--radius-lg)` at :13; and `--type-*` at :50-54 sets a 12/14/16/20/24 type scale while files use 11px (141x) and 10px (69x) and 12.5px (34x) directly
- user sees: card corners differ by section; small text in several places is below 12px.
- fix: pick one radius (token `--radius-lg`) and one type scale; delete the duplicate.
- effort: M
- confidence: medium

### 11.18 Header says "Snap type to scale", but 11px and 10px still used
- sev: P2
- kind: a11y
- where: public/styles/workbench-tokens.css:49 comment `Snap the shared type tokens to the scale (12 14 16 20 24)`; grep: `font-size: 11px` 141x, `font-size: 10px` 69x across public/styles
- user sees: dense labels at 10-11px are hard to read on rounds.
- fix: raise floor to 12px for body/labels, keep 11px only for badges. Check design.md type rules first.
- effort: M
- confidence: medium

### 11.19 Important overrides on card borders (fight the cascade)
- sev: P2
- kind: debt
- where: public/styles/rams-tufte-workbench.css:17-18 `  border: 0 !important;` / `  box-shadow: var(--shadow-1) !important;` (also soft-ui.css:19, :40, :47 `!important`)
- user sees: nothing directly. Future style changes silently fail.
- fix: raise selector specificity or delete the old border rules in workbench-surfaces.css, then drop the `!important`.
- effort: M
- confidence: high

### 11.20 !important count piles
- sev: P2
- kind: debt
- where: grep counts of `!important` per file: base.css 36, mobile.css 29, expediente.css 25, overlays.css 24, settings.css 20, mobile-surfaces.css 17, pase-board.css 16, motion.css 15, modals.css 14
- user sees: nothing directly.
- fix: remove overrides in a later pass. Start with base.css.
- effort: L
- confidence: medium

### 11.21 Two overlay style systems
- sev: P2
- kind: debt
- where: public/styles/ui-overlay.css:1 `/* Hybrid H · Spec B overlay kit — keep ≤600 lines */` and public/styles/overlays.css:1-4 `/* Glass treatment for overlay surfaces (design system phase 1). ...`
- user sees: nothing directly. Two glass/overlay rules compete.
- fix: merge into one file. Check which one index.src.html loads (not in lines 39-42 I read).
- effort: M
- confidence: low

### 11.22 High-contrast mode only removes shadows
- sev: P2
- kind: a11y
- where: public/styles/workbench-tokens.css:67-71 (`html.high-contrast { --shadow-1: none; --shadow-2: none; --shadow-3: none; }`)
- user sees: in high-contrast mode, colors and borders are unchanged in this file. design.md:65 says accent goes to ink/black-white in HC.
- fix: add HC overrides for `--color-accent` and borders here, or confirm they live elsewhere.
- effort: S
- confidence: low (other HC files not read)

### 11.23 No print stylesheet anywhere in public/styles
- sev: P2
- kind: doc-output
- where: grep `@media print` in public/styles: 0 matches
- user sees: printing a patient view or lab table prints app chrome and dark-mode card colors.
- fix: one short `@media print` block hiding sidebar and header, forcing `--card-bg: #fff`.
- effort: S
- confidence: medium

### 11.24 Z-index magic number for overlay scrim
- sev: P2
- kind: debt
- where: public/styles/ui-overlay.css:17 `  z-index: 10000;`
- user sees: nothing directly. Layers are not named; new overlays may stack wrong.
- fix: define `--z-overlay` tokens in workbench-tokens.css.
- effort: S
- confidence: low

### 11.25 Design doc says dark is first-class and reduced motion honored
- sev: P2
- kind: debt
- where: docs/core/06-design-system.md:19 `- Dark is first-class; honor reduced motion/transparency.`
- user sees: nothing directly. Doc claim is not met (see reduced-motion findings in base.css:542 and mobile-surfaces.css:556).
- fix: update doc after guards are added, or link the gap.
- effort: S
- confidence: high

### 11.26 Small files that could merge
- sev: P2
- kind: debt
- where: public/styles/soft-ui.css (78 lines, radius tiers), public/styles/workbench-tokens.css (71 lines, tokens), public/styles/rams-tufte-workbench.css (82 lines, card overrides), public/styles/components.css (54 lines)
- user sees: nothing directly. Three token/override files load in fixed order (index.src.html:39-42), so a change in one can be undone by another.
- fix: merge soft-ui.css and workbench-tokens.css into one tokens file; keep rams overrides as the last file.
- effort: M
- confidence: medium

## backlog

### 12.1 Censo lab diagrams still loads at app start (PLAN `censo-lab-diagrams`)
- sev: P1
- kind: debt
- where: packages/core/public/js/censo-export.mjs:7 — `import { attachCensoLabDiagrams } from './censo-labs-diagrams.mjs';`
- user sees: The census module pulls in the diagram code on every app start, which the PLAN says breaks the eager chunk budget (131 > 130).
- fix: Make the import dynamic inside the export call (`censo-export.mjs:200`), as the PLAN note says.
- effort: S
- confidence: high
- status: STILL OPEN (PLAN row is still `[ ]`; the static import is still there)

### 12.2 Census: fold archived patients into sala views (PLAN `censo-optional-cols`)
- sev: P2
- kind: ux
- where: packages/core/public/js/censo-table-columns.mjs:17 — `CENSO_OPTIONAL_COL_KEYS = ['meds', 'accesos', 'cultivos', 'pend']` (hide-columns part exists)
- user sees: Archived patients still take space in sala views. No «Archivados» folding was found.
- fix: Add the «Archivados» `<details>` to `public/js/features/sala-view-variants.mjs`. Grep finds the word only in test files and `.old.json`.
- effort: S
- confidence: medium
- status: UNCLEAR (column hiding is done; archived folding is not found in the sala view code)

### 12.3 Estudios red + arrow labels not built (handoff «Not built»)
- sev: P2
- kind: idea
- where: packages/core/public/js/features/lab-history-batch-copy-modal.mjs:88 (Estudios copy text is plain lines; no red/arrow marker in code)
- user sees: Estudios output has no red arrow. The owner decided Nota stays without red arrows, but Estudios was never decided in the handoff.
- fix: Ask the owner whether Estudios should get the red arrow. Do not build without a decision.
- effort: S
- confidence: medium
- status: UNCLEAR (the handoff row is mixed; the owner answer covers only Nota)

### 12.4 Nota N/V/HD/HI/NM tenue labels (handoff «Not built»)
- sev: P2
- kind: copy
- where: no match in packages/core/public/js for «tenue» in Nota code (grep hits are help text and unrelated trend arrows at `public/js/features/lab-trend-arrows.mjs:2`)
- user sees: Nota labels N/V/HD/HI/NM are not shown as muted. Handoff says «needs data or a product call».
- fix: Ask the owner for the product call. No code path exists yet.
- effort: S
- confidence: medium
- status: STILL OPEN (no code found)

### 12.5 Bulk paste batches Nube pushes (PLAN `sync-bulk-paste-batching`, still `[~]`)
- sev: P1
- kind: reliability
- where: packages/core/public/js/features/cloud-sync/mutate-bridge.mjs:154 — `enqueueEntityOps(CLOUD_BATCH_MUTATION_ID, ops);` (one enqueue per call; batching during a bulk paste was not found)
- user sees: A big paste may send many separate pushes to Nube. Slower sync, more chance of partial state.
- fix: Confirm the batch path for bulk paste, then add a test on the paste path. Scope of the PLAN item is unclear from code.
- effort: M
- confidence: low
- status: UNCLEAR (a batch mutation id exists; the bulk-paste-specific batching was not found)

### 12.6 Module signing (PLAN `feed-module-signing`, still `[~]`)
- sev: P0
- kind: reliability
- where: packages/core/lib/module-update-fetch.mjs (references module signature); working tree has `packages/core/public/js/module-signature.txt` modified (git status)
- user sees: Module updates may load without a signature check if the verify path is not wired. Not confirmed.
- fix: Read `module-update-fetch.mjs` for the verify call and add a test that a bad signature is rejected. Do not guess.
- effort: M
- confidence: low
- status: UNCLEAR (signature code exists; verification enforcement not proven in this scan)

### 12.7 Safe UI test mode with fake patients (PLAN `ui-test-mode`, still `[ ]`)
- sev: P2
- kind: debt
- where: packages/core/lib/ui-test-mode-guard.js:1-12 (boot guard for `R_PLUS_UI_TEST_MODE=1`); packages/core/lib/ui-test-seed.mjs:14
- user sees: Nothing yet for the user. The guard and seed exist, so the PLAN row is stale or partly done.
- fix: Update the PLAN row after checking the seed reaches a full UI run. Owner decides if it is done.
- effort: S
- confidence: medium
- status: UNCLEAR (guard and seed built; PLAN still `[ ]`)

### 12.8 Urine NEGATIVO results are never flagged as unknown rows (known ponytail gap, repeat of 2026-11-10)
- sev: P1
- kind: bug
- where: packages/core/public/js/lab-bulk-paste.mjs:300-301 — `ponytail: text-only results (NEGATIVO) are never flagged`
- user sees: A text-only result such as NEGATIVO can be missed in paste review with no warning. The 2026-11-10 MISTAKES entry was the same class of miss.
- fix: Extend the probe for text-only rows, or add a test with a NEGATIVO line in the bulk paste fixture.
- effort: M
- confidence: medium
- status: STILL OPEN (ponytail comment is still the only mention)

### 12.9 «Quitar línea» still matches rendered text (repeat of MISTAKES 2026-11-26)
- sev: P1
- kind: bug
- where: packages/core/public/js/features/lab-panel-history.mjs:762 — `rt.showToast('No se encontró esa línea', 'error');` after `dropLabLine(daySets, text, groupSets)` in `removeLabHistoryLine`
- user sees: Removing a merged lab line can say «No se encontró esa línea» even though the line is on screen.
- fix: Match by section and source set (as MISTAKES prevention says), not by text. Fix `dropLabLine` once, not per caller.
- effort: M
- confidence: medium
- status: STILL OPEN (the function still takes `text` and the fix from the MISTAKES entry is not visible in this function; no merged-row test found in `scripts/e2e/lab-trends.e2e.mjs`)

### 12.10 «Registro por pasos» never checked live (handoff row for `registro-pasos`)
- sev: P1
- kind: ux
- where: packages/core/public/js/features/estado-actual-registro-steps.mjs (`onFormEdited` early return per MISTAKES 2026-11-10)
- user sees: Steps may advance while the nurse is still typing. The MISTAKES entry is about this exact file.
- fix: Run the step flow with a synthetic busy patient, once, at the end. Add an E2E for it.
- effort: S
- confidence: medium
- status: UNCLEAR (handoff says built, not checked live; no E2E spec named for registro steps in `scripts/e2e/`)

### 12.11 Census lab diagram E2E and Torre HU sidebar not committed (handoff rows)
- sev: P2
- kind: debt
- where: handoff `docs/core/20-claude-code-handoff.md` rows for `torre-reparto` (2026-12-01, not committed) and `preact-ui-p4` (committed, not pushed)
- user sees: Work is on local main only. A clean checkout may not have it.
- fix: Owner decides when to commit/push. Not a code bug.
- effort: S
- confidence: high
- status: STILL OPEN (process debt, not code)

### 12.12 Module update path has no E2E and CI runs no E2E
- sev: P1
- kind: reliability
- where: `.github/workflows/ci.yml` (grep for `e2e` returns 0 matches; the gates are build:ui, lint, metrics:check, test)
- user sees: Nothing directly. A broken E2E flow can reach main without any failing gate.
- fix: Decide with the owner whether a smoke E2E joins CI. Per CLAUDE.md, E2E is run by hand at end of work.
- effort: M
- confidence: high
- status: STILL OPEN (by design per CLAUDE.md, but it is a real gap)

### 12.13 Mistake 2026-10-06 family: stale Nube room copies (incremental pulls)
- sev: P1
- kind: reliability
- where: MISTAKES.md:1165 — root cause: incremental pulls never carry old rows
- user sees: Sync can show stale room data after pulls. Fixed in one round, but the root cause (incremental-only pulls) is noted and not shown as closed.
- fix: Check whether a full-room re-pull exists. Not verified in this scan.
- effort: M
- confidence: low
- status: UNCLEAR (root cause recorded; code fix not verified)

### 12.14 Gaps in E2E coverage (flows with no spec in `scripts/e2e/`)
- sev: P1
- kind: debt
- where: `scripts/e2e/` has 65 entries. No spec found for: clinical onboarding (pase), `.docx` nota export end-to-end from paste, Nube module signed update, backup/restore, Ajustes PIN lock flow beyond `db-unlock.e2e.mjs`
- user sees: These flows can break with no test catching it until a user hits them.
- fix: Owner picks the top 2 flows. Lab paste to `.docx` already has `labs-to-docx.e2e.mjs`.
- effort: M
- confidence: medium
- status: UNCLEAR (spec names checked by ls; a flow may be covered under another name)

### 12.15 Code markers with open ceilings (ponytail / chisle)
- sev: P2
- kind: debt
- where:
  - packages/core/lib/db/ipc-handlers-register-guardia.mjs:132 — `ponytail: main has no signed-in session, so userId is still renderer-supplied.` (trust boundary; STILL OPEN)
  - packages/core/public/js/features/cloud-sync/cloud-census-sala-push.mjs:357 — `ponytail: offline undo → push fails, team stays without the patient` (STILL OPEN)
  - packages/core/public/js/features/cloud-sync/mutate-bridge-ops.mjs:179 — `oldest Anteriores copies leave the Nube payload first; this device keeps all 30` (ceiling noted)
  - packages/core/public/js/features/cloud-sync/panel-conexion-views.mjs:31 — `Conexión doesn't track WS close codes` (diagnostics gap)
- user sees: Guardia handoff trusts a renderer-supplied user id. Offline undo can drop a patient from the team.
- fix: The guardia user id is a trust-boundary item. Main should take the user from the session. Owner must decide priority.
- effort: M
- confidence: high (for guardia user id), medium (for others)
- status: STILL OPEN

### 12.16 Old-format snapshot files still in features
- sev: P2
- kind: debt
- where: packages/core/public/js/features/cloud-sync/panel-conexion-view.old.json, panel-admin-view.old.json (and other `.old.json`)
- user sees: Nothing. Dead files add confusion for future agents.
- fix: Delete if unused. Grep for imports before deleting.
- effort: S
- confidence: medium
- status: UNCLEAR (not checked for imports)

### 12.17 Error-handling doc is a placeholder
- sev: P2
- kind: debt
- where: docs/core/13-error-handling.md:1-15 (status `reserved`, placeholder body)
- user sees: Nothing. No single place describes recovery behavior.
- fix: Write the doc from the existing db-encryption and LiveSync docs, or leave it marked reserved.
- effort: S
- confidence: high
- status: STILL OPEN

### 12.18 Stale PLAN rows
- sev: P2
- kind: debt
- where: PLAN.md:142 `- [ ] Ship R+ 8.4.2 {#release-842}` (git log shows 8.6.2 published); PLAN.md:95 `sync-offline-pending-label` still `[~]` while code has the «Pendiente · sin conexión» path at `public/js/features/cloud-sync/cloud-sync-status-snapshot.mjs:37`
- user sees: Nothing. The owner reads a plan that is wrong.
- fix: Flip finished rows to `[x]` with `by:`, and drop release rows that are past.
- effort: S
- confidence: high
- status: STILL OPEN (doc only)

## doc-nota

### 13.1 Sample values replaced globally, so other occurrences are overwritten too — FIXED (checked 2026-12-28)
- sev: P0
- kind: doc-output
- where: packages/core/lib/doc-generators/shared.js:37 — `let out = xml.split(\`<w:t>${eOld}</w:t>\`).join(\`<w:t>${eNew}</w:t>\`);`
- user sees: any text run that equals a sample value (e.g. "19", "77", "440", "08/04/2026") is overwritten in every place in the note, not only the vitals or header.
- fix: scope each replacement to its own anchor (unique surrounding text) or fail when count > 1.
- effort: M
- confidence: high

### 13.2 Missing anchor is a silent no-op
- sev: P0
- kind: reliability
- where: packages/core/lib/doc-generators/shared.js:34-41 (`replaceT`); used at note-xml-fill.js:89 `out = replaceTBound(out, '77', edad);`
- user sees: if the template text differs (split run, edited template), the sample value stays in the printed note with no error. Example: old age "77" or old room "440" stays for a different patient.
- fix: have `replaceT` return a match count; throw (or log) when a field with a value finds zero matches. Check all anchors after fill.
- effort: S
- confidence: high

### 13.3 Missing patient or note object becomes blank silently
- sev: P0
- kind: reliability
- where: packages/core/lib/doc-generators/note.js:46-47 — `patient = patient || {};` and `note = note || {};`
- user sees: a note with no patient name, registro, or room prints with blanks and no warning.
- fix: validate required fields (nombre, registro, fecha) before generating; return a clear Spanish error.
- effort: S
- confidence: high

### 13.4 Patient header fields fall back to '' with no check
- sev: P0
- kind: reliability
- where: packages/core/lib/doc-generators/note-xml-fill.js:69-76 — `const nombre = upper(patient.nombre || '');` (and registro, edad, sexo, area, servicio, cuarto, cama)
- user sees: any missing header field prints as an empty gap on a clinical document.
- fix: same validation as above; list which fields are empty so the doctor can fix them in R+.
- effort: S
- confidence: high

### 13.5 Interrogatorio newlines are lost
- sev: P0
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:217 — `out = replaceTBound(out, constants.ORIG_INTERR, upper(note.interrogatorio || ''));`
- user sees: line breaks typed in the interrogatorio do not show in Word. Multi-line history runs together as one paragraph.
- fix: split on `\n` and emit `<w:br/>` between runs, or one `<w:p>` per line.
- effort: M
- confidence: high

### 13.6 Sample interrogatorio is a real-looking clinical narrative in source
- sev: P1
- kind: debt
- where: packages/core/lib/doc-generators/note.js:7 — `const ORIG_INTERR =` ("PACIENTE FEMENINA DE 77 AÑOS CON ANTECEDENTES DE DM2 E HTA...")
- user sees: nothing directly. But this text is a patient narrative (age, dates, hospital) stored in source. It is used only as a search key.
- fix: confirm the text is synthetic. If not, replace it with a neutral placeholder and remove from source. Do not ingest it.
- effort: S
- confidence: medium (I did not verify whether it is synthetic)

### 13.7 Long evolution and studies lines are folded into the last slot with ' | '
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:19-22 — `return lines.length <= n ? lines : [...lines.slice(0, n - 1), lines.slice(n - 1).join(' | ')];`
- user sees: extra lines become one long run-on line with " | " separators. It may overflow the box or wrap badly.
- fix: allow more slots in the template, or insert a paragraph per extra line with the same formatting.
- effort: M
- confidence: high

### 13.8 Fixed font size and spacing only on one paragraph
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:5-7 — `'<w:sz w:val="23"/>'` and `'<w:spacing w:val="6"/>'`; applied only to p68 at line 171-175
- user sees: text in other filled slots keeps template size. New long text can overflow or look different from the rest of the note.
- fix: have the fill step keep the original run properties of each slot (copy `<w:rPr>` from the anchor run) and set text size only where needed.
- effort: M
- confidence: medium

### 13.9 Treatment line 1 padded with spaces to reach right column
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:173 — `` `<w:r>${RPR_NORMAL}<w:t xml:space="preserve">${esc(left1)}${'  '.repeat(10)}</w:t></w:r>` ``
- user sees: when the left treatment is long, it pushes the right column off line or wraps it. Layout depends on the font.
- fix: use a two-column table or a tab stop instead of spaces.
- effort: M
- confidence: medium

### 13.10 Empty treatment slots print underscores
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:168-169 — `const left1 = tx0 ? ... : '1. ___________________________________';`, and line 181 `const newTx = tx ? ... : orig;`
- user sees: unused treatment slots print "___" lines. The doctor must delete them by hand in Word.
- fix: when a slot is empty, remove the paragraph (or the number and line), not print underscores.
- effort: S
- confidence: high

### 13.11 Empty note sections still print their headings
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:107-115 (`fillLineReplacements`) — `const newVal = i < lines.length ? lines[i] : '';`; line 217 for interrogatorio
- user sees: when evolution, studies, or interrogatorio is empty, the template labels stay and the slot lines are blank. The section looks empty in print.
- fix: drop the whole section (label and lines) when the input is empty.
- effort: M
- confidence: medium

### 13.12 Diagnosis line empty when first diagnosis is missing
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:128-135 (`buildDiagnosticos`) and line 233 `out = replaceTBound(out, 'CONTROL METABÓLICO', dx1);`
- user sees: if diagnoses are empty, the sample text is replaced with nothing and the label line stays blank. The template's sample diagnosis label is not removed.
- fix: remove the diagnosis line when dx1 is empty; otherwise keep the label.
- effort: S
- confidence: medium

### 13.13 Second diagnosis joins extra items with ' | '
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:132-134 — `dx2 += \` | ${diagnosticos.slice(2)...join(' | ')}\`;`
- user sees: third and later diagnoses appear as one run-on line after the second.
- fix: one line per diagnosis, same as the other list fields.
- effort: S
- confidence: high

### 13.14 Vitals and weight keep the raw text the doctor typed
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:146-153 — `\`<w:t xml:space="preserve"> ${esc(note.peso || '')}</w:t>\``, and line 140 `replaceTBound(out, '130/70', note.ta || '')`
- user sees: peso, FC and temp are printed exactly as typed (e.g. "55,5", "36.5C"). No unit or decimal format is applied. The "°C" unit is added in code (line 148) even if the doctor already typed it.
- fix: normalize decimal separator and units in one place, or stop adding the unit when it is already there.
- effort: S
- confidence: medium

### 13.15 Dates and times printed raw
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:99-104 — `const fecha = note.fecha || '';` and `replaceTBound(xml, '08/04/2026', fecha)`
- user sees: the date and time appear in whatever format was typed. No check of date format or missing time.
- fix: validate or normalize fecha (dd/mm/aaaa) and hora (HH:mm) before writing.
- effort: S
- confidence: medium

### 13.16 Medication names uppercased, including units
- sev: P1
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:25 — `return i < tratamiento.length ? upper(tratamiento[i]) : '';` and line 34 `.map((l) => upper(l));`
- user sees: dose units and drug names become capitals ("1 G", "MG/KG", "U"). Some units change meaning in caps (e.g. "ml" to "ML"). The µ sign is protected (shared.js:27-31), so this is a clear-cut case and only a style issue.
- fix: keep the units as typed, or uppercase only the drug name.
- effort: S
- confidence: medium

### 13.17 Template anchor for the 10th treatment may not match
- sev: P2
- kind: bug
- where: packages/core/lib/doc-generators/note-xml-fill.js:194-196 — `const para = findParagraphs(out).find((p) => p.includes(\`>${num}.  </w:t>\`));` and `if (!para) continue;`
- user sees: if the template run differs from the expected text, a treatment is dropped with no error.
- fix: fail loudly (or log) when a non-empty treatment has no matching slot.
- effort: S
- confidence: low (I did not check the template XML itself)

### 13.18 Fixed paragraph index for treatment block
- sev: P2
- kind: reliability
- where: packages/core/lib/doc-generators/note-xml-fill.js:159-162 — `if (paragraphs.length <= 68) {...}` and `const p68 = paragraphs[68];`
- user sees: if the template gains or loses a paragraph before this one, the treatment block is written into the wrong paragraph, with no error.
- fix: find the paragraph by a text anchor, not by index.
- effort: S
- confidence: medium

### 13.19 Fragile tag matches for sex, room, bed and vitals
- sev: P2
- kind: reliability
- where: packages/core/lib/doc-generators/note-xml-fill.js:90 — `out = out.replace('<w:t>F</w:t>', ...)`; line 93-95 `'<w:t xml:space="preserve"> 05</w:t>'`; line 143 `'<w:t xml:space="preserve">72  </w:t>'`
- user sees: if the template run changes, the value is not written and the sample stays, with no error. A bare `<w:t>F</w:t>` may also match another "F" in the note.
- fix: same as the anchor check above; use a unique anchor per field.
- effort: S
- confidence: medium

### 13.20 Remaining template underscores after fill
- sev: P2
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:195-199 — `.replace(/>_{39}<\/w:t>/, '></w:t>')` and line 246-249 `'<w:t xml:space="preserve"> _____</w:t>'`
- user sees: some blank underscore lines remain in the print. Each one is a hard-coded special case.
- fix: remove all lines of template underscores when the slot is empty, in one pass.
- effort: S
- confidence: low

### 13.21 Doctor and resident names are hard-coded in the template match
- sev: P1
- kind: debt
- where: packages/core/lib/doc-generators/note.js:29 — `const ORIG_MEDICO_SUFFIX = 'MI KARLA PAOLA MONCADA, R3MI ALEXANDRA MAGAÑA, R2MI PAULINA GARCIA, R1MI MAURICIO SALAS,';`; note-xml-fill.js:245 `replaceTBound(out, 'DRA. MÓNICA SANCHEZ', note.profesor || '')`
- user sees: the template carries a named team. If the template text changes, the team names stay in the printed note.
- fix: store the sample names as a single anchor and remove them when the input is empty; do not depend on a fixed name list.
- effort: S
- confidence: medium

### 13.22 Resident line regex can match across paragraphs
- sev: P2
- kind: reliability
- where: packages/core/lib/doc-generators/note-xml-fill.js:204-210 — `new RegExp(\`<w:t>R3</w:t>(\\s*</w:r>\\s*<w:r>.*?)<w:t>...\`, 's')`
- user sees: the regex uses `.*?` with the `s` flag, so it can span several runs. If the suffix is not found, nothing changes and the old text stays.
- fix: match within one paragraph only, and check the match count.
- effort: S
- confidence: low

### 13.23 Lab prefixes removed by a fixed list
- sev: P2
- kind: doc-output
- where: packages/core/lib/doc-generators/note-xml-fill.js:117-126 — `for (const prefix of ['QS', 'ESC', 'BH', 'PFHs'])`
- user sees: lab labels not on this list keep their template prefix in print.
- fix: drive the list from the template, or strip labels only when the matching lab line is filled.
- effort: S
- confidence: low

### 13.24 Word text escaping is correct, accents are preserved
- sev: P2
- kind: copy
- where: packages/core/lib/doc-generators/shared.js:14-24 — `esc()` escapes `&`, `<`, `>`, `"` and `$`, and maps invalid XML control chars to a space.
- user sees: accents and special characters print correctly. I checked this and found no loss. Control characters are replaced with a space silently.
- fix: none needed for escaping. Consider logging when a control character is replaced.
- effort: S
- confidence: high

### 13.25 Idea: validate and preview before export
- sev: IDEA
- kind: idea
- where: packages/core/lib/doc-generators/note.js:45-66 — `generateNoteBuffer({ patient, note })`
- user sees: the doctor finds blanks and sample text only after opening Word.
- fix: run a pre-export check that lists empty fields, unfilled template anchors and extra lines folded into one slot. Show it in R+ before saving the .docx.
- effort: M
- confidence: high

## doc-indicaciones-listado

### 14.1 Template anchor misses are silent; placeholder patient name can print
- sev: P0
- kind: doc-output
- where: lib/doc-generators/indicaciones.js:14 `const ORIG_NOMBRE = ' SINTETICO DE PRUEBA UNO';` and indicaciones-table-fill.js:86-87 `slots.forEach(([orig], i) => { out = replaceT(out, orig, ...` 
- user sees: If Word splits the template text into another run, the anchor is not found, nothing throws, and the sheet can keep the synthetic name or old area/service text.
- fix: After fill, assert each ORIG_* anchor count is 0 and each value appears; throw if not. Fail loud, not print wrong patient.
- effort: S
- confidence: medium (replaceT behaviour in shared.js not read)

### 14.2 Listado sentinels (~~NOMBRE~~ etc.) can survive as literal text
- sev: P0
- kind: doc-output
- where: lib/doc-generators/listado-table-body.js:93-94 `return replaceSentinels(xml, [` / `['~~NOMBRE~~', upper(patient.nombre || '')],`
- user sees: If a template tag is split across Word runs, split/join finds nothing; the literal "~~NOMBRE~~" or empty patient field is printed with no error.
- fix: Check that no "~~" remains in document XML after fill; throw if any. Also make the template tags single-run (editing rule for the template).
- effort: S
- confidence: medium (depends on template XML, not read)

### 14.3 Patient values written into XML without escaping (indicaciones)
- sev: P0
- kind: doc-output
- where: lib/doc-generators/indicaciones-table-fill.js:74 `[constants.ORIG_NOMBRE, \` ${nombre}\`],` (also :75-81)
- user sees: A name or area with "&" or "<" breaks the XML or shows wrong text. Listado escapes these (listado-table-body.js:11 `out.split(sentinel).join(esc(value));`), indicaciones does not in this file.
- fix: Pass each value through esc() before replaceT, as listado does.
- effort: S
- confidence: medium (only if replaceT does not escape; check shared.js)

### 14.4 Replacement string with "$" patterns corrupts orders text
- sev: P1
- kind: bug
- where: lib/doc-generators/indicaciones-table-fill.js:60 `out = out.replace(cellsR1[1], cellR1c1(indicaciones, servicio, otros));`
- user sees: A medication or indication containing "$&", "$'" or "$`" is rewritten by String.replace, so the printed order text changes.
- fix: Use a function replacement: `out.replace(cell, () => newCell)`, or use split/join like listado. Same for lines 57-59.
- effort: S
- confidence: medium (text must contain "$" followed by a special char)

### 14.5 Empty section headings are printed
- sev: P1
- kind: doc-output
- where: lib/doc-generators/indicaciones-cells.js:33 `let xml = mkP(mkR(title, { bold: true }));` and :86-94 `for (const [title, key] of [ ['DIETA', 'dieta'], ...`
- user sees: Every section (DIETA, CUIDADOS, ESTUDIOS, MEDICAMENTOS, INTERCONSULTAS) prints its bold title even when empty, so the doctor deletes lines in Word.
- fix: In sectionXml, return '' when content is empty for the fixed sections (keep title only when there is content).
- effort: S
- confidence: high

### 14.6 One numbering id for all sections in indicaciones
- sev: P1
- kind: doc-output
- where: lib/doc-generators/indicaciones-cells.js:6 `const LIST_NUMID = '52';` and :25 `<w:numId w:val="${LIST_NUMID}"/>` (used by mkListP at :24-28)
- user sees: All bullets share numId 52, so numbering may continue across DIETA, CUIDADOS, MEDICAMENTOS instead of restarting. Listado uses per-block numIds (listado.js:136-144) and does not have this problem.
- fix: Allocate a numId per section as listado does, or confirm restart in numbering.xml.
- effort: M
- confidence: low (numbering.xml not read)

### 14.7 Indicaciones date: ISO input passes through, wrong separator
- sev: P1
- kind: doc-output
- where: lib/doc-generators/indicaciones-table-fill.js:51 `const fecha = (indicaciones.fecha || '').replace(/\//g, '-');`
- user sees: An ISO date "2026-12-07" is printed as-is. Listado converts ISO to "07/12/2026" (listado.js:30-33). The two sheets use different formats.
- fix: Reuse fmtFecha from listado.js:27 (one shared helper) so both sheets print dd/mm/yyyy.
- effort: S
- confidence: medium (caller format not read)

### 14.8 Hard-coded fallback service text
- sev: P2
- kind: copy
- where: lib/doc-generators/indicaciones.js:28 `const servicio = upper(patient.servicio || 'MEDICINA INTERNA');`
- user sees: A patient with no service prints "MEDICINA INTERNA" on the orders sheet, which may be wrong for other services.
- fix: Leave blank, or throw, when servicio is missing. Also remove the same fallback in cells.js:81 (default descripcion).
- effort: S
- confidence: high

### 14.9 Hard-coded ORIG_* placeholder constants live in production code
- sev: P2
- kind: debt
- where: lib/doc-generators/indicaciones.js:14-21 (`ORIG_NOMBRE` … `ORIG_CAMA`)
- user sees: Nothing directly; any template edit that changes these strings silently breaks the fill (see P0 above).
- fix: Move anchors next to template and test them against template_indicaciones.docx.
- effort: S
- confidence: high

### 14.10 Table cell finder needs exact bare <w:tc>
- sev: P1
- kind: reliability
- where: lib/doc-generators/indicaciones-table-fill.js:26 `const re = /<w:tc>[\s\S]*?<\/w:tc>/g;`
- user sees: If Word writes <w:tc> with attributes, cells are not found; the code throws "celdas incompletas" or replaces the wrong cell.
- fix: Use `/<w:tc[ >][\s\S]*?<\/w:tc>/g`, same as findRows does at :16.
- effort: S
- confidence: low

### 14.11 Empty time prints " HORAS"
- sev: P2
- kind: copy
- where: lib/doc-generators/indicaciones-cells.js:49 `` `${mkP(mkR(`${hora} HORAS`))}` ``
- user sees: With no hour, the cell reads " HORAS".
- fix: Print the hour cell only when hora is set.
- effort: S
- confidence: high

### 14.12 Missing medicos leave blank signature lines
- sev: P2
- kind: doc-output
- where: lib/doc-generators/listado-table-body.js:107-111 `['~~MEDICO_R4~~', medicos.r4 || ''],`
- user sees: Empty role names leave blank lines in the signature block; the doctor fills them by hand.
- fix: Remove the empty signature line, or show a clear placeholder, when the name is missing.
- effort: S
- confidence: medium

### 14.13 Other-section items with content but no title are dropped silently
- sev: P2
- kind: reliability
- where: lib/doc-generators/indicaciones-cells.js:99 `if (titulo) {`
- user sees: An "otros" item that has text but no title does not print at all.
- fix: Use a fallback title, or log a warning.
- effort: S
- confidence: medium

### 14.14 Problem rows printed even when empty
- sev: P1
- kind: doc-output
- where: lib/doc-generators/listado-table-body.js:54-57 `const total = Math.max(activos.length, inactivos.length);` and listado.js:209 `<w:trHeight w:val="448" w:hRule="atLeast"/>`
- user sees: If there are more active than inactive problems, blank rows still print with a number and a fixed min height. Each row also takes a full 448-twip block.
- fix: Keep rows only where at least one side has text; or let the number follow the active list.
- effort: S
- confidence: high

### 14.15 Inactive problem date silently dropped
- sev: P1
- kind: bug
- where: lib/doc-generators/listado-table-body.js:58 `const fecha = a.fecha || ina.fecha || '';`
- user sees: The row date comes from the active item only. An inactive problem with a different date shows the active date, or none.
- fix: Use separate date fields, or show the inactive date in the inactive column.
- effort: M
- confidence: high

### 14.16 Problem table header not repeated; one table per row
- sev: P1
- kind: doc-output
- where: lib/doc-generators/listado-table-body.js:66 `problemTables.push(\`<w:tbl>${stub}${row}</w:tbl>\`);` and :127 `const tail = problemTables.join('') + ...`
- user sees: Each problem is its own table. On page 2+ the column headers are not repeated, and tables may not align widths.
- fix: Build one table with one header row marked as repeating (`w:tblHeader`), and add rows to it.
- effort: M
- confidence: high

### 14.17 Mid-word cut when a long item has no space
- sev: P1
- kind: doc-output
- where: lib/doc-generators/listado.js:77-79 `if (cut <= 0 || cut >= window.length) {` / `cut = maxChars;`
- user sees: A long word (drug name, lab name) with no break within 24 chars is cut mid-word across two lines.
- fix: Fall back to the last space before maxChars; cut mid-word only if no space exists at all. Or do not split at all and let Word wrap.
- effort: S
- confidence: medium

### 14.18 Wrapped lines inside an item become bold headings
- sev: P1
- kind: doc-output
- where: lib/doc-generators/listado.js:161-166 `} else {` / `for (const part of splitLongCellText(line)) {` / `paragraphs.push(mkPara(mkRun(part, { bold: true })));`
- user sees: A line without a "x)" label (a wrapped continuation) is printed bold, like a heading, and ends the numbered list (listado.js:165 `currentNumId = null;`).
- fix: Treat a non-label line after a list item as a continuation of that item (mkListContinuationPara, listado.js:91), not as a bold line.
- effort: S
- confidence: high

### 14.19 Letter labels lost; numbering restarts after blank line
- sev: P1
- kind: doc-output
- where: lib/doc-generators/listado.js:150-151 `paragraphs.push('<w:p/>');` / `currentNumId = null;` and :156 `const content = m[2];`
- user sees: The "a) b) c)" labels from the text are dropped and replaced by Word auto numbering. A blank line in the text restarts the count at 1, so the order and numbers may not match the typed list.
- fix: Keep the typed label as text, or keep one numId for the whole cell and do not reset on blank lines.
- effort: M
- confidence: medium (abstractNum 57 format not read)

### 14.20 Numbering injection skipped silently
- sev: P1
- kind: reliability
- where: lib/doc-generators/listado-table-body.js:76 `if (!numXml || !synthIds.length) return;` and :86 `if (numXml.includes('</w:numbering>')) {`
- user sees: If numbering.xml is missing or has an unexpected closing tag, the new numIds are never added. The list items print with no numbering and no error.
- fix: Throw when numbering.xml is missing or the closing tag is not found, the same way the table locator throws (listado-table-body.js:20).
- effort: S
- confidence: medium

### 14.21 Fixed 8 pt text size on both sheets
- sev: P2
- kind: ux
- where: lib/doc-generators/indicaciones-cells.js:5 `const SZ = '<w:sz w:val="16"/><w:szCs w:val="16"/>';` and listado.js:13 `'<w:sz w:val="16"/><w:szCs w:val="16"/></w:rPr>';`
- user sees: Small 8 pt text on printed orders and problem list. Doctors may enlarge it in Word before print.
- fix: Make the size a single constant and test a larger value on one real print.
- effort: S
- confidence: medium

### 14.22 Long lines split at fixed 110 characters; continuation indent not aligned
- sev: P2
- kind: doc-output
- where: lib/doc-generators/listado.js:23 `const LIST_BODY_CHUNK_MAX = 110;` and :92 `const ind = \`<w:ind w:left="${LIST_LVL0_LEFT_DXA}" w:hanging="0"/>\`;`
- user sees: The split is by characters, not by cell width. Continuation lines may not line up under the list text.
- fix: Remove the manual split and let Word wrap in the cell, since cell width is fixed.
- effort: S
- confidence: low

### 14.23 Label regex rejects accented or multi-letter labels
- sev: P2
- kind: bug
- where: lib/doc-generators/listado.js:25 `const LIST_LINE_RE = /^\s*([A-Za-zÑñ])\)\s*(.*)$/;`
- user sees: Items labelled "Á)", "aa)" or "1)" are not treated as list items; they become bold lines.
- fix: Widen the class to `\p{L}` with the u flag, or accept digits too, and check against real pasted text.
- effort: S
- confidence: medium

### 14.24 Fixed cell widths ignore template grid
- sev: P2
- kind: doc-output
- where: lib/doc-generators/indicaciones-cells.js:47 `'<w:tc><w:tcPr><w:tcW w:w="1980" w:type="dxa"/></w:tcPr>' +`
- user sees: Column widths are written per cell in code, not taken from the template. A template edit in Word may not match the output widths.
- fix: Read widths from the template grid, or keep the template as the only source.
- effort: M
- confidence: low

### 14.25 Only first two indicaciones rows are filled
- sev: P2
- kind: debt
- where: lib/doc-generators/indicaciones-table-fill.js:40-46 `const rows = findRows(tbl.tblXml);` / `const cellsR1 = findCells(rows[1]);`
- user sees: If the template has more rows, they stay empty or with template text.
- fix: Document the two-row contract, or assert the row count equals 2.
- effort: S
- confidence: medium

## doc-censo

### 15.1 Single row taller than page: lines silently dropped below bottom
- sev: P0
- kind: doc-output
- where: generate-censo.js:1053 `if (!current) {` and generate-censo.js:839 `if (y < minY) return;`
- user sees: A very long row (many labs, long dx) runs off the page. Lines at the bottom are missing from the printed PDF with no warning.
- fix: In layoutRows, when a row alone exceeds availH, split it into continuation rows or print a visible "…más" marker. At minimum count dropped lines and warn.
- effort: M
- confidence: high

### 15.2 Labs and meds cut silently by line cap
- sev: P0
- kind: doc-output
- where: generate-censo.js:332 `return lines.slice(0, max);` and generate-censo.js:407 `return lines.slice(0, maxLines);`
- user sees: Extra lab lines or med lines disappear from the PDF. No "…" and no count.
- fix: Remove the cap for labs (row height already grows from unbounded measure at :628-648). For other cells, append a visible "+N más" line.
- effort: S
- confidence: high

### 15.3 Ellipsis truncation of text in the PDF
- sev: P1
- kind: doc-output
- where: generate-censo.js:194-198 `cut[maxLines - 1] =` and generate-censo.js:240 `var fitted = fitLineToWidth(font, s, maxWidth, minSize);`
- user sees: Long diagnoses or ATB names end in "…" in the PDF, though the preview shows full text.
- fix: Drop ellipsis fallback for dx/atb/meds; size the row instead (rows already measured unbounded at :625-648).
- effort: M
- confidence: medium

### 15.4 Signos: PDF falls back to sections, preview does not
- sev: P0
- kind: doc-output
- where: generate-censo.js:277-279 `if (!signos && !io) {` / `signos = row.signos || pickSection(row, 'Signos / I-O')`; preview public/js/censo-preview-html-render.mjs:162-165 `var signosIo = [String(row.signosCol || '').trim(), String(row.ioCol || '').trim()]`
- user sees: A row with vitals only in sections shows signos in the PDF but an empty cell on screen. The on-screen check passes and the paper is different.
- fix: Use one shared row-to-cell function for both renderers (generate-censo.js rowCells at :267-295 and preview at :162-165).
- effort: S
- confidence: high

### 15.5 Accesos: PDF uses accCult fallback, preview does not
- sev: P1
- kind: doc-output
- where: generate-censo.js:271-273 `if (!accesos && !cultivos && row.accCult) {`; preview public/js/censo-preview-html-render.mjs:173 `renderCensoSectionCell(row, 'accesos', 'Accesos')`
- user sees: Accesos text appears on paper and not on screen (or the reverse).
- fix: Same as above: one shared cell builder.
- effort: S
- confidence: high

### 15.6 ATB/Meds: PDF splits " · Día N" into lines, preview does not
- sev: P1
- kind: doc-output
- where: generate-censo.js:361-362 `if (colKey === 'atb' || colKey === 'meds') {` / `normalized = normalized.replace(/\s*·\s*(?=Día\s*\d)/gi, '\n');`; preview public/js/censo-preview-html-render.mjs:153-158 has no such replace
- user sees: On screen, two days run together on one line. On paper they are on separate lines. Line layout differs.
- fix: Move the normalization into the shared builder and call it from both.
- effort: S
- confidence: high

### 15.7 Font family differs between preview and PDF
- sev: P1
- kind: doc-output
- where: generate-censo.js:1083 `var font = await pdfDoc.embedFont(StandardFonts.Helvetica);` and public/js/censo-preview-html-render.mjs:217 `body{font-family:"IBM Plex Sans",system-ui,sans-serif;`
- user sees: Text width on screen (Plex) is not the same as on paper (Helvetica). Line breaks and truncation differ.
- fix: Measure on screen with the same metric font used in the PDF, or embed the Plex font in pdf-lib for both.
- effort: M
- confidence: high

### 15.8 Font sizes differ between preview and PDF
- sev: P1
- kind: doc-output
- where: generate-censo.js:28-31 `const FONT = 8.25;` `const FONT_LABS = 7.25;` and public/js/censo-preview-html-render.mjs:242 `td.censo-dx{font-weight:400;font-size:8px;line-height:1.25}`
- user sees: Same row has different line counts on screen and on paper, so the preview cannot be trusted to predict pages.
- fix: One size table shared by both. Labs preview is 7.5px (:238) vs PDF 7.25pt (generate-censo.js:29).
- effort: S
- confidence: high

### 15.9 Page margins and page size differ
- sev: P2
- kind: doc-output
- where: generate-censo.js:21-23 `const PAGE_W = 1008;` `const MARGIN = 24;` and public/js/censo-preview-html-render.mjs:216 `@page{size:legal landscape;margin:10mm}`
- user sees: Table width on paper (24pt margin) differs from the browser print (10mm margin). Column wraps differ.
- fix: Use the same margin constant in both.
- effort: S
- confidence: high

### 15.10 Preview shrinks to fit, PDF never shrinks
- sev: P1
- kind: doc-output
- where: public/js/censo-preview-html-render.mjs:268-269 `// Below this, text stops shrinking and the table spills onto more pages instead.` / `export const CENSO_PRINT_MIN_SCALE = 0.8;`
- user sees: Preview print scales down to 80% to fit one page. PDF uses full size, so the same census spans more pages in the PDF.
- fix: Compute page breaks from the same height model in both (layoutRows at generate-censo.js:1038-1074).
- effort: M
- confidence: medium

### 15.11 Labs with diagrams: PDF shrinks images silently
- sev: P2
- kind: doc-output
- where: generate-censo.js:612-615 `var boxH = top - (yTop - rowH + ROW_PAD);` and `layoutCensoLabDiagrams(d.images, innerW, boxH, DIAGRAM_GAP)`
- user sees: Diagrams become smaller when there are many, with no notice. Preview uses a different scale (public/js/censo-preview-html-render.mjs:115-116).
- fix: Use the same scale formula in both; or warn when scale is under a minimum.
- effort: S
- confidence: medium

### 15.12 Bad lab image: diagrams silently removed
- sev: P1
- kind: reliability
- where: generate-censo.js:1089-1091 `for (var img of row.labsDiagrams.images) img.pdfImage = await pdfDoc.embedPng(img.dataUrl);` / `} catch {` / `delete row.labsDiagrams; // bad image: text labs kept`
- user sees: One bad image turns the whole labs cell to text. No message tells the user.
- fix: Show a small warning in the PDF or in the app before export.
- effort: S
- confidence: high

### 15.13 Labs bold segments are not measured
- sev: P1
- kind: bug
- where: generate-censo.js:386-404 (bold only for lab-date/lab-panel when measuring) and generate-censo.js:843-851 `var f = sg.bold ? fontBold : item.style.font;`
- user sees: Abnormal values drawn in bold run past the cell edge because the wrap was measured in regular weight.
- fix: Measure each emphasis segment with its real font in wrapLabsCellLines.
- effort: M
- confidence: medium

### 15.14 Signos wrap measured in regular, drawn partly bold
- sev: P2
- kind: bug
- where: generate-censo.js:538-541 `return wrapPlainCellLines(font, text, innerW, maxLines, colFontSize(colKey));` and generate-censo.js:841 `if (colKey === 'labs' || colKey === 'signos') {`
- user sees: Bold vital values can overflow the cell by a few pixels.
- fix: Same as the labs fix: measure with the bold segment font.
- effort: S
- confidence: medium

### 15.15 Paciente name/meta lines cut silently
- sev: P1
- kind: doc-output
- where: generate-censo.js:519-521 `if (maxLines > 0 && lines.length > maxLines) {` / `return lines.slice(0, maxLines);`
- user sees: Long patient meta (bed, date, service) can be cut from the PDF cell. Preview shows all lines.
- fix: Let the row grow (use unbounded measure), as done for labs.
- effort: S
- confidence: medium

### 15.16 Oversized single row placed on page anyway
- sev: P1
- kind: bug
- where: generate-censo.js:1053-1054 `if (!current) {` / `current = { rows: [], heights: [], metrics: metrics };` (no check of rowH against availH)
- user sees: Row is drawn past the footer and past the page edge if taller than the usable height.
- fix: Same as P0 finding above.
- effort: M
- confidence: high

### 15.17 Header cell wrap overflows fixed height
- sev: P2
- kind: doc-output
- where: generate-censo.js:739-743 `var blockH = lines.length * (headSize + 1);` with `TABLE_HEAD_H = 22` at line 27
- user sees: Column title that wraps to 3 lines can spill outside the header box.
- fix: Compute TABLE_HEAD_H from the max title line count, or shorten titles in censo-table-columns.mjs:2-14.
- effort: S
- confidence: medium

### 15.18 Hard-coded title text "Torre HU"
- sev: P1
- kind: copy
- where: generate-censo.js:1003 `if (/^torre/i.test(ubic)) titleLine = 'Censo de Torre HU';`
- user sees: Title says "Torre HU" for any ward whose location starts with "torre". Hospital-specific text in code.
- fix: Use the header.titleLine from the app; drop the regex default.
- effort: S
- confidence: high

### 15.19 Preview title default differs from PDF
- sev: P1
- kind: doc-output
- where: public/js/censo-preview-html-render.mjs:289 `var titleLine = header.titleLine || 'Censo de Sala';` vs generate-censo.js:1005 `titleLine = 'Censo de Sala';` then `if (ubic) titleLine += ' ' + ubic;`
- user sees: Screen says "Censo de Sala" while PDF adds the ward name (or "Torre HU").
- fix: Use one title function in both.
- effort: S
- confidence: high

### 15.20 Service name in payload is never printed
- sev: P1
- kind: doc-output
- where: generate-censo.js:1010 `servicio: String(raw.servicio || header.servicio || '').trim(),` and generate-censo.js:929 `function drawPageHeader(page, data, font, fontBold) {` (no use of data.servicio in lines 929-974)
- user sees: The service (e.g. Medicina Interna) is missing from the printed header. Doctors add it by hand in Word.
- fix: Draw data.servicio in drawPageHeader next to equipoLine.
- effort: S
- confidence: high

### 15.21 Labs 3-column layout differs from preview
- sev: P2
- kind: doc-output
- where: generate-censo.js:432 `var n = Math.max(1, Math.min(LABS3D_MAX_COLS, ...` and public/js/censo-preview-html-render.mjs:236 `.censo-labs-2col{column-width:150px;column-gap:16px}`
- user sees: Labs split into different column counts on paper and on screen.
- fix: Compute column count once and share it.
- effort: M
- confidence: medium

### 15.22 Column widths: rounding and drift done in two places
- sev: P2
- kind: debt
- where: generate-censo.js:110 `w: Math.round((col.weight / weightSum) * contentW),` and public/js/censo-table-columns.mjs:184-202 (censoColumnPercents)
- user sees: Small width differences between paper and screen. Low visible impact.
- fix: Let PDF use the percent array from censoColumnPercents.
- effort: S
- confidence: medium

### 15.23 Stale JSDoc names an undefined constant
- sev: P2
- kind: debt
- where: generate-censo.js:98 `@returns {{ cols: ..., weights: typeof CENSO_COL_WEIGHTS }}` (CENSO_COL_WEIGHTS is not imported at :11-14)
- user sees: Nothing. Confuses maintainers.
- fix: Fix the type comment.
- effort: S
- confidence: high

### 15.24 Accents and XML characters: not verified
- sev: P2
- kind: copy
- where: generate-censo.js:998 `raw = winAnsiSafeDeep(raw || {});` and generate-censo.js:15 `import { pdfSafeLine, winAnsiSafeDeep } from './lib/pdf-safe-line.js';`
- user sees: Unknown. Characters outside WinAnsi are probably dropped silently. Preview escapes HTML (public/js/censo-preview-html-render.mjs:68, :38) so XML risk is low in preview. Not confirmed: lib/pdf-safe-line.js was not read.
- fix: Read lib/pdf-safe-line.js and test with "ñ ¿ ¡ ü" and an emoji.
- effort: S
- confidence: low

## labs-parser

### 16.1 Decimal comma truncated in free-text value extractor
- sev: P0
- kind: bug
- where: `public/js/labs-extract.mjs:12` `var m = s.match(/-?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\d,])|-?\d+[.,]?\d*/);` and `public/js/labs-extract.mjs:34` `regex = new RegExp(nombres[i] + '[^0-9-]{0,60}(-?\\d+\\.?\\d*)', 'i');`
- user sees: A result written "1,5" can be stored as "1" or "1.234" from "1.234,5". The number is wrong and nothing warns.
- fix: Normalize the matched number as a whole (strip thousands dots, then turn the decimal comma into a dot) before returning. Use one shared helper for line 12, 34 and `fmt`.
- effort: S
- confidence: high. Line 12 keeps "1.234" from "1.234,5" because the thousands branch needs `,ddd`. Line 34 has no comma in its capture group at all.

### 16.2 Thousands and decimal comma read wrong in fmt and toNum
- sev: P0
- kind: bug
- where: `public/js/labs-extract.mjs:23` `var n = parseFloat(String(v).replace(/\*/g, '').replace(/^[<>]\s*/, '').replace(',', '.'));`; `public/js/labs-extract.mjs:472` `var n = parseFloat(body.slice(sign.length).replace(',', '.'));`; `public/js/labs-extract.mjs:494` `var n = parseFloat(String(v).replace(',', '.'));`; `public/js/tend-core.mjs:126` `var n = parseFloat(s.replace(',', '.'));`
- user sees: "1.234,5" becomes 1.234 in charts, derived values and the displayed result (fmt rewrites the stored text). Only the first comma is replaced.
- fix: One shared `parseLabNumber(s)` that removes dots used as thousands when a comma follows, then replaces the comma. Use it in all four places.
- effort: S
- confidence: high. `.replace(',', '.')` changes only the first comma, and `fmt` at line 472 writes the wrong number back into the display string.

### 16.3 Paste time written into undated labs
- sev: P0
- kind: doc-output
- where: `public/js/lab-bulk-paste.mjs:655-660` `var pasteStamp = new Date();` … `if (!normalizeFechaLabHistory(pat.fecha)) pat.fecha = pasteFecha;` / `if (!normalizeHoraLabHistory(pat.hora)) pat.hora = pasteHora;`
- user sees: A lab with no date in the paste is saved as today, at the current minute. It is charted and printed as if drawn now.
- fix: Keep the field empty and show a visible "fecha no leída" flag that the doctor must fill, instead of inventing a date and hour.
- effort: M
- confidence: high. The code fills both fields with the paste time for every undated cluster.

### 16.4 Hour taken from another report of the same paste
- sev: P0
- kind: doc-output
- where: `public/js/lab-bulk-paste.mjs:563` `hora: horaSome || newestHora,` and `public/js/lab-bulk-paste.mjs:542` `if (item.reportText && looksLikeSomeLabReport(item.reportText) && h) horaSome = h;`
- user sees: A merged set can take the hour of the newest report in the group, not the hour of the sample it contains.
- fix: Store the hour per source report and never merge hours across reports. If two hours exist, show both.
- effort: M
- confidence: medium. The merge rule is intentional, but its effect on sample hour is not tested.

### 16.5 Missing year uses current year — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: `public/js/tend-core.mjs:30` `var y = mNum[3] ? String(mNum[3]) : String(new Date().getFullYear());` and `public/js/tend-core.mjs:71` `var y = mNum[3] ? parseInt(mNum[3], 10) : new Date().getFullYear();`
- user sees: A date pasted as "31/12" is read as this year. Pasted in January it lands in the future, and it can sort wrong in the history.
- fix: Infer the year from the nearest past date in the same paste or patient history, or leave the date unset and flag it.
- effort: M
- confidence: high.

### 16.6 Invalid day rolls over silently
- sev: P0
- kind: bug
- where: `public/js/tend-core.mjs:73` `var ms2 = new Date(y, parseInt(mNum[2], 10) - 1, parseInt(mNum[1], 10)).getTime();` and `public/js/tend-core.mjs:65` `var ms = new Date(parseInt(mEn[3], 10), mo, parseInt(mEn[2], 10)).getTime();`
- user sees: "31/02/2026" becomes 3 March. The sample date moves with no message.
- fix: Check that the day and month round-trip (`getDate() === day`) and return null when they do not.
- effort: S
- confidence: high. `new Date` does not validate day or month.

### 16.7 Hour clamped silently
- sev: P1
- kind: bug
- where: `public/js/tend-core.mjs:50` `var hh = Math.max(0, Math.min(23, parseInt(m[1], 10)));`
- user sees: "25:10" becomes "23:10" with no warning.
- fix: Return '' for hours above 23 or minutes above 59, so the field is flagged as missing.
- effort: S
- confidence: high.

### 16.8 SOME table rows dropped with no message
- sev: P0
- kind: reliability
- where: `public/js/labs-some-table-row-parse.mjs:271-272` `var row = finalizeRow(estudio, flagState.flag, parts);` / `if (!row) return null;` and `public/js/labs-some-table-parse-loop.mjs:216` `return i;`
- user sees: A line that is not read is skipped. The doctor gets no list of ignored lines, so a missing lab is not noticed.
- fix: Collect skipped lines (text plus line number) in `parseSomeReportTables` and show them under the table as "No leídas: N líneas".
- effort: M
- confidence: high. The loop falls through to `return i` with no record.

### 16.9 Silent skip in bacteriology culture block
- sev: P1
- kind: reliability
- where: `public/js/labs-some-table-row.mjs:49-52` `if (!parsed) { i++; continue; }`
- user sees: Culture lines that do not match are skipped without a trace.
- fix: Record the skipped line the same way as the item above.
- effort: S
- confidence: high.

### 16.10 Numeric results are never checked in SOME rows
- sev: P1
- kind: doc-output
- where: `public/js/labs-some-table-row-parse.mjs:43` `var p = cleanValue(stripSomeInlineMetadata(valueParts[i]));` and `public/js/labs-some-table-row-parse.mjs:58` `resultado: value,`
- user sees: The value is stored as the raw text pasted. "<0.01", "1,5", "1.234,5" and "12 mg/dL" are not separated into number, sign and unit.
- fix: Split the value into `{sign, number, text}` once in `finalizeRow`. Keep the raw text for display.
- effort: M
- confidence: high. No numeric parse appears in the SOME path. Sign and unit stay in the value string.

### 16.11 Duplicate analyte name silently dropped
- sev: P1
- kind: reliability
- where: `public/js/labs-some-table-helpers.mjs:166-176` `if (out[k].estudio.toUpperCase() === key) {` … `if (!prevRes || prevRes === '—') out[idx] = r;` / `return;`
- user sees: The second row with the same name is dropped, even if it holds a different sample or a different unit.
- fix: Keep both rows and mark the second one, or key by name plus unit.
- effort: S
- confidence: medium. The rule is by design for repeated headers, but it also hides a real second value.

### 16.12 Rows with an empty value dropped
- sev: P2
- kind: reliability
- where: `public/js/labs-some-table-helpers.mjs:162` `if (!res || res === ':' || res === '—') return;`
- user sees: A test with no result is not shown at all, so the doctor cannot tell "not done" from "not pasted".
- fix: Show such rows as "sin resultado" in the table.
- effort: S
- confidence: medium.

### 16.13 Footer and metadata lines dropped silently
- sev: P2
- kind: reliability
- where: `public/js/labs-some-table-parse.mjs:128` `if (!trimmed || isMetadataLine(trimmed)) continue;` and `public/js/labs-some-table-helpers.mjs:214` `if (/\b[A-Z][a-z]{2}\s+\d{1,2}\s+\d{4}\s+\d{1,2}:\d{2}\s*[AP]M\s*$/.test(t)) return true;`
- user sees: A study line that happens to end with a date and time is dropped.
- fix: Keep the metadata drop, but count it and show it in the same "ignored" list.
- effort: S
- confidence: medium.

### 16.14 Text results with a qualitative word and unit may be misread
- sev: P1
- kind: bug
- where: `public/js/labs-some-table-helpers.mjs:327` `if (/^(NEGATIVO|POSITIVO|AUSENTE|AUSENTES|N\/A|NA)$/.test(t)) return true;` and `public/js/labs-some-table-helpers.mjs:336` `return /^(negativo|positivo|ausente|ausentes|escasas?|abundantes?|moderadas?|claro|amarillo|turbi[do]a?|presente|no\s+detectado)$/i.test(`
- user sees: A qualitative result is treated as a reference, or as a unit, depending on the line order. "NO DETECTADO" is in the list at line 336 but not at line 327.
- fix: One list of qualitative results used by both functions.
- effort: S
- confidence: medium. Two lists disagree, so a result can be classed as a reference.

### 16.15 Loose name regex in labs-extract
- sev: P1
- kind: bug
- where: `public/js/labs-extract.mjs:34` `regex = new RegExp(nombres[i] + '[^0-9-]{0,60}(-?\\d+\\.?\\d*)', 'i');`
- user sees: A short name such as "HCT" or "PH" can match inside another word and take a value from a different line within 60 characters.
- fix: Escape the name and require a word boundary, as `nombreConBoundary_` does at line 46-48.
- effort: S
- confidence: high. Unlike the helper at line 47, this regex is not escaped.

### 16.16 Two labs merged in one row
- sev: P1
- kind: bug
- where: `public/js/labs-some-table-row-parse.mjs:236` `return parts.length >= 4;` (in `shouldBreakAfterParts_`, lines 232-237)
- user sees: When a row has four or more parts, or the next analyte has no flag, the next name can be taken as a value of the current row.
- fix: Stop the row when the next line matches a known analyte name, not only on a flag or on parts count.
- effort: M
- confidence: low. Tests cover flags, not missing flags before the next analyte.

### 16.17 Shapes with no test
- sev: P2
- kind: debt
- where: `public/js/lab-bulk-paste.test.mjs:10-27` (titles only)
- user sees: The following paste shapes have no test title: missing year (`31/12`), invalid day (`31/02`), hour `25:10`, a bulk paste with two `--- PACIENTE ---` blocks, "Sin resultados de laboratorio legibles" (line 149-153 of lab-bulk-paste.mjs), decimal comma with thousands (`1.234,5`) in labs-extract, and a row with `<` in the result and a reference range in the same line.
- fix: Add one fixture per shape before changing the code. Use synthetic values only.
- effort: S
- confidence: medium. Checked test titles and token grep only.

### 16.18 No display of ignored lines in the bulk preview
- sev: P1
- kind: ux
- where: `public/js/lab-bulk-paste.mjs:304-340` (`unknownLabRowNames`, `unknownLabRowsWarning`)
- user sees: Only numeric rows that the probe cannot read are warned about. Text rows, footers and dropped lines are not shown.
- fix: Show one count per paste: "N líneas no leídas" with a list that opens on click.
- effort: M
- confidence: medium.

### 16.19 Mixed-patient paste blocks are discarded
- sev: P2
- kind: ux
- where: `public/js/lab-bulk-paste.mjs:232-236` (`mixedExpedienteWarning`)
- user sees: A block with two patients is dropped with one warning. The doctor must redo the paste.
- fix: Offer the split by Expediente in the preview instead of dropping the block.
- effort: M
- confidence: low.

### 16.20 Flag shown as bare letter
- sev: P2
- kind: a11y
- where: `public/js/labs-some-table-view.jsx:61` `{r.flag && <span class="lab-some-flag" aria-label="Fuera de rango">{r.flag}</span>}`
- user sees: A flag such as "CB" or "CA" is shown with the same label for all flags, so a screen reader hears "Fuera de rango" for both high and low.
- fix: Use `aria-label` per flag (alto, bajo, críticamente bajo).
- effort: S
- confidence: high.

### 16.21 IDEA: one paste, one review step
- sev: IDEA
- kind: idea
- where: `public/js/lab-bulk-paste.mjs:496` `export function buildBulkLabPreview(text, opts) {`
- user sees: The doctor cannot see every parsed value, the sample date and the ignored lines in one table before saving.
- fix: A single review table with editable date, hour and unit per row, and a "guardar" button that is disabled while a date is missing.
- effort: L
- confidence: low. Product call, not a bug.

## labs-history

### 17.1 Removing one line can delete other sets that have no lines
- sev: P0
- kind: bug
- where: features/lab-panel-history.mjs:771 — `sets = sets.filter(function (s) { return s.resLabs && s.resLabs.length; });`
- user sees: Removing one wrong result line from a day can make a whole saved set disappear, including sets on other days that were never touched.
- fix: Filter only the sets in `daySets` that became empty. Do not filter the whole patient list.
- effort: S
- confidence: high (filter runs on all `sets`, not `daySets`)

### 17.2 Day-level delete removes all sets of the day when the user picked one set
- sev: P0
- kind: ux
- where: features/lab-panel-history.mjs:555-559 — `if (day.rows.length === 1) { ... } await deleteLabHistoryDay_(day);`
- user sees: "Eliminar" on a day with 2+ sets asks "¿Eliminar los N conjuntos de este día?" with no list. The doctor cannot pick the wrong set alone.
- fix: Show the set list (time + tipo) in the confirm message, or add a per-set delete in the day view.
- effort: M
- confidence: high

### 17.3 Single-set delete by index can remove the wrong set
- sev: P1
- kind: bug
- where: features/lab-panel-history.mjs:733-735 — `if (sid.indexOf('__idx_') === 0) { var idx = parseInt(sid.slice(6), 10); ... sets.splice(idx, 1);`
- user sees: If the list order used for the ID differs from the stored order, a different set is deleted. The confirm text does not name the set.
- fix: Use the stable set `id` only. Drop the `__idx_` branch if every set has an id.
- effort: S
- confidence: medium (order equality not proven in this scan)

### 17.4 Removing a line has no confirm and no undo
- sev: P1
- kind: ux
- where: features/lab-panel-history.mjs:751-784 — `function removeLabHistoryLine(text, groupSets) {` (no `openConfirm` call in the body; toast only at 782: `rt.showToast('Línea quitada', 'success');`)
- user sees: A wrong click removes a result line at once. No prompt, no way back except re-pasting.
- fix: Add `openConfirm` like the set delete at 726, or keep a one-step undo snapshot of the touched sets.
- effort: S (confirm) / M (undo)
- confidence: high

### 17.5 No undo for any history delete
- sev: P1
- kind: ux
- where: features/lab-panel-history.mjs:587-598 (delete all), 739-748 (set), 800-810 (day) — each does `persistClinicalState({ immediate: true })` straight after the change.
- user sees: Once confirmed, the delete is saved at once. No "Deshacer" toast.
- fix: Keep the previous `getLabHistory()[pid]` array for ~10 s and offer "Deshacer" in the toast.
- effort: M
- confidence: high

### 17.6 Line delete matches exact rendered text, and can widen to a whole section
- sev: P1
- kind: bug
- where: lab-history-day-view.mjs:376-390 — `var exact = daySets.some(... set.resLabs.indexOf(text) >= 0);` and `var bySection = isMergeAcrossOccurrencesSectionKey(key) || (!exact && isRepeatablePerDaySectionKey_(key));` and `return row !== text && !(bySection && inGroup(set) && labRowSectionKey(row) === key);`
- user sees: Clicking one row can remove every row of the same section (for merged sections or when the exact text is not found). The doctor sees only one row go.
- fix: Remove only `row === text` in the chosen set. Drop the `bySection` branch or show the count before delete.
- effort: S
- confidence: medium (I did not confirm `isMergeAcrossOccurrencesSectionKey` covers real sections)

### 17.7 Line removal deletes the row from every set in the day that has the same text
- sev: P1
- kind: bug
- where: lab-history-day-view.mjs:381-386 — `daySets.forEach(function (set) { var next = set.resLabs.filter(...`
- user sees: The same text in two sets of the day (for example two "Glucosa" rows) is removed from both when only one was clicked.
- fix: Pass one set id from the row click and filter that set only.
- effort: S
- confidence: medium

### 17.8 Duplicate dedupe is not called from any save path found in scope
- sev: P1
- kind: reliability
- where: lab-history-auto-store-core.mjs:203-205 and 307-308 define `stripExactDuplicateLabSets` and `stripDuplicateLabSets`. Their only callers found are in lab-history-auto-store-core.test.mjs:10-12 and 92-113.
- user sees: A second paste of the same report can create a second identical set. Dedupe code exists but does not run in the paste path (as far as this scan found).
- fix: Call `stripExactDuplicateLabSets` in the paste save path, or delete the dead helper.
- effort: S (wire) — confirm first
- confidence: low-medium (grep covered only this folder; the paste save may live outside scope)

### 17.9 Set and day delete use different IDs for the same set
- sev: P2
- kind: debt
- where: features/lab-panel-history.mjs:556 — `deleteLabHistorySet(labSetIdForHistory(day.rows[0].set, day.rows[0].idx));` vs 732 `var sid = String(setId == null ? '' : setId);`
- user sees: Nothing directly. Two ID schemes make the index branch at 733 easy to hit.
- fix: Use only `set.id` after a one-time backfill of missing ids.
- effort: M
- confidence: medium

### 17.10 Empty-state and loading feedback for repair actions
- sev: P2
- kind: ux
- where: features/lab-panel-history.mjs:704 `'Este estudio no tiene resultados para reprocesar'`, 711 `'No se pudieron regenerar resultados desde el bloque guardado'`, 717 `'Error al reprocesar este estudio'`
- user sees: Clear Spanish error toasts for reprocess. No spinner or disabled state while reprocess runs; the action is synchronous so this is low.
- fix: None needed now. Keep the toasts.
- effort: S
- confidence: high

## sync-conflicts

### 18.1 medReceta / medPharmProfile / vpo / listadoProblemas replaced with no clock
- sev: P0
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:514-516`
  `if (entry.medReceta) {` / `if (lanJsonEqual(getMedRecetaByPatient()[existing.id], entry.medReceta)) return false;` / `getMedRecetaByPatient()[existing.id] = entry.medReceta;`
  Same pattern at :525-528 (medPharmProfile), :538-541 (vpo), :502-504 (listadoProblemas).
- user sees: A colleague's med receipt or VPO silently replaces yours, whatever its age.
- fix: Give these fields an `updatedAt` and route them through `incomingDocWinsLww` + `withMergedAnteriores`, as notes already do (see finding 2).
- effort: M
- confidence: high

### 18.2 Remote null or missing note/indicaciones treated as empty and applied — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:309` — `var nextNote = mergeIncomingDoc(getNotes()[existing.id], entry.note || {});`
  and `public/js/patient-merge.mjs:134` — `if (!l || !r) return true;`
- user sees: If either copy lacks `updatedAt`, the incoming note wins. A `note: null` from the room blanks the local note text (old text survives only in `anteriores`).
- fix: When the remote is null/empty, return local. When the local has no clock, keep local text and treat the remote as a candidate only if it has a clock.
- effort: S
- confidence: high. Test at `public/js/features/sync-apply/patient-entries-nube.test.mjs:142-152` asserts that a clockless local note is replaced by the room copy.

### 18.3 Same-timestamp doc: incoming always wins — FIXED (checked 2026-12-28)
- sev: P0
- kind: bug
- where: `public/js/patient-merge.mjs:135` — `return compareIso(r, l) >= 0;`
- user sees: Two devices edit a note in the same second. The one that syncs last overwrites the other's text.
- fix: On a tie, keep local and log or flag the loss. Or compare a device id as a second key.
- effort: S
- confidence: high

### 18.4 Patient clock for estado actual: no notice and capped re-push drops local rows
- sev: P0
- kind: reliability
- where: `public/js/features/sync-apply/patient-entries.mjs:454` — `var MONITOREO_REPUSH_MAX = 3;` and `:470` — `if (tries > MONITOREO_REPUSH_MAX) return false;`
- user sees: After 3 failed re-pushes, your estado actual items (meds, rows) stay only on your device. No message says so. A colleague never sees them.
- fix: Keep the re-push alive (or queue it durably) and show a warning when the room has not absorbed local rows.
- effort: M
- confidence: medium. The cap is explicit; whether the room ever rejects permanently depends on the Worker, which I did not read.

### 18.5 Lab sets held for a missing patient live only in memory
- sev: P0
- kind: reliability
- where: `public/js/features/sync-apply/patient-entries.mjs:339-340` — `/** patientId -> lab sets that arrived before their patient row. In memory: lost on restart. */` / `var orphanLabSets = new Map();`
- user sees: If the app restarts before the patient row arrives, the held labs are gone. The room does not resend them (see :371-372).
- fix: Persist the orphan map (or re-request labs) until its patient row lands.
- effort: M
- confidence: high

### 18.6 Delete reports "ok" before the cloud wipe; failures never show
- sev: P1
- kind: bug
- where: `public/js/features/sync-apply/patient-delete-batch.mjs:52-55` — `deps.removeLocal(pid);` / `deps.enqueueCloudDelete(cloudSnap);` / `return { id: pid, status: 'ok' };`
- user sees: A patient is removed here. If the cloud delete fails, the toast still says it worked. The patient comes back on another device. "fallos al sync" (`:92-94`) never appears from this path.
- fix: Await the enqueue inside a try. Return `failed` on error. Restore local removal only if the wipe is queued.
- effort: S
- confidence: medium. `enqueueCloudPatientDelete` is in `cloud-sync/mutate-bridge.mjs`, not read.

### 18.7 Deleted patient can reappear from a colleague's later entry
- sev: P1
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:642-643` — `if (remoteId && !idTaken) {` / `newId = createNewPatientShell(entry);`
- user sees: Patient deleted here comes back as a new shell when a colleague's note or lab op arrives.
- fix: Check a delete tombstone before creating a shell. None is visible in these files, so confirm where tombstones live.
- effort: M
- confidence: medium

### 18.8 Pendientes cleared with a silent catch
- sev: P1
- kind: reliability
- where: `public/js/features/sync-apply/patient-delete-local.mjs:33-37` — `try {` / `storage.saveTodos(pid, []);` / `} catch { /* ignored */ }`
- user sees: If the write fails, the deleted patient's pendientes stay and nothing is shown.
- fix: Log or surface the error. Do not swallow it.
- effort: S
- confidence: medium

### 18.9 Clock stamped with the device clock on two merge paths
- sev: P1
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:399` — `mergedEv.updatedAt = new Date().toISOString();` and `:413` — `existing.monitoreo.estadoClinicoUpdatedAt = new Date().toISOString();`
  Other paths use `cloudSyncNowIso()` (`:190`, `:273`, `:283`).
- user sees: A device with a wrong clock can win or lose a merge by hours, with no visible cause.
- fix: Use `cloudSyncNowIso()` at :399 and :413.
- effort: S
- confidence: high

### 18.10 Clock comparison is a raw string compare
- sev: P1
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:115` — `return remoteAt.localeCompare(localAt) >= 0;`
- user sees: ISO strings with different formats (no millis, or `+00:00` vs `Z`) sort wrong. Equal stamps let the remote win.
- fix: Parse with `Date.parse` (or reuse the compare helper in patient-merge) before comparing.
- effort: S
- confidence: medium

### 18.11 Cleared bed, room, or sala does not sync
- sev: P1
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:141` — `next = incoming != null && incoming !== '' ? incoming : fallback;`
- user sees: A colleague clears cama or sala. Your old value stays, because an empty remote value is ignored.
- fix: When the remote clock is newer and the value is `''`, accept the clear. Keep the guard only for a missing key.
- effort: S
- confidence: medium

### 18.12 Entries dropped silently when scope is not ready or user is unknown
- sev: P1
- kind: reliability
- where: `public/js/features/sync-apply/patient-entries.mjs:163` — `if (!isClinicalScopeReadyForPatientApply()) return entries || [];`
  and `:165` — `if (!user?.user_id) return [];`
- user sees: Patient updates vanish with no message while the session is not ready. The server does not resend them (see :157-161 comment).
- fix: Queue the entries until scope is ready, or show a "pendiente de aplicar" state.
- effort: M
- confidence: medium

### 18.13 Re-push failure swallowed
- sev: P1
- kind: reliability
- where: `public/js/features/sync-apply/patient-entries.mjs:662-667` — `void import('../cloud-sync/mutate-bridge.mjs')` ... `.catch(function () {});`
- user sees: A local-only change that should be re-pushed never reaches the room. Nothing is logged or shown.
- fix: Log the error and show the sync-error chip.
- effort: S
- confidence: high

### 18.14 No notice to the doctor when their text lost a merge
- sev: P1
- kind: ux
- where: `public/js/features/sync-apply/patient-entries.mjs:298-301` — `function mergeIncomingDoc(local, incoming) {` / `var incomingWins = incomingDocWinsLww(local, incoming);`
- user sees: Your note is replaced by a colleague's and nothing tells you. Your version is only in `anteriores`.
- fix: When `incomingWins` is true and local text was non-empty and different, raise a one-line notice with a link to the losing copy.
- effort: M
- confidence: high

### 18.15 Losing version cannot be seen or restored
- sev: IDEA
- kind: idea
- where: `public/js/features/sync-apply/patient-entries.mjs:297` — `/** LWW picks the doc; \`anteriores\` are unioned ... */`
- user sees: Older copies sit in `anteriores` but there is no screen to view or restore them from a sync conflict.
- fix: Add a "Versiones anteriores" view on the note, fed by `anteriores`. Restore = re-save as newest.
- effort: M
- confidence: medium

### 18.16 Status chip says a live state while the outbox has items
- sev: P1
- kind: ux
- where: `public/js/features/cloud-sync/cloud-sync-status-snapshot.mjs:42-43` — `const raw = String(runtime?.getStatus?.() || 'idle');` / `if (raw !== 'idle') return raw;`
- user sees: If the runtime reports any non-idle status, the chip shows it, even with unsent changes (pending count at :25 is ignored).
- fix: Return `pending` first when `pending > 0` and status is a sync-ok value.
- effort: S
- confidence: medium. I did not read the values `getStatus()` can return.

### 18.17 Offline, poll transport hides pending changes
- sev: P1
- kind: ux
- where: `public/js/features/cloud-sync/cloud-sync-status-snapshot.mjs:44` — `if (runtime && transport === 'poll') return 'reconnecting';`
- user sees: Offline with queued changes, the chip says "reconnecting" and not "pending". The comment at :36-38 says it should show "Pendiente · sin conexión".
- fix: Check `pending > 0` before the poll check at :44.
- effort: S
- confidence: high. The early return runs before the pending check at :45.

### 18.18 Outbox read failure counts as zero pending
- sev: P2
- kind: reliability
- where: `public/js/features/cloud-sync/cloud-sync-status-snapshot.mjs:25` — `const pending = outbox?.list?.().length || 0;`
- user sees: If the outbox is missing or throws, the chip reads zero pending.
- fix: Treat a missing outbox as unknown, not zero.
- effort: S
- confidence: medium

### 18.19 Unconfigured runtime silently no-ops imports
- sev: P2
- kind: debt
- where: `public/js/features/sync-apply/patient-entries.mjs:62-64` — `applyImportEntry: function () {` / `return null;`
- user sees: If the runtime is not configured, entries that need a new import are dropped.
- fix: Throw or log when the default runtime is used.
- effort: S
- confidence: medium

### 18.20 Entries without id or registro may duplicate each pull
- sev: P2
- kind: bug
- where: `public/js/features/sync-apply/patient-entries.mjs:645` — `newId = lanRuntime().applyImportEntry(entry, 'duplicate', null);`
- user sees: A patient entry with no id or registro may be re-imported as a duplicate on every pull.
- fix: Key on a stable id before import.
- effort: M
- confidence: low

### 18.21 UI not refreshed on mirror devices after a pull
- sev: P2
- kind: ux
- where: `public/js/features/sync-apply/patient-entries.mjs:692-694` — `if (!shouldEnforceTeamPatientMirror()) {` / `refreshLanPatientUiAfterApply();`
- user sees: On a mirror device, a pull can change data without a re-render.
- fix: Confirm intent. If unintended, refresh in both cases.
- effort: S
- confidence: low

### 18.22 Prune errors return zero silently
- sev: P2
- kind: reliability
- where: `public/js/features/sync-apply/patient-delete-local.mjs:62-64` — `} catch {` / `return 0;`
- user sees: Orphan pendientes are not pruned and nothing says so.
- fix: Log the error.
- effort: S
- confidence: high

### 18.23 Agenda removal error swallowed
- sev: P2
- kind: reliability
- where: `public/js/features/sync-apply/patient-delete-local.mjs:70-71` — `try {` / `if (storage.removeScheduledProceduresForPatient) storage.removeScheduledProceduresForPatient(pid);` / `} catch { /* ignored */ }`
- user sees: Procedures of a deleted patient can stay in the agenda.
- fix: Log the error.
- effort: S
- confidence: medium

### 18.24 IDEA: show a "Lo que cambió al sincronizar" log
- sev: IDEA
- kind: idea
- where: `public/js/features/sync-apply/patient-entries.mjs:689-696` — `if (added || updated) {` / `persistClinicalState(...)`
- user sees: No record of what a pull overwrote. A doctor cannot audit a lost change.
- fix: Record field-level overwrites (who, what, when) per pull and show the last N on the patient screen.
- effort: L
- confidence: medium

## first-run

### 19.1 Nube password asked on two different screens
- sev: P1
- kind: ux
- where: `public/js/features/clinical-onboarding-forms-view.jsx:42` and `public/js/features/clinical-onboarding-forms-view.jsx:151`
- user sees: "Contraseña Nube *" is typed in the profile step, and again as "Contraseña Nube *" at login. Resident does not know if they are the same password.
- fix: Ask once. Reuse the typed value, or say "misma contraseña que arriba" on the second screen.
- effort: S
- confidence: medium

### 19.2 Rotation has three names
- sev: P1
- kind: copy
- where: `public/js/features/clinical-onboarding-forms-view.jsx:115` ("Rotación *"), `:28` ("¿En qué servicio? *"), and `:19` ("Otra rotación (fuera de MI)")
- user sees: The same field is called Rotación, servicio, and "fuera de MI". "MI" is not explained.
- fix: One name ("Rotación") everywhere. Drop "MI". Explain "fuera de MI" as "otro servicio no listado".
- effort: S
- confidence: high

### 19.3 Jargon with no explanation on first screens
- sev: P1
- kind: copy
- where: `public/js/features/clinical-onboarding-view.jsx:102` ("Elige cómo usarás R+ en este equipo. Con Nube creas cuenta o entras si ya tienes una; en solo equipo trabajas sin sincronizar.")
- user sees: Words "Nube", "sala", "Torre HU", "rango R1–R4", "@usuario" are used before they are explained.
- fix: One line under each term: "Sala = tu sala de guardia en Nube" etc. Put explanations next to the field, not in a hint below.
- effort: S
- confidence: high

### 19.4 Internal error text names the database module
- sev: P2
- kind: copy
- where: `public/js/features/clinical-onboarding-main.mjs:111` ("...no cargó el módulo de base de datos (SQLCipher)...")
- user sees: A new user sees the name of an internal library when the DB fails to load.
- fix: Say "No se pudo abrir la base de datos local. Reinicia R+." Keep the technical name in logs only.
- effort: S
- confidence: high

### 19.5 Team step gives no next action when none is found
- sev: P1
- kind: ux
- where: `public/js/features/clinical-onboarding-view.jsx:131` ("Buscando equipos en tu sala…") and `:131` ("Listo. Abre Mi rotación para unirte o crear equipo.")
- user sees: A status line, then "Abre Mi rotación" with no pointer to where that is.
- fix: Add a button "Ir a Mi rotación" that opens it. Do not leave a text-only pointer.
- effort: S
- confidence: medium

### 19.6 Empty patient list has no "what next" hint
- sev: P1
- kind: ux
- where: `public/js/features/patients-list.mjs:483` (`renderPatientListMessage('Sin pacientes aún', opts);`)
- user sees: "Sin pacientes aún" with nothing else. The new resident does not know what to do.
- fix: Add a lead line and a button: "Prueba con un paciente de ejemplo" (see next finding) or "Abre Mi rotación".
- effort: S
- confidence: high
- contrast: the Guardia empty state already gives a next step. `public/js/features/guardia-census-empty.mjs:25` ("Confirma que estás en Nube con sala y equipo correctos. Si acabas de rotar, abre Mi rotación.")

### 19.7 Sample patient exists only inside the tour, and is purged on reset
- sev: IDEA
- kind: idea
- where: `public/js/features/settings-help/tour-flow-onboarding.mjs:208-217` (`resetAndStartOnboarding` calls `purgeTourDemoPatientsFromState()`)
- user sees: The demo patients are only created during the tour, and are deleted when the tour restarts. No sample patient is offered on an empty census.
- fix: Offer "Cargar paciente de ejemplo" on the empty census (see previous finding). Reuse `tour-demo-seed.mjs`. Do not keep demo data in real records; mark it clearly.
- effort: M
- confidence: medium

### 19.8 Tour does real work (positive, keep)
- sev: IDEA
- kind: idea
- where: `public/js/features/settings-help/tour-flow-onboarding.mjs:202` ("Pacientes demo listos. Pulsa Procesar todo en la vista previa.")
- user sees: The tour makes the resident press Procesar on a pasted lab. This is the real task.
- fix: Keep. Make this the only tour path. Cut feature-only tour steps.
- effort: S
- confidence: high

### 19.9 Shortcut sheet lists one key twice for three actions
- sev: P2
- kind: copy
- where: `public/js/features/settings-help/shortcuts-data.mjs:48-49` (`{ keys: ['⌘', '⇧', 'C'], label: 'Copiar labs del equipo' }` and `{ keys: ['⌘', '⇧', 'C'], label: 'Copiar cultivos del equipo' }`)
- user sees: Two rows with the same keys. Real behavior depends on the open tab (`public/js/app-shell-keyboard.mjs:153-160`). The sheet does not say this.
- fix: Merge into one row: "Copiar del equipo (Labs / Cultivos / Estado actual según pestaña)".
- effort: S
- confidence: high

### 19.10 Shortcuts are never taught during first run
- sev: P1
- kind: ux
- where: `public/js/features/settings-help/help-content.mjs:236` (`'<li><strong>Ctrl/⌘ + ,</strong>: Ajustes</li>'`) and `:242` (`Ctrl/⌘ + /`)
- user sees: Shortcuts are only in the help center. No step in the first-run tour mentions them (no match in `tour-flow-onboarding.mjs`).
- fix: Add one tip line in the tour's last step: "Ctrl/⌘ + / muestra todos los atajos."
- effort: S
- confidence: medium

### 19.11 Help text: sampled labels still exist (no stale found)
- sev: P2
- kind: copy
- where: `public/js/features/settings-help/help-content.mjs:45` ("⇄ Conexión → Opciones → Equipo")
- user sees: Nothing wrong. Grep found the labels "Opciones" (17 hits), "Salida rápida" (9), "iPad / R+ Móvil" (10), "Restaurar versión estable" (6), "Generar Nota" (3), "No fue hoy" (2).
- fix: None now. Re-check after the next UI rename. Not checked: "Receta" button (`help-content.mjs:172`), "PRN" floating button (`:191`).
- effort: S
- confidence: medium

### 19.12 Welcome shows only on first run or after upgrade
- sev: P2
- kind: ux
- where: `public/js/features/settings-help/tour-intro.mjs:33` ("Mostrar bienvenida solo en primera ejecución o tras actualizar a una versión más nueva (semver).")
- user sees: If the resident skips it, there is no visible entry point in the empty state.
- fix: Link "Ver introducción" from the empty patient list (see empty-list finding).
- effort: S
- confidence: medium

## handover

### 20.1 Publish a release needs the `gh` CLI logged in to the personal repo
- sev: P0
- where: `scripts/release.js:47` — `const REPO = 'mausalas99/r-mas';`
- proves: Every `gh release` call (`scripts/release.js:813`, `:836`, `:889`) targets this one personal-account repo. No org owner. Another person cannot publish without this account.
- fix: Move repo to an org, or document the account and who holds access.
- effort: M, confidence: high

### 20.2 Release signing key lives in the developer's home folder
- sev: P0
- where: `scripts/sign-release-bundle.mjs:86` — `const keyPath = process.env.R_PLUS_RELEASE_KEY_PATH || path.join(os.homedir(), '.rplus-release-key.pem');`
- also: `scripts/publish-module.mjs:76` — `const keyPath = process.env.R_PLUS_RELEASE_KEY_PATH || path.join(os.homedir(), '.rplus-release-key.pem');`
- proves: Signing key exists only on the developer's machine. No backup, no escrow, no doc.
- fix: Write a key custody note (owner and offline backup). Document `R_PLUS_RELEASE_KEY_PATH`.
- effort: S, confidence: high

### 20.3 Mac notarization needs an Apple ID in the environment and a keychain cert
- sev: P0
- where: `scripts/release.js:502` — `if (prep.notarize) {`; `scripts/release.js:503` — `progress.emitLog({ stream: 'meta', line: 'Notarización Apple activa (APPLE_ID en entorno).' });`
- also: `README.md:330` — `# Compilar para Mac (arm64 + x64). Con certificado de firma en el llavero, electron-builder firma automáticamente.`
- proves: Signed Mac builds depend on the developer's Apple ID and the Developer ID cert in their keychain.
- fix: Document which Apple account owns the cert, its renewal date, and who can run notarization.
- effort: S, confidence: high

### 20.4 Developer-only steps are described in README, not in a runbook
- sev: P1
- where: `README.md:322` — `# Publicar release: versión en package.json, docs/RELEASE_NOTES_X.Y.Z.txt, README, data/release-notes-highlights.mjs; luego:`
- proves: A release needs 4+ hand-edited files (`package.json`, release notes, README, `data/release-notes-highlights.mjs`) plus the scripts. Nothing says who may run it.
- fix: Write one release runbook with the exact order.
- effort: S, confidence: high

### 20.5 Adding a sala is a code change
- sev: P1
- where: `lib/clinical-salas.mjs:2` — `export const CLINICAL_SALA_VALUES = [`; `lib/clinical-salas.mjs:3` — `'Sala 1',`
- also: `lib/clinical-salas.mjs:26` — `export function clinicalSalaSqlCheck(opts = {}) {` (DB CHECK built from this list)
- proves: A new sala or a renamed sala changes a SQL CHECK. This needs a schema migration, not a setting.
- fix: Move the list to a settings table with a migration path, or document the full steps.
- effort: L, confidence: high

### 20.6 Service/team mapping for salas is hard-coded in the function body
- sev: P1
- where: `lib/clinical-salas.mjs:52` — `if (key === 'sala 1' || key === 'sala 2' || key === 'sala e') return 'Sala';`
- proves: The team name for each sala is chosen in code. A ward change needs a developer.
- effort: M, confidence: high

### 20.7 Admin access and rescue key need the app's keychain plus a file name
- sev: P1
- where: `lib/admin-rescue-key.mjs:16` — `const FILE_NAME = 'admin-rescue-key.json';`
- also: `lib/admin-rescue-key.mjs:6` — ` * safeStorage (backed by the OS keychain — Keychain on macOS) and persisted to a`
- proves: Rescue key is wrapped by the OS keychain. If the Mac is replaced without the key, data may be unrecoverable. No doc tells the owner how rotation or recovery works.
- fix: Write a recovery runbook, owned by the program admin (not the developer).
- effort: M, confidence: medium

### 20.8 Admin code reset is in-app only, no recovery path is written
- sev: P1
- where: `lib/admin-access-code.mjs:13` — `const META_KEY = 'admin_access_code_hash';`
- also: `lib/admin-access-code.mjs:16` — `export const ADMIN_CODE_MIN_LENGTH = 6;`
- proves: The code is a hash in the DB. Forgotten code = no documented reset. Only the owner sets it in the app (file header).
- fix: Document reset, or keep a sealed backup code in custody.
- effort: S, confidence: medium

### 20.9 Worker deploy path is not in any manifest
- sev: P0
- where: `README.md:354` — `**Stack:** Electron 41 · electron-builder 26 · electron-updater 6 · Node doc generators (`lib/doc-generators/`) · Cloudflare Workers (Nube)`
- also: `README.md:396` — `Los datos llegan al Worker `rmas-update-feed` (`/telemetry`), que solo guarda esos tres campos, sin IP ni identificadores.`
- proves: Two Workers are named in docs. Neither `package.json` (root) nor `packages/core/package.json` has a `wrangler` or deploy script (grep returned none). Deploy is undocumented and likely a manual Dashboard step tied to a personal Cloudflare account.
- fix: Add a deploy script or runbook with the account, the Worker names, and secrets list.
- effort: M, confidence: medium

### 20.10 Contributor guide assumes the developer
- sev: P2
- where: `CONTRIBUTING.md:20` — `2. \`npm test\` y \`npm run metrics:check\` deben pasar; ...`
- also: `CONTRIBUTING.md:6` — `- **Estándar:** [\`docs/core/17-docs-blueprint.md\`]...`
- proves: Guide points to dev tooling only. No "how to change a template" or "how to add a lab type" section.
- effort: S, confidence: high

### 20.11 Sala list (wards)
- where: `lib/clinical-salas.mjs:3` — `'Sala 1',`
- also: `lib/clinical-salas.mjs:7` — `'Área A/Pensionistas',`
- proves: 11 wards (Sala 1, Sala 2, Sala E, Torre HU, Área A, Interconsultas, UX, Eme, UCI, PostQx, Subespecialidad) hard-coded.
- confidence: high

### 20.12 Non-IM rotation list
- where: `lib/clinical-salas.mjs:16` — `/** Non-IM rotation salas: one Nube room each, all on team service 'Rotación'. */`
- proves: Rotation rooms are fixed in code.
- confidence: medium

### 20.13 Release repo name
- where: `scripts/release.js:47` — `const REPO = 'mausalas99/r-mas';`
- proves: Repo and owner are fixed. A handover needs this in config.
- confidence: high

### 20.14 Release download URL
- where: `scripts/release.js:890` — `curl -sL "https://github.com/${REPO}/releases/download/${tag}/latest-mac.yml" | head -8`
- proves: Tied to the same personal repo.
- confidence: high

### 20.15 Key file path
- where: `scripts/publish-module.mjs:76` — `const keyPath = process.env.R_PLUS_RELEASE_KEY_PATH || path.join(os.homedir(), '.rplus-release-key.pem');`
- proves: Default is a personal home folder path. Has env override, but no doc.
- confidence: high

### 20.16 Worker names in docs
- where: `README.md:396` — `Los datos llegan al Worker \`rmas-update-feed\` (\`/telemetry\`)`
- proves: Worker name appears only in prose, not in config. Changing it needs a code edit.
- confidence: medium

### 20.17 Admin code minimum length
- where: `lib/admin-access-code.mjs:16` — `export const ADMIN_CODE_MIN_LENGTH = 6;`
- proves: Policy value in code. Fine for now, but a clinic may want a different rule.
- confidence: medium

### 20.18 Apple Developer ID certificate in developer's keychain
- where: `README.md:330` — `# Compilar para Mac (arm64 + x64). Con certificado de firma en el llavero, electron-builder firma automáticamente.`
- proves: Cert lives in the developer's keychain. Expires on a fixed date (Apple, typically 5 years). No expiry date written anywhere in repo.
- confidence: high

### 20.19 Apple ID used for notarization
- where: `scripts/release.js:503` — `progress.emitLog({ stream: 'meta', line: 'Notarización Apple activa (APPLE_ID en entorno).' });`
- proves: Apple account and app-specific password are environment-only. Single person.
- confidence: high

### 20.20 Release signing key (PEM)
- where: `scripts/sign-release-bundle.mjs:86` — `const keyPath = process.env.R_PLUS_RELEASE_KEY_PATH || path.join(os.homedir(), '.rplus-release-key.pem');`
- proves: Key is a single file. If lost, module updates cannot be signed and clients cannot verify new builds.
- confidence: high

### 20.21 GitHub account that owns releases
- where: `scripts/release.js:47` — `const REPO = 'mausalas99/r-mas';`
- proves: Releases, tags and assets are on one personal account. Account loss = release loss.
- confidence: high

### 20.22 Cloudflare account that hosts Workers
- where: `README.md:396` — `Los datos llegan al Worker \`rmas-update-feed\``
- proves: Workers are on a Cloudflare account not named in repo. Expiry or billing lapse breaks update feed and telemetry.
- confidence: medium

### 20.23 Admin rescue key (keychain-wrapped)
- where: `lib/admin-rescue-key.mjs:6` — ` * safeStorage (backed by the OS keychain — Keychain on macOS) and persisted to a`
- proves: Tied to the Mac keychain. Replacing the Mac may lose it.
- confidence: medium

### 20.24 Apple Developer ID cert expiry
- where: `README.md:330` — `Con certificado de firma en el llavero, electron-builder firma automáticamente.`
- proves: Cert renews yearly or every few years. Expired cert = unsigned Mac builds, Gatekeeper blocks. No renewal reminder.
- confidence: high

### 20.25 Hard-coded year in release docs
- where: `lib/admin-rescue-key.mjs:3` — ` * docs/superpowers/plans/2026-08-23-nube-e2ee-deploy.md).`
- proves: Doc path embeds a year. Not runtime breakage, but stale reference after move.
- confidence: low

### 20.26 Electron major version pin
- where: `README.md:354` — `**Stack:** Electron 41 · electron-builder 26 · electron-updater 6`
- proves: Electron 41 is pinned in docs. Electron majors go out of support on a schedule; an unpatched Electron is a security risk in a clinical app.
- confidence: medium

### 20.27 Module signature and manifests are generated per release
- where: `packages/core/public/js/module-signature.txt` (git status: modified)
- proves: Signature file changes on every release. If the signing key rotates, all manifests need regeneration. No doc says so.
- confidence: medium

### 20.28 Stable versions file is hand-updated
- where: `stable-versions.json` (git status: modified)
- proves: Version pointer is a committed JSON file. Missing update = users stuck on old version.
- confidence: medium

### 20.29 Release runbook (order, who, which account): missing. `docs/core/09-cicd-release.md:1-19` is a placeholder: `status: "reserved"` and `Este archivo es un **placeholder** para documentación de CI/CD.`
- Release runbook (order, who, which account): missing. `docs/core/09-cicd-release.md:1-19` is a placeholder: `status: "reserved"` and `Este archivo es un **placeholder** para documentación de CI/CD.`

### 20.30 Key custody and rotation (`.rplus-release-key.pem`): missing. See `scripts/sign-release-bundle.mjs:86`.
- Key custody and rotation (`.rplus-release-key.pem`): missing. See `scripts/sign-release-bundle.mjs:86`.

### 20.31 Worker deploy and secrets (`rmas-update-feed`): missing. See `README.md:396`.
- Worker deploy and secrets (`rmas-update-feed`): missing. See `README.md:396`.

### 20.32 Admin code and rescue-key recovery: missing. See `lib/admin-rescue-key.mjs:16` and `lib/admin-access-code.mjs:13`.
- Admin code and rescue-key recovery: missing. See `lib/admin-rescue-key.mjs:16` and `lib/admin-access-code.mjs:13`.

### 20.33 Ward/sala change procedure (code + DB CHECK + Nube rooms): missing. See `lib/clinical-salas.mjs:26`.
- Ward/sala change procedure (code + DB CHECK + Nube rooms): missing. See `lib/clinical-salas.mjs:26`.

### 20.34 Apple cert and notarization renewal: missing. See `scripts/release.js:503`.
- Apple cert and notarization renewal: missing. See `scripts/release.js:503`.

### 20.35 Template and lab-type change: no doc found in `CONTRIBUTING.md` or `README.md` (grep for `template`/`plantilla` in these files was not run; confidence low).
- Template and lab-type change: no doc found in `CONTRIBUTING.md` or `README.md` (grep for `template`/`plantilla` in these files was not run; confidence low).

