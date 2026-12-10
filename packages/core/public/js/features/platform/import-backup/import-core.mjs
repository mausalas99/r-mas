/** Patient import conflict resolution and entry application. */
import { getPatients, getNotes, getIndicaciones, getLabHistory, getMedRecetaByPatient, getMedPharmProfileByPatient, setPatients, setNotes, setIndicaciones, setLabHistory, setMedRecetaByPatient, setMedPharmProfileByPatient, persistClinicalState, noteArtifactBaseline } from '../../../app-state.mjs';
import { mergePatientMonitoreoFromImported } from '../../estado-actual-data.mjs';
import { mergeCensoPatientFields } from '../../../patient-diagnosticos.mjs';
import { mergePatientRegistrationMeta } from '../../../patient-registration-meta.mjs';
import {
  renderPatientList,
  selectPatient,
  findPatientByRegistro,
  generatePatientId,
  ensureUniquePatientName,
} from '../../patients.mjs';
import { addAuditEntry } from '../audit.mjs';
import { getPlatformRuntime } from '../runtime.mjs';
import { openConfirm } from '../../workbench/confirm.mjs';

const rt = getPlatformRuntime();

async function askConflictAction(label) {
  if (typeof window !== 'undefined' && window.__rpcPreferImportOverwrite === true) {
    return 'overwrite';
  }
  var result = await openConfirm({
    weight: 'destructive',
    title: 'Conflicto detectado para "' + label + '"',
    message: 'Ya existe en la lista. Sobrescribir reemplaza sus datos.',
    confirmLabel: 'Sobrescribir',
    secondaryLabel: 'Duplicar',
    cancelLabel: 'Cancelar importación',
  });
  if (result === 'confirm') return 'overwrite';
  if (result === 'secondary') return 'duplicate';
  return 'cancel';
}

function copyImportClinicalData(patientId, entry) {
  getNotes()[patientId] = entry.note || {};
  getIndicaciones()[patientId] = entry.indicaciones || {};
  getLabHistory()[patientId] = Array.isArray(entry.labHistory) ? entry.labHistory : [];
  if (entry.medReceta) getMedRecetaByPatient()[patientId] = entry.medReceta;
  else delete getMedRecetaByPatient()[patientId];
  if (entry.medPharmProfile) getMedPharmProfileByPatient()[patientId] = entry.medPharmProfile;
  else delete getMedPharmProfileByPatient()[patientId];
  // An import is not an edit here: the docs keep the `editedAt` they came with.
  noteArtifactBaseline('medReceta', patientId, getMedRecetaByPatient()[patientId]);
  noteArtifactBaseline('medPharmProfile', patientId, getMedPharmProfileByPatient()[patientId]);
}

function applyImportOverwrite(existing, entry) {
  existing.nombre = entry.patient.nombre || existing.nombre;
  existing.edad = entry.patient.edad || existing.edad;
  existing.sexo = entry.patient.sexo || existing.sexo;
  existing.area = entry.patient.area || existing.area;
  existing.servicio = entry.patient.servicio || existing.servicio;
  existing.cuarto = entry.patient.cuarto || existing.cuarto;
  existing.cama = entry.patient.cama || existing.cama;
  if (entry.patient.viaAcceso) existing.viaAcceso = entry.patient.viaAcceso;
  mergeCensoPatientFields(existing, entry.patient);
  mergePatientRegistrationMeta(existing, entry.patient);
  existing.registro = entry.patient.registro || existing.registro;
  mergePatientMonitoreoFromImported(existing, entry.patient);
  copyImportClinicalData(existing.id, entry);
  return existing.id;
}

function applyImportDuplicate(entry) {
  var newId = generatePatientId();
  var newPatient = {
    id: newId,
    nombre: ensureUniquePatientName(entry.patient.nombre || 'PACIENTE SIN NOMBRE'),
    area: entry.patient.area || '',
    servicio: entry.patient.servicio || '',
    cuarto: entry.patient.cuarto || '',
    cama: entry.patient.cama || '',
    edad: entry.patient.edad || '',
    sexo: entry.patient.sexo || 'F',
    registro: entry.patient.registro || '',
    fromLab: !!entry.patient.fromLab,
  };
  mergePatientMonitoreoFromImported(newPatient, entry.patient);
  mergeCensoPatientFields(newPatient, entry.patient);
  mergePatientRegistrationMeta(newPatient, entry.patient);
  getPatients().unshift(newPatient);
  copyImportClinicalData(newId, entry);
  return newId;
}

function applyImportEntry(entry, action, existing) {
  if (action === 'overwrite' && existing) return applyImportOverwrite(existing, entry);
  return applyImportDuplicate(entry);
}

async function importEntriesWithConflicts(entries, actionLabel) {
  var out = { imported: 0, overwritten: 0, duplicated: 0, cancelled: false };
  var patientsBefore = JSON.parse(JSON.stringify(getPatients()));
  var notesBefore = JSON.parse(JSON.stringify(getNotes()));
  var indicacionesBefore = JSON.parse(JSON.stringify(getIndicaciones()));
  var labHistoryBefore = JSON.parse(JSON.stringify(getLabHistory()));
  var medRecetaBefore = JSON.parse(JSON.stringify(getMedRecetaByPatient()));
  var medPharmBefore = JSON.parse(JSON.stringify(getMedPharmProfileByPatient()));
  for (var i = 0; i < entries.length; i += 1) {
    var entry = entries[i];
    if (!entry || !entry.patient) continue;
    var reg = String(entry.patient.registro || '').trim();
    var exists = findPatientByRegistro(reg);
    if (exists) {
      var action = await askConflictAction(entry.patient.nombre || reg || 'sin nombre');
      if (action === 'cancel') {
        out.cancelled = true;
        break;
      }
      applyImportEntry(entry, action, exists);
      if (action === 'overwrite') out.overwritten += 1;
      if (action === 'duplicate') out.duplicated += 1;
    } else {
      applyImportEntry(entry, 'duplicate', null);
      out.imported += 1;
    }
  }
  if (out.cancelled) {
    setPatients(patientsBefore);
    setNotes(notesBefore);
    setIndicaciones(indicacionesBefore);
    setLabHistory(labHistoryBefore);
    setMedRecetaByPatient(medRecetaBefore);
    setMedPharmProfileByPatient(medPharmBefore);
  } else {
    persistClinicalState();
    renderPatientList();
  }
  addAuditEntry(actionLabel, out.cancelled ? 'cancelled' : 'ok', out.imported + out.overwritten + out.duplicated,
    'new:' + out.imported + ',overwrite:' + out.overwritten + ',duplicate:' + out.duplicated);
  return out;
}

function patientExportPayloadToEntry(payload) {
  return {
    patient: payload.patient,
    note: payload.note || {},
    indicaciones: payload.indicaciones || {},
    labHistory: Array.isArray(payload.labHistory) ? payload.labHistory : [],
    medReceta: payload.medReceta || null,
    medPharmProfile: payload.medPharmProfile || null,
  };
}

function applySinglePatientExportPayload(payload) {
  var imported = payload.patient || {};
  var registro = String(imported.registro || '').trim();
  var existsByRegistro = findPatientByRegistro(registro);
  var entry = patientExportPayloadToEntry(payload);

  if (existsByRegistro) {
    applyImportEntry(entry, 'overwrite', existsByRegistro);
    rt.setActiveId(existsByRegistro.id);
    return registro;
  }

  var newId = applyImportEntry(entry, 'duplicate', null);
  rt.setActiveId(newId);
  return registro;
}

async function importPatientExportPayloads(payloads, sourceLabel) {
  if (!payloads || !payloads.length) {
    rt.showToast('No hay pacientes para importar.', 'error');
    return false;
  }

  if (payloads.length > 1) {
    var names = payloads
      .map(function (p) {
        return (p.patient && p.patient.nombre) || 'Sin nombre';
      })
      .join(', ');
    var multiResult = await openConfirm({
      weight: 'destructive',
      title:
        'Se importarán ' +
        payloads.length +
        ' pacientes: ' +
        names +
        '. Si ya existen por registro, se preguntará qué hacer con cada uno. ¿Continuar?',
      confirmLabel: 'Continuar',
    });
    if (multiResult !== 'confirm') {
      return false;
    }
    if (typeof pushUndoSnapshot === 'function') {
      rt.pushUndoSnapshot('Importar pacientes demo (' + payloads.length + ')');
    }
    var entries = payloads.map(patientExportPayloadToEntry);
    var res = await importEntriesWithConflicts(entries, 'backup-patient-import');
    if (res.cancelled) {
      rt.showToast('Importación cancelada', 'error');
      return false;
    }
    rt.showToast(
      'Pacientes importados: ' + (res.imported + res.overwritten + res.duplicated),
      'success'
    );
    if (rt.getActiveId()) selectPatient(rt.getActiveId());
    return true;
  }

  var payload = payloads[0];
  var imported = payload.patient || {};
  var registro = String(imported.registro || '').trim();
  var existsByRegistro = findPatientByRegistro(registro);
  var msg = existsByRegistro
    ? ('Ya existe un paciente con el registro ' + registro + '. Esto sobrescribirá su nota, indicaciones y labs. ¿Continuar?')
    : ('Se importará el paciente "' + (imported.nombre || 'Sin nombre') + '". ¿Continuar?');
  var singleResult = await openConfirm({
    weight: 'destructive',
    title: msg,
    confirmLabel: 'Sobrescribir',
  });
  if (singleResult !== 'confirm') return false;

  applySinglePatientExportPayload(payload);
  persistClinicalState();
  renderPatientList();
  if (rt.getActiveId()) selectPatient(rt.getActiveId());
  addAuditEntry('backup-patient-import', 'ok', 1, (sourceLabel || '') + registro);
  rt.showToast('Paciente importado correctamente.', 'success');
  return true;
}

export {
  askConflictAction,
  applyImportEntry,
  importEntriesWithConflicts,
  patientExportPayloadToEntry,
  applySinglePatientExportPayload,
  importPatientExportPayloads,
};
