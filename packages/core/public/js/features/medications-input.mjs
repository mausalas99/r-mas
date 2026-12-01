/**
 * The SOME paste box always starts empty: a kept paste got imported into the wrong
 * patient (Torre census 2026-12-01). The processed paste lives on as block.pasteRaw.
 */
export function clearMedInput() {
  var ta = typeof document !== "undefined" ? document.getElementById("med-input") : null;
  if (ta) ta.value = "";
}
