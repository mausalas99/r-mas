/** Sidebar dock of «Actualizar labs»: one button, one thin bar, one caption. */
/**
 * @param {import('./lab-repo-batch-model.mjs').LabRepoBatchJob[]} batchJobs empty = hidden
 * @param {boolean} batchBusy
 */
export function paintLabRepoBatchQueue(batchJobs, batchBusy) {
  var root = document.getElementById('lab-repo-batch-queue');
  var fill = document.getElementById('lab-repo-batch-queue-fill');
  var meta = document.getElementById('lab-repo-batch-queue-meta');
  var stopBtn = document.getElementById('lab-repo-batch-queue-stop');
  var spinner = document.getElementById('lab-repo-batch-queue-spinner');
  var btnLabel = document.getElementById('lab-repo-batch-queue-btn-label');
  if (!root) return;

  if (!batchJobs.length) {
    root.hidden = true;
    return;
  }

  root.hidden = false;
  var total = batchJobs.length;
  var done = batchJobs.filter(function (j) {
    return j.status !== 'pending' && j.status !== 'running';
  }).length;

  // Teal workbench §11c "Actualizando pacientes": one button + one thin
  // progress bar + one caption ("N de M · ..."), never a per-patient row
  // list. The button's size/position never changes — only the spinner
  // (class toggle, not `hidden`) and label text update.
  if (fill) {
    fill.style.width = (total ? Math.round((done / total) * 100) : 0) + '%';
  }
  if (meta) {
    meta.textContent = done + ' de ' + total + ' · los que ya llegaron se ven de inmediato';
  }
  if (spinner) {
    spinner.classList.toggle('lab-repo-batch-queue-spinner--active', batchBusy);
  }
  if (btnLabel) {
    btnLabel.textContent = batchBusy ? 'Actualizando' : 'Listo';
  }
  if (stopBtn) {
    stopBtn.classList.toggle('lab-repo-batch-queue-stop--inactive', !batchBusy);
    stopBtn.disabled = !batchBusy;
  }
}
