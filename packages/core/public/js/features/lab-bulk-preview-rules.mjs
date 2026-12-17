/** Pure rules about which bulk-preview blocks offer "Agregar al censo". Shared by the modal and its list view. */
export function shouldOfferBulkPreviewAddPatient(block) {
  return !!(block && block.okReportCount > 0 && block.status === 'no-patient');
}

/** Same unregistered chart number as an earlier block: one add covers both. */
export function isRepeatOfEarlierMissingPatient(blocks, idx) {
  var key = blocks[idx] && blocks[idx].primaryExpediente;
  if (!key || !shouldOfferBulkPreviewAddPatient(blocks[idx])) return false;
  for (var i = 0; i < idx; i++) {
    if (blocks[i].primaryExpediente === key && shouldOfferBulkPreviewAddPatient(blocks[i])) return true;
  }
  return false;
}

/** «A», «A y B», «A, B y C». */
export function joinNamesEs(names) {
  return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1];
}

const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

/** Readable reports of one block per chart number, in first-seen order: [{ exp, count }]. */
export function reportsByExpediente(block) {
  var out = [];
  ((block && block.reports) || []).forEach(function (r) {
    if (!r || !r.ok || !r.expediente) return;
    var hit = out.find(function (o) { return o.exp === r.expediente; });
    if (hit) hit.count += 1;
    else out.push({ exp: r.expediente, count: 1 });
  });
  return out;
}

/**
 * What the mix guard refused, for the count line and the notice. null when nothing was refused.
 * `reports` counts the readable reports inside refused blocks (they are not in okReportCount).
 * `shared` = chart numbers that sit in 2+ refused patients.
 */
export function summarizeMixRefusal(blocks) {
  var refused = (blocks || []).filter(function (b) { return b && b.status === 'mixed-expediente'; });
  if (!refused.length) return null;
  var reports = 0;
  var seen = {};
  refused.forEach(function (b) {
    var per = reportsByExpediente(b);
    per.forEach(function (o) { reports += o.count; });
    (b.expedientes || []).forEach(function (exp) {
      (seen[exp] = seen[exp] || []).push(b.patientName || '—');
    });
  });
  var shared = Object.keys(seen)
    .filter(function (exp) { return seen[exp].length > 1; })
    .map(function (exp) { return { exp: exp, names: seen[exp] }; });
  return { patients: refused.length, reports: reports, shared: shared };
}

/** Part of the count line: «2 pacientes sin guardar (23 reportes)». '' when nothing was refused. */
export function mixCountPart(blocks) {
  var s = summarizeMixRefusal(blocks);
  if (!s) return '';
  return plural(s.patients, 'paciente', 'pacientes') + ' sin guardar (' + plural(s.reports, 'reporte', 'reportes') + ')';
}

/** Notice text for the refused state: { title, next }. null when nothing was refused. */
export function mixNoticeText(blocks) {
  var s = summarizeMixRefusal(blocks);
  if (!s) return null;
  var title;
  if (s.shared.length) {
    var s0 = s.shared[0];
    title = s.shared.length === 1
      ? 'El expediente ' + s0.exp + ' aparece en ' + s0.names.length + ' pacientes (' + joinNamesEs(s0.names) + ').'
      : 'Hay ' + s.shared.length + ' expedientes que aparecen en más de un paciente.';
  } else {
    title = s.patients === 1
      ? 'Este paciente trae 2 expedientes distintos.'
      : 'Cada uno de estos ' + s.patients + ' pacientes trae 2 expedientes distintos.';
  }
  return {
    title: title + ' Por seguridad no se guardó ningún reporte de ' + (s.patients === 1 ? 'ese paciente.' : 'esos pacientes.'),
    next: 'Qué hacer: revisa en el censo a quién pertenece cada expediente y pega de nuevo solo sus reportes.',
  };
}

/** True when the chart number sits in 2+ refused patients (card shows «compartido»). */
export function isSharedMixExpediente(blocks, exp) {
  var s = summarizeMixRefusal(blocks);
  return !!(s && s.shared.some(function (o) { return o.exp === exp; }));
}
