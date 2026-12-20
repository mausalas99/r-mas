import { getPatients, persistClinicalState } from '../app-state.mjs';
import { validatePatientForSave } from '../patient-validation.mjs';
import {
  closeModalAnimated,
  prepareModalBackdropOpen,
  scrollBehavior,
} from '../ui-motion.mjs';
import {
  isModeSala,
  getDefaultServicio,
} from '../mode-features.mjs';
import { getTourDemoAdmitDefaults } from '../tour-demo-patient.mjs';
import {
  activePatientTeamId,
  assignPatientToTeamClinical,
  readPatientRegistrationTeamId,
  syncPatientRegistrationTeamSelect,
} from '../patient-team-assign-ui.mjs';
import {
  syncPatientRegistrationSalaSelect,
  wirePatientRegistrationSalaControls,
} from '../patient-sala-ui.mjs';
import { isTorreUser, splitTorreCama } from '../patient-torre-bed.mjs';
import { rt } from './patients-runtime-state.mjs';
import { isGuardiaMode } from './chrome.mjs';
import { openConfirm } from './workbench/confirm.mjs';
import { patientsBridge } from './patients-bridge.mjs';
import { commitPatientFromModal, clearPendingAddPatientCallbacks, setPendingAddPatientFromBulkPreview, setPendingAddPatientSavedCallback, getPendingAddPatientFromBulkPreview } from './patients-modal-commit.mjs';
import { findDuplicatePatient, showDuplicateWarning, showExpedienteAdvice } from './patients-modal-dialogs.mjs';
import {
  readPatientModalFields,
  validatePatientAge,
  readPatientLocationFields,
  validatePatientLocationFields,
  flagPatientFieldError,
} from './patients-modal-fields.mjs';
import { resumeLabBulkPreviewModalIfSuspended, suspendLabBulkPreviewModal } from './lab-bulk-preview-modal.mjs';
import { admitPatientsViaRegistroTunnel, admitPatientViaRegistroTunnel } from '../patient-registro-tunnel.mjs';
import {
  initRegistroModalRows,
  setRegistroModalMultiMode,
  collectRegistroModalRegistros,
  focusRegistroModalFirst,
} from '../patient-registro-modal-ui.mjs';
import { cloudSyncNowIso } from './cloud-sync/cloud-sync-clock.mjs';
import { getConsultInfo, setConsultInfo } from './patient-dashboard/consult-band.mjs';
import { INTERCONSULT_SERVICES, REQUESTING_SERVICE_IDS, IC_OWN_SERVICE } from './patient-dashboard/interconsult-catalog.mjs';
import { accesoFechaToDateInputValue, dateInputValueToAccesoFecha } from '../patient-date-fields.mjs';
import { boxAdvanceOnInput, isBoxReady, isTypedInput } from '../patient-box-advance.mjs';

function _prefillServicioForSala() {
  var srv = document.getElementById('m-servicio');
  if (srv && isModeSala(rt.getSettings()) && !srv.value) srv.value = getDefaultServicio(rt.getSettings());
}

/**
 * Only the tour demo gets a prefilled cuarto/cama. A remembered «4 / 11» looked real on
 * imported patients (Torre census 2026-12-01), so real admissions start empty.
 */
function _prefillCuartoCamaForSala(registro) {
  if (!isModeSala(rt.getSettings())) return;
  var loc = getTourDemoAdmitDefaults(registro);
  if (!loc) return;
  var cuartoEl = document.getElementById('m-cuarto');
  var camaEl = document.getElementById('m-cama');
  if (cuartoEl && !String(cuartoEl.value || '').trim() && loc.cuarto) cuartoEl.value = loc.cuarto;
  if (camaEl && !String(camaEl.value || '').trim() && loc.cama) camaEl.value = loc.cama;
}

/** Focus a field once the window has drawn. A window closed before that must not take the focus back. */
function focusWhileOpen(focus) {
  setTimeout(function () {
    if (document.getElementById('modal')?.classList.contains('open')) focus();
  }, 120);
}

function _focusPatientAdmissionField(isFromLab) {
  if (!isFromLab && modalRegistroTunnelMode) {
    focusRegistroModalFirst();
    return;
  }
  var fieldIds = isFromLab
    ? ['m-servicio', 'm-cuarto', 'm-cama']
    : ['m-nombre-manual', 'm-servicio', 'm-cuarto', 'm-cama'];
  for (var i = 0; i < fieldIds.length; i++) {
    var el = document.getElementById(fieldIds[i]);
    if (!el) continue;
    if (el.closest && el.closest('[style*="display: none"]')) continue;
    if (!String(el.value || '').trim()) {
      try {
        el.focus();
      } catch (_e) { void _e; }
      return;
    }
  }
  var cama = document.getElementById('m-cama');
  if (cama) {
    try {
      cama.focus();
    } catch (_e) { void _e; }
  }
}

/** Interconsultas: new patients land in «Por asignar», not the user's team. */
function syncRegistrationTeam() {
  syncPatientRegistrationTeamSelect();
  var select = document.getElementById('m-team');
  if (select && !isModeSala(rt.getSettings()) && !isGuardiaMode()) select.value = '';
}

function _syncPatientModalModeFields() {
  var sala = isModeSala(rt.getSettings());
  var areaGroup = document.getElementById('m-area-group');
  var servicioLabel = document.getElementById('m-servicio-label');
  var servicioInput = document.getElementById('m-servicio');
  if (areaGroup) areaGroup.style.display = sala ? 'none' : '';
  if (servicioLabel) servicioLabel.textContent = sala ? 'Área / Servicio *' : 'Servicio *';
  if (servicioInput) servicioInput.placeholder = 'ej. CIRUGÍA GENERAL';
}

/** Torre HU: Piso, Cuarto and Cama boxes (m-cuarto holds the floor, m-cama the room). Call once the fields are filled. */
function syncTorreBedFields() {
  // HF and Neumo copy this file but keep their own modal page, without the Torre boxes.
  if (!document.getElementById('m-torre-cama')) return;
  var torre = isTorreUser();
  var cama = document.getElementById('m-cama');
  var parts = splitTorreCama(cama.value);
  setElementDisplay(document.getElementById('m-torre-cama-group'), torre);
  document.getElementById('m-cuarto-label').textContent = torre ? 'Piso *' : 'Cuarto *';
  document.getElementById('m-cama-label').textContent = torre ? 'Cuarto *' : 'Cama *';
  document.getElementById('m-torre-cama').value = torre ? parts.bed : '';
  if (torre) cama.value = parts.room;
}

function setElementDisplay(el, visible) {
  if (!el) return;
  el.style.display = visible ? '' : 'none';
}

function bedLocationGridEl() {
  var cuarto = document.getElementById('m-cuarto');
  if (!cuarto || !cuarto.parentElement) return null;
  return cuarto.parentElement.parentElement || null;
}

function applyRegistroTunnelFieldVisibility(on) {
  var prefilled = document.getElementById('modal-prefilled');
  var manualFull = document.getElementById('modal-manual-full');
  var nombreGroup = document.getElementById('m-nombre-manual');
  if (nombreGroup && nombreGroup.parentElement) {
    setElementDisplay(nombreGroup.parentElement, !on);
  }
  var edadGrid = document.getElementById('m-edad-num-manual');
  if (edadGrid && edadGrid.parentElement && edadGrid.parentElement.parentElement) {
    setElementDisplay(edadGrid.parentElement.parentElement, !on);
  }
  var registroWrap = document.getElementById('m-registro-manual-wrap');
  setElementDisplay(registroWrap, on || !modalCompleteAdmissionPatientId);
  if (prefilled) prefilled.style.display = 'none';
  if (manualFull) manualFull.style.display = on || modalCompleteAdmissionPatientId ? 'block' : 'none';
  ['m-area-group', 'm-servicio-group', 'm-sala-group'].forEach(function (id) {
    setElementDisplay(document.getElementById(id), !on && !modalCompleteAdmissionPatientId);
  });
  setElementDisplay(bedLocationGridEl(), !on && modalCompleteAdmissionPatientId);
}

function applyRegistroTunnelSaveButtonText(on) {
  var saveBtn = document.querySelector('#modal-save-btn');
  if (!saveBtn) return;
  saveBtn.textContent = on
    ? 'Buscar registros'
    : modalCompleteAdmissionPatientId
      ? 'Guardar'
      : 'Agregar Paciente';
}

function applyRegistroTunnelLabels(on) {
  var regLabel = document.getElementById('m-registro-manual-label');
  var regHint = document.getElementById('m-registro-manual-hint');
  setRegistroModalMultiMode(on);
  if (regLabel) regLabel.textContent = on ? 'Registro(s)' : 'Registro';
  setElementDisplay(regHint, on);
}

function setModalRegistroTunnelMode(on) {
  modalRegistroTunnelMode = !!on;
  if (on) modalCompleteAdmissionPatientId = null;
  syncIcAdmitBlock();
  applyRegistroTunnelFieldVisibility(on);
  applyRegistroTunnelSaveButtonText(on);
  applyRegistroTunnelLabels(on);
  if (!on && !modalCompleteAdmissionPatientId) _syncPatientModalModeFields();
}

var modalCompleteAdmissionPatientId = null;
var modalCompleteAdmissionOnSaved = null;

function isInterconsultaAdmit() {
  return !isModeSala(rt.getSettings()) && !isGuardiaMode();
}

/** Interconsultas «Completar ingreso»: servicio solicitante, motivo, FI y FIMI instead of área/servicio. */
function syncIcAdmitBlock() {
  var on = !!modalCompleteAdmissionPatientId && isInterconsultaAdmit();
  setElementDisplay(document.getElementById('m-ic-admit'), on);
  if (!on) return;
  ['m-area-group', 'm-servicio-group', 'm-sala-group'].forEach(function (id) {
    setElementDisplay(document.getElementById(id), false);
  });
  var beds = bedLocationGridEl();
  if (beds) beds.style.display = 'grid';
}

// The Preact buttons load on first use: a static import would join the boot graph.
var icView = null;
var icServiceNames = [];
var icServiceSelected = '';
function paintIcServices() {
  var host = document.getElementById('m-ic-svc');
  if (!host) return;
  if (icView) return icView.drawIcServiceButtons(host, icServiceNames, icServiceSelected, pickIcService);
  import('./patients-modal-view.jsx').then(
    function (m) { icView = m; paintIcServices(); },
    function () { rt.showToast('No se pudo mostrar los servicios', 'error'); }
  );
}

function pickIcService(name) {
  document.getElementById('m-servicio').value = IC_OWN_SERVICE;
  document.getElementById('m-area').value = name;
  icServiceSelected = name;
  paintIcServices();
}

function fillIcAdmitFields(patient) {
  var info = getConsultInfo(patient);
  icServiceNames = REQUESTING_SERVICE_IDS.map(function (id) {
    return INTERCONSULT_SERVICES.find(function (s) { return s.id === id; });
  }).filter(Boolean).map(function (svc) { return svc.name; });
  pickIcService(info.requestingService || '');
  document.getElementById('m-ic-motivo').value = info.reason;
  document.getElementById('m-ic-fi').value = accesoFechaToDateInputValue(patient.fiuxFecha);
  document.getElementById('m-ic-fimi').value = accesoFechaToDateInputValue(patient.fimiFecha);
}

function hideCompleteAdmissionManualFields() {
  var prefilled = document.getElementById('modal-prefilled');
  var manualFull = document.getElementById('modal-manual-full');
  if (prefilled) prefilled.style.display = 'none';
  if (manualFull) manualFull.style.display = 'none';
  var nombreGroup = document.getElementById('m-nombre-manual');
  if (nombreGroup && nombreGroup.parentElement) setElementDisplay(nombreGroup.parentElement, false);
  var edadGrid = document.getElementById('m-edad-num-manual');
  if (edadGrid && edadGrid.parentElement && edadGrid.parentElement.parentElement) {
    setElementDisplay(edadGrid.parentElement.parentElement, false);
  }
  var registroWrap = document.getElementById('m-registro-manual-wrap');
  setElementDisplay(registroWrap, false);
}

function applyCompleteAdmissionFieldVisibility(on) {
  ['m-area-group', 'm-servicio-group', 'm-sala-group'].forEach(function (id) {
    setElementDisplay(document.getElementById(id), on);
  });
  setElementDisplay(bedLocationGridEl(), on);
  var saveBtn = document.querySelector('#modal-save-btn');
  if (saveBtn) saveBtn.textContent = on ? 'Guardar ubicación' : 'Agregar Paciente';
}

function fillCompleteAdmissionLocationInputs(patient) {
  var areaEl = document.getElementById('m-area');
  var servicioEl = document.getElementById('m-servicio');
  var cuartoEl = document.getElementById('m-cuarto');
  var camaEl = document.getElementById('m-cama');
  if (areaEl) areaEl.value = String(patient.area || '');
  if (servicioEl) servicioEl.value = String(patient.servicio || '');
  if (cuartoEl) cuartoEl.value = String(patient.cuarto || '');
  if (camaEl) camaEl.value = String(patient.cama || '');
}

function prefillCompleteAdmissionPatientFields(patient) {
  fillCompleteAdmissionLocationInputs(patient);
  if (!String(patient.servicio || '').trim()) _prefillServicioForSala();
  if (!String(patient.cuarto || '').trim() || !String(patient.cama || '').trim()) {
    _prefillCuartoCamaForSala(patient.registro || '');
  }
}

function setModalCompleteAdmissionMode(on, patient) {
  if (!on) {
    modalCompleteAdmissionPatientId = null;
    syncIcAdmitBlock();
    return;
  }
  modalCompleteAdmissionPatientId = patient && patient.id ? String(patient.id) : null;
  modalRegistroTunnelMode = false;
  hideCompleteAdmissionManualFields();
  applyCompleteAdmissionFieldVisibility(on);
  if (on) _syncPatientModalModeFields();
  if (on && patient) prefillCompleteAdmissionPatientFields(patient);
  if (on && patient && isInterconsultaAdmit()) fillIcAdmitFields(patient);
  syncIcAdmitBlock();
}

/** @param {() => void} [onSaved] runs after «Guardar» (e.g. repaint the consult band). */
export function openCompleteAdmissionModal(patientId, onSaved) {
  modalCompleteAdmissionOnSaved = onSaved || null;
  var patient = getPatients().find(function (p) {
    return p && String(p.id) === String(patientId);
  });
  if (!patient) return;
  document.getElementById('modal-title').textContent = 'Completar ingreso';
  setModalCompleteAdmissionMode(true, patient);
  syncRegistrationTeam();
  // Keep the patient's own team (or none). The preselected default put 9 incompleto
  // Torre patients on a team nobody chose (2026-12-01).
  var teamSelect = document.getElementById('m-team');
  if (teamSelect) teamSelect.value = activePatientTeamId(patient.id);
  syncPatientRegistrationSalaSelect();
  wirePatientRegistrationSalaControls();
  setElementDisplay(document.getElementById('m-sala-group'), false);
  syncTorreBedFields();
  prepareModalBackdropOpen(document.getElementById('modal'));
  focusWhileOpen(function () {
    _focusPatientAdmissionField(true);
  });
}

export function openAddModal() {
  document.getElementById('modal-title').textContent = 'Agregar por registro';
  ['nombre-manual', 'area', 'servicio', 'cuarto', 'cama'].forEach(function (f) {
    var el = document.getElementById('m-' + f);
    if (el) el.value = '';
  });
  initRegistroModalRows(['']);
  var edadNumManual = document.getElementById('m-edad-num-manual');
  var edadUnitManual = document.getElementById('m-edad-unit-manual');
  if (edadNumManual) edadNumManual.value = '';
  if (edadUnitManual) edadUnitManual.value = 'años';
  document.getElementById('m-sexo').value = 'F';
  syncRegistrationTeam();
  syncPatientRegistrationSalaSelect();
  wirePatientRegistrationSalaControls();
  setModalRegistroTunnelMode(true);
  syncTorreBedFields();
  prepareModalBackdropOpen(document.getElementById('modal'));
  focusWhileOpen(function () {
    focusRegistroModalFirst();
  });
}

export function openAddModalFullManual() {
  document.getElementById('modal-title').textContent = 'Nuevo Paciente';
  modalCompleteAdmissionPatientId = null;
  setModalRegistroTunnelMode(false);
  setModalCompleteAdmissionMode(false, null);
  document.getElementById('modal-prefilled').style.display = 'none';
  document.getElementById('modal-manual-full').style.display = 'block';
  ['nombre-manual', 'area', 'servicio', 'cuarto', 'cama'].forEach(function (f) {
    var el = document.getElementById('m-' + f);
    if (el) el.value = '';
  });
  initRegistroModalRows(['']);
  var edadNumManual = document.getElementById('m-edad-num-manual');
  var edadUnitManual = document.getElementById('m-edad-unit-manual');
  if (edadNumManual) edadNumManual.value = '';
  if (edadUnitManual) edadUnitManual.value = 'años';
  document.getElementById('m-sexo').value = 'F';
  _syncPatientModalModeFields();
  _prefillServicioForSala();
  _prefillCuartoCamaForSala();
  syncRegistrationTeam();
  syncPatientRegistrationSalaSelect();
  wirePatientRegistrationSalaControls();
  syncTorreBedFields();
  prepareModalBackdropOpen(document.getElementById('modal'));
  focusWhileOpen(function () {
    _focusPatientAdmissionField(false);
  });
}

var pendingAddPatientSavedCallback = null;
var pendingAddPatientFromBulkPreview = false;
var modalRegistroTunnelMode = false;

function syncPendingToCommit() {
  setPendingAddPatientSavedCallback(pendingAddPatientSavedCallback);
  setPendingAddPatientFromBulkPreview(pendingAddPatientFromBulkPreview);
}

function isAddPatientModalOpenForRegistro(registro) {
  var modal = document.getElementById('modal');
  if (!modal || !modal.classList.contains('open')) return false;
  var prefilled = document.getElementById('modal-prefilled');
  if (!prefilled || prefilled.style.display === 'none') return false;
  var regEl = document.getElementById('m-registro');
  return String(regEl && regEl.value ? regEl.value : '').trim() === String(registro || '').trim();
}

function syncPendingCallbacksFromModal(opts) {
  pendingAddPatientSavedCallback =
    opts && typeof opts.onSaved === 'function' ? opts.onSaved : null;
  pendingAddPatientFromBulkPreview = !!(opts && opts.fromBulkPreview);
  syncPendingToCommit();
}

function fillLabPatientModalFields(p) {
  document.getElementById('modal-title').textContent = 'Agregar Paciente del Lab';
  document.getElementById('modal-prefilled').style.display = 'block';
  document.getElementById('modal-manual-full').style.display = 'none';
  document.getElementById('m-nombre').value = p.name || '';
  document.getElementById('m-registro').value = p.expediente || '';
  var edadNum = document.getElementById('m-edad-num');
  var edadUnit = document.getElementById('m-edad-unit');
  if (edadNum) {
    var ageNum = parseInt(p.edad, 10);
    edadNum.value = isNaN(ageNum) ? '' : String(ageNum);
  }
  if (edadUnit) edadUnit.value = 'años';
  document.getElementById('m-sexo-ro').value = p.sexo === 'M' ? 'M' : 'F';
  ['area', 'servicio', 'cuarto', 'cama'].forEach(function (f) {
    document.getElementById('m-' + f).value = '';
  });
  _syncPatientModalModeFields();
  var tourAdmit = getTourDemoAdmitDefaults(p.expediente || p.registro || '');
  if (tourAdmit && tourAdmit.servicio) {
    var srvEl = document.getElementById('m-servicio');
    if (srvEl) srvEl.value = tourAdmit.servicio;
  } else {
    _prefillServicioForSala();
  }
  _prefillCuartoCamaForSala(p.expediente || p.registro || '');
  syncRegistrationTeam();
  syncPatientRegistrationSalaSelect();
  wirePatientRegistrationSalaControls();
  syncTorreBedFields();
  prepareModalBackdropOpen(document.getElementById('modal'));
  focusWhileOpen(function () {
    _focusPatientAdmissionField(true);
  });
}

function openAddModalFromLabPatientData(p, opts) {
  if (!p) {
    openAddModal();
    return;
  }
  var registro = String(p.expediente || p.registro || '').trim();
  syncPendingCallbacksFromModal(opts);
  suspendLabBulkPreviewModalIfNeeded(opts);
  void admitPatientViaRegistroTunnel(registro, {
    onAdmitted: function (patient) {
      var onSaved = pendingAddPatientSavedCallback;
      pendingAddPatientSavedCallback = null;
      pendingAddPatientFromBulkPreview = false;
      clearPendingAddPatientCallbacks();
      if (onSaved) {
        try {
          onSaved(patient);
        } catch (e) {
          console.error(e);
        }
      }
    },
    onCancel: function () {
      if (getPendingAddPatientFromBulkPreview()) resumeLabBulkPreviewModalIfSuspended();
    },
  });
}

function suspendLabBulkPreviewModalIfNeeded(opts) {
  if (opts && opts.fromBulkPreview) suspendLabBulkPreviewModal();
}

export function openAddModalFromLab() {
  var lab = rt.getActiveLab && rt.getActiveLab();
  if (!lab) {
    openAddModal();
    return;
  }
  openAddModalFromLabPatientData(lab.patient);
}

/** Alta desde datos SOME explícitos (p. ej. fila de vista previa masiva). */
export function openAddModalFromLabPatient(patient, opts) {
  openAddModalFromLabPatientData(patient, opts);
}

export function closeModal() {
  var wasBulkPreview = getPendingAddPatientFromBulkPreview();
  pendingAddPatientSavedCallback = null;
  pendingAddPatientFromBulkPreview = false;
  modalRegistroTunnelMode = false;
  modalCompleteAdmissionPatientId = null;
  syncIcAdmitBlock();
  clearPendingAddPatientCallbacks();
  closeModalAnimated(document.getElementById('modal'), function () {
    if (wasBulkPreview) resumeLabBulkPreviewModalIfSuspended();
  });
}

export function confirmCloseAddPatientModal() {
  var hasData = ['m-area', 'm-servicio', 'm-cuarto', 'm-cama'].some(function (id) {
    var el = document.getElementById(id);
    return el && el.value.trim();
  });
  if (hasData) {
    void openConfirm({
      weight: 'consequence',
      title: '¿Cerrar sin guardar?',
      confirmLabel: 'Cerrar sin guardar',
      cancelLabel: 'Seguir editando',
      onConfirm: closeModal,
    });
    return false;
  }
  return true;
}

function saveCompleteAdmissionModal() {
  var patientId = modalCompleteAdmissionPatientId;
  if (!patientId) return false;
  var patient = getPatients().find(function (p) {
    return p && String(p.id) === String(patientId);
  });
  if (!patient) return false;
  var picked = isInterconsultaAdmit() ? document.querySelector('#m-ic-svc [aria-pressed="true"]') : null;
  if (isInterconsultaAdmit() && !picked) {
    rt.showToast('Elige el servicio solicitante', 'error');
    return false;
  }
  var loc = readPatientLocationFields(rt.getSettings());
  if (!validatePatientLocationFields(loc, true)) return false;
  patient.area = loc.area;
  patient.servicio = loc.servicio;
  patient.cuarto = loc.cuarto;
  patient.cama = loc.cama;
  if (picked) {
    var svcName = picked.textContent;
    patient.area = svcName;
    patient.servicio = IC_OWN_SERVICE;
    setConsultInfo(patient, {
      requestingService: svcName,
      reason: (document.getElementById('m-ic-motivo').value || '').trim(),
    });
    patient.fiuxFecha = dateInputValueToAccesoFecha(document.getElementById('m-ic-fi').value);
    patient.fimiFecha = dateInputValueToAccesoFecha(document.getElementById('m-ic-fimi').value);
  }
  patient.lanUpdatedAt = cloudSyncNowIso();
  persistClinicalState();
  void assignPatientToTeamClinical(patient.id, readPatientRegistrationTeamId()).then(function () {
    patientsBridge.renderPatientList();
    if (modalCompleteAdmissionOnSaved) modalCompleteAdmissionOnSaved();
    rt.showToast('Ubicación guardada', 'success');
  });
  modalCompleteAdmissionPatientId = null;
  syncIcAdmitBlock();
  closeModalAnimated(document.getElementById('modal'));
  return true;
}

export function savePatient() {
  if (modalCompleteAdmissionPatientId) {
    saveCompleteAdmissionModal();
    return;
  }
  if (modalRegistroTunnelMode) {
    var registros = collectRegistroModalRegistros();
    if (!registros.length) {
      rt.showToast('Indica el registro', 'error');
      return;
    }
    var registrationTeamId = readPatientRegistrationTeamId();
    closeModalAnimated(document.getElementById('modal'));
    modalRegistroTunnelMode = false;
    void admitPatientsViaRegistroTunnel(registros, { teamId: registrationTeamId });
    return;
  }
  var isFromLab = document.getElementById('modal-prefilled').style.display !== 'none';
  var fields = readPatientModalFields(isFromLab);
  var v = validatePatientForSave(fields);
  if (!v.ok) {
    flagPatientFieldError(v.error, isFromLab);
    return;
  }
  var ageStr = validatePatientAge(fields.edadNum, isFromLab);
  if (!ageStr) return;
  var edad = ageStr + (fields.edadUnit && fields.edadUnit !== 'años' ? ' ' + fields.edadUnit : '');
  var loc = readPatientLocationFields(rt.getSettings());
  if (!validatePatientLocationFields(loc, isFromLab)) return;

  var commit = function () {
    var dup = findDuplicatePatient(fields.nombre, fields.registro);
    if (dup) {
      showDuplicateWarning(dup, function () {
        commitPatientFromModal(
          fields.nombre,
          fields.registro,
          edad,
          fields.sexo,
          loc.area,
          loc.servicio,
          loc.cuarto,
          loc.cama,
          isFromLab
        );
      });
      return;
    }
    commitPatientFromModal(
      fields.nombre,
      fields.registro,
      edad,
      fields.sexo,
      loc.area,
      loc.servicio,
      loc.cuarto,
      loc.cama,
      isFromLab
    );
  };

  if (v.warning === 'missing_expediente' && !isFromLab) {
    showExpedienteAdvice(commit);
    return;
  }
  commit();
}

export function initPatientModalEnterSave() {
  var modal = document.getElementById('modal');
  if (!modal) return;
  modal.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA' && e.target.tagName !== 'SELECT') savePatient();
  });
  modal.addEventListener('input', boxAutoAdvance);
  modal.addEventListener('keydown', boxBackspaceBack);
}

/** Box order: registro rows in order, then cuarto → cama. Null for every other input. */
function boxNeighbors(el) {
  if (el.classList.contains('m-registro-row-input')) {
    const rows = Array.from(document.querySelectorAll('#m-registro-list .m-registro-row-input'));
    const i = rows.indexOf(el);
    return i < 0 ? null : { prev: rows[i - 1] || null, next: rows[i + 1] || null };
  }
  if (el.id === 'm-cuarto') return { prev: null, next: document.getElementById('m-cama') };
  if (el.id === 'm-cama') return { prev: document.getElementById('m-cuarto'), next: null };
  return null;
}

function focusBox(el) {
  if (!el) return;
  try { el.focus(); } catch (_e) { void _e; }
}

const BOX_KEY = { 'm-cuarto': 'cuarto', 'm-cama': 'cama' };

function boxAutoAdvance(e) {
  const el = e.target;
  if (!el || el.tagName !== 'INPUT' || !el.isConnected) return;
  const n = boxNeighbors(el);
  const isRegistro = el.classList.contains('m-registro-row-input');
  const ready = isTypedInput(e) && isBoxReady({ key: BOX_KEY[el.id], value: el.value, isRegistro });
  boxAdvanceOnInput(el, n && n.next, ready, !isRegistro);
}

/** Backspace on an empty box goes back one box. */
function boxBackspaceBack(e) {
  const el = e.target;
  if (e.key !== 'Backspace' || !el || el.tagName !== 'INPUT' || el.value) return;
  const n = boxNeighbors(el);
  if (n && n.prev) {
    e.preventDefault();
    focusBox(n.prev);
  }
}

export function focusPatientSearchInput() {
  var el = document.getElementById('patient-search');
  if (!el) return;
  try {
    el.focus();
    el.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' });
  } catch {
    try {
      el.focus();
    } catch (_e) { void _e; }
  }
}
