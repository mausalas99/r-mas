/**
 * Neutral patient entry merge/apply for LAN/Nube census hydration.
 */
import { storage } from '../../storage.js';
import { getPatients, getNotes, getIndicaciones, getLabHistory, getMedRecetaByPatient, getMedPharmProfileByPatient, getVpoByPatient, getListadoProblemas, persistClinicalState, scheduleIdleClinicalPersist, noteArtifactBaseline, stampArtifactEditClocks, EDIT_CLOCK_FIELDS } from '../../app-state.mjs';
import {
  mergeEventualidades,
  mergeLabHistorySets,
  incomingDocWinsLww,
  withMergedAnteriores,
} from '../../patient-merge.mjs';
import { reparseLabSetsFromSome } from '../../lab-history-some-reparse.mjs';
import { bumpLabHistoryRevision } from '../../lab-history-cache.mjs';
import { mergePatientMonitoreoFromImported } from '../estado-actual-data.mjs';
import { mergeCensoPatientFields, mergeFieldClocks, compareFieldClock } from '../../patient-diagnosticos.mjs';

/** Set by applyLanPatientScalars when this device holds a newer censo key than the room. */
var censusRepushNeeded = false;
import { mergePatientRegistrationMeta } from '../../patient-registration-meta.mjs';
import { mergeTodoListsById } from '../../livesync-patient-ids.mjs';
import { clinicalSessionContext } from '../../clinical-session-context.mjs';
import {
  getClinicalScopeContextForEvaluate,
  isClinicalScopeReadyForPatientApply,
} from '../../clinical-access-runtime.mjs';
import { shouldEnforceTeamPatientMirror } from '../../clinical-privileges.mjs';
import { filterPatientEntriesForLanTeamScope } from '../../patient-team-scope.mjs';
import {
  filterLabHistorySetsForMobileReference,
  shouldApplyMobileLabHistoryWindow,
} from '../cloud-mobile/lab-history-window.mjs';
import { applyMedAdminToPatient, cloudSyncNowIso, CLOCKLESS_FLOOR_CLOCK } from '../cloud-sync/cloud-sync-clock.mjs';
import { reconcileLockedFields } from '../cloud-sync/sealed-fields.mjs';
import { applyNeumoStudiesToPatient } from '../cloud-sync/neumo-studies-sync.mjs';
import { cloudMedRecetaFingerprint, readMedRecetaFingerprintIndex } from '../cloud-sync/cloud-med-receta-index.mjs';

/** @type {{
 *   runtime?: object,
 *   renderPatientListLanSilent?: () => void,
 * }} */
let entryDeps = {};

function trimMobileLabHistorySets(sets) {
  if (!shouldApplyMobileLabHistoryWindow()) return sets;
  return filterLabHistorySetsForMobileReference(sets);
}

export function configurePatientEntries(deps) {
  if (deps && typeof deps === 'object') Object.assign(entryDeps, deps);
}

function lanRuntime() {
  const configured = entryDeps.runtime;
  if (configured && typeof configured.ensureUniquePatientName === 'function') {
    return configured;
  }
  return {
    findPatientByRegistro: function () {
      return null;
    },
    ensureUniquePatientName: function (name) {
      return name;
    },
    applyImportEntry: function () {
      return null;
    },
    getActiveId: function () {
      return null;
    },
    renderNoteForm: function () {},
    renderLabHistoryPanel: function () {},
    renderEstadoActualPanel: function () {},
  };
}

export function lanJsonEqual(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return a === b;
  }
}

/**
 * Default label used when SOME/lab/cloud admit a chart without a parsed name.
 * Must not LWW-overwrite a real name just because the placeholder got a newer clock.
 * @param {unknown} name
 */
export function isPlaceholderPatientName(name) {
  const n = String(name || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    // Strip the ensureUniquePatientName counter suffix — still a placeholder.
    .replace(/ ?\((\d+|COPIA)\)$/, '');
  if (!n) return true;
  return (
    n === 'PACIENTE SIN NOMBRE' ||
    n === 'SIN NOMBRE' ||
    n === 'PACIENTE' ||
    n === 'PACIENTE SIN NOMBRE.'
  );
}

/**
 * Prefer incoming non-empty scalars only when the remote patient clock is ahead.
 * Without clocks, keep local non-empty values (avoids cloud/LAN pulls rewriting cuarto/cama).
 * @param {Record<string, unknown>} existing
 * @param {Record<string, unknown>} incoming
 */
function incomingScalarsAreAuthoritative(existing, incoming) {
  var localAt = String((existing && existing.lanUpdatedAt) || '').trim();
  var remoteAt = String((incoming && incoming.lanUpdatedAt) || '').trim();
  if (!localAt && !remoteAt) return false;
  if (!localAt) return true;
  if (!remoteAt) return false;
  return remoteAt.localeCompare(localAt) >= 0;
}

/**
 * @param {unknown} incoming
 * @param {unknown} local
 * @param {boolean} takeIncoming
 */
function pickNombreMergeValue(incoming, local, takeIncoming) {
  const remoteName = incoming != null ? String(incoming) : '';
  const localName = local != null ? String(local) : '';
  const remotePlaceholder = isPlaceholderPatientName(remoteName);
  const localPlaceholder = isPlaceholderPatientName(localName);
  if (!remotePlaceholder && localPlaceholder) return remoteName;
  if (remotePlaceholder && !localPlaceholder) return localName;
  if (takeIncoming) {
    return remoteName.trim() !== '' ? remoteName : localName;
  }
  return localName.trim() !== '' ? localName : remoteName;
}

function assignLanScalarIfChanged(target, key, incoming, fallback, takeIncoming) {
  var next;
  if (key === 'nombre') {
    next = pickNombreMergeValue(incoming, fallback, takeIncoming);
  } else if (takeIncoming) {
    next = incoming != null && incoming !== '' ? incoming : fallback;
  } else {
    var localVal = target[key];
    if (localVal != null && String(localVal).trim() !== '') next = localVal;
    else next = incoming != null && incoming !== '' ? incoming : fallback;
  }
  if (String(target[key] || '') === String(next || '')) return false;
  target[key] = next;
  return true;
}

/**
 * A patient census op and its patient_team_assignment op can land in different
 * poll cycles. Once a poll's ops are applied the revision moves past them and
 * the server never resends them — so an entry dropped here for a patient we
 * don't know locally yet is gone for good, not just delayed. Let first-sighting
 * entries through unconditionally; scope still applies to already-known
 * patients, and prunePatientsOutsideVisibleScope (after a short grace window,
 * see patient-scope-prune.mjs) removes a first-sighting entry that turns out
 * to not be ours once the assignment data catches up.
 */
function filterIncomingPatientEntriesForScope(entries) {
  if (!isClinicalScopeReadyForPatientApply()) return entries || [];
  var user = clinicalSessionContext.user;
  if (!user?.user_id) return [];
  var known = new Set(
    getPatients().map(function (p) {
      return p && p.id;
    })
  );
  var unseen = (entries || []).filter(function (e) {
    return e && e.patient && !known.has(e.patient.id);
  });
  var seen = (entries || []).filter(function (e) {
    return e && e.patient && known.has(e.patient.id);
  });
  var scopedSeen = filterPatientEntriesForLanTeamScope(
    seen,
    user,
    getClinicalScopeContextForEvaluate(),
    clinicalSessionContext.guardiasMap
  );
  return unseen.concat(scopedSeen);
}

export function touchPatientLanUpdatedAt(patientId) {
  var p = getPatients().find(function (x) {
    return x && x.id === patientId;
  });
  if (p) p.lanUpdatedAt = cloudSyncNowIso();
}

function saveEntryTodosOnLocalPatient(localPatientId, entry) {
  if (!localPatientId || !entry) return false;
  var incoming = Array.isArray(entry.todos) ? entry.todos : [];
  if (!incoming.length) return false;
  var merged = mergeTodoListsById(storage.getTodos(localPatientId), incoming);
  if (lanJsonEqual(storage.getTodos(localPatientId), merged)) return false;
  storage.saveTodos(localPatientId, merged);
  return true;
}

// Guardia marks: null is a real value here (mark cleared), so take it as sent.
function applyLanGuardiaMarks(existing, p) {
  var changed = false;
  ['guardiaEsfuerzo', 'guardiaPronostico', 'guardiaNota'].forEach(function (key) {
    if (!Object.prototype.hasOwnProperty.call(p, key) || (existing[key] ?? null) === (p[key] ?? null)) return;
    existing[key] = p[key];
    changed = true;
  });
  return changed;
}

/** A per-key clock (set by Datos edits) beats the shared patient clock. */
function scalarKeyTakesIncoming(existing, p, key, takeIncoming) {
  var cmp = compareFieldClock(existing, p, key);
  return cmp == null ? takeIncoming : cmp === 1;
}

/** Phone taps (receivedAt / answeredAt) arrive in consultInfo. Merge by key: desktop-only keys stay; '' means cleared. */
function applyLanConsultInfo(existing, p) {
  var inc = p.consultInfo;
  if (!inc || typeof inc !== 'object') return false;
  var cur = existing.consultInfo || {};
  if (Object.keys(inc).every(function (k) { return cur[k] === inc[k]; })) return false;
  existing.consultInfo = Object.assign(cur, inc);
  return true;
}

/** Fields only the authoritative (incoming) side may overwrite. */
function applyLanIncomingOnlyFields(existing, p) {
  var changed = applyLanGuardiaMarks(existing, p);
  if (applyLanConsultInfo(existing, p)) changed = true;
  if (p.lanUpdatedAt && String(p.lanUpdatedAt) !== String(existing.lanUpdatedAt || '')) {
    existing.lanUpdatedAt = p.lanUpdatedAt;
    changed = true;
  }
  if (Array.isArray(p.interconsultServiceIds)) {
    var nextIc = p.interconsultServiceIds.slice();
    if (JSON.stringify(existing.interconsultServiceIds || []) !== JSON.stringify(nextIc)) {
      existing.interconsultServiceIds = nextIc;
      changed = true;
    }
  }
  return changed;
}

/** True when the room copy carries a placeholder name over a real name we hold. */
function roomNamePlaceholderOverRealName(existing, p) {
  return (
    Object.prototype.hasOwnProperty.call(p, 'nombre') &&
    isPlaceholderPatientName(p.nombre) &&
    !isPlaceholderPatientName(existing.nombre)
  );
}

function applyLanPatientScalars(existing, p) {
  var changed = false;
  var takeIncoming = incomingScalarsAreAuthoritative(existing, p);
  var scalarKeys = [
    'nombre', 'edad', 'sexo', 'area', 'servicio', 'sala', 'cuarto', 'cama', 'peso', 'talla', 'viaAcceso',
    'fiuxFecha', 'fimiFecha', 'registro',
  ];
  for (var sk = 0; sk < scalarKeys.length; sk += 1) {
    var key = scalarKeys[sk];
    if (assignLanScalarIfChanged(existing, key, p[key], existing[key], scalarKeyTakesIncoming(existing, p, key, takeIncoming))) changed = true;
  }
  if (takeIncoming && applyLanIncomingOnlyFields(existing, p)) changed = true;
  if (takeIncoming && roomNamePlaceholderOverRealName(existing, p)) {
    // A device that only knew this patient by id pushed its blob with a newer clock. The
    // name stays ours (see pickNombreMergeValue); re-push with a fresh clock or every
    // other device keeps the placeholder.
    existing.lanUpdatedAt = cloudSyncNowIso();
    censusRepushNeeded = true;
    changed = true;
  }
  var censoBefore = JSON.stringify(existing);
  mergeCensoPatientFields(existing, p, { keepLocalWhenPresent: !takeIncoming });
  var clocks = mergeFieldClocks(existing, p);
  if (clocks.localNewer) {
    // Our key beat the peer's blob (or our push lost the blob LWW) — re-push the
    // merged blob with a fresh blob clock so the room converges on it.
    existing.lanUpdatedAt = cloudSyncNowIso();
    censusRepushNeeded = true;
  }
  if (JSON.stringify(existing) !== censoBefore) changed = true;
  const regBefore = existing.registeredByUserId;
  mergePatientRegistrationMeta(existing, p);
  if (existing.registeredByUserId !== regBefore) changed = true;
  if (p.fromLab && !existing.fromLab) {
    existing.fromLab = true;
    changed = true;
  }
  return changed;
}

/** LWW picks the doc; `anteriores` are unioned so a partial or older payload never erases them. */
function mergeIncomingDoc(local, incoming) {
  var incomingWins = incomingDocWinsLww(local, incoming);
  return withMergedAnteriores(incomingWins ? incoming : local, incomingWins ? local : incoming);
}

function applyLanPatientCharts(existing, entry) {
  var changed = false;
  // A partial ops-fold entry (e.g. only `fields` touched this poll) omits
  // `note`/`indicaciones` entirely — must not read back as "chart cleared"
  // for a patient whose real note just wasn't part of this batch.
  if (Object.prototype.hasOwnProperty.call(entry, 'note')) {
    var nextNote = mergeIncomingDoc(getNotes()[existing.id], entry.note || {});
    if (!lanJsonEqual(getNotes()[existing.id], nextNote)) {
      getNotes()[existing.id] = nextNote;
      changed = true;
    }
  }
  if (Object.prototype.hasOwnProperty.call(entry, 'indicaciones')) {
    var nextInd = mergeIncomingDoc(getIndicaciones()[existing.id], entry.indicaciones || {});
    if (!lanJsonEqual(getIndicaciones()[existing.id], nextInd)) {
      getIndicaciones()[existing.id] = nextInd;
      changed = true;
    }
  }
  if (mergeLabSetsIntoLocalPatient(existing.id, entry.labHistory)) changed = true;
  return applyLanPatientMedArtifacts(existing, entry) || changed;
}

/** Merge incoming lab sets into a local patient's history (never drops local sets). True when it changed. */
function mergeLabSetsIntoLocalPatient(patientId, labHistory) {
  var nextLabs = trimMobileLabHistorySets(Array.isArray(labHistory) ? labHistory : []);
  var mergedLabs = trimMobileLabHistorySets(
    mergeLabHistorySets(getLabHistory()[patientId] || [], nextLabs)
  );
  reparseLabSetsFromSome(mergedLabs);
  if (lanJsonEqual(getLabHistory()[patientId], mergedLabs)) return false;
  getLabHistory()[patientId] = mergedLabs;
  bumpLabHistoryRevision(patientId);
  return true;
}

/** patientId -> lab sets that arrived before their patient row. In memory; only the ids persist (below). */
var orphanLabSets = new Map();

/**
 * Ids (no lab content) of patients whose held sets are not merged yet, kept across restarts.
 * A row that lands for one of them after a restart finds no held sets: the room never resends
 * those ops, so ask for one whole-room pull (revision 0), which carries every lab set again.
 */
var ORPHAN_LAB_IDS_KEY = 'rpc-cloud-orphan-lab-patient-ids';
var ORPHAN_LAB_IDS_MAX = 200;

function readOrphanLabIds() {
  try {
    var list = JSON.parse(globalThis.localStorage.getItem(ORPHAN_LAB_IDS_KEY) || '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

function writeOrphanLabIds(ids) {
  try {
    if (ids.length) globalThis.localStorage.setItem(ORPHAN_LAB_IDS_KEY, JSON.stringify(ids.slice(-ORPHAN_LAB_IDS_MAX)));
    else globalThis.localStorage.removeItem(ORPHAN_LAB_IDS_KEY);
  } catch {
    /* no storage: in-memory hold only, as before */
  }
}

function requestWholeRoomLabRepull() {
  void import('../cloud-sync/settings.mjs')
    .then(function (m) {
      m.setCloudSyncRevision(0);
    })
    .catch(function () {});
}

/** Test seam: the held sets, so a test with several simulated devices can swap them per device. */
export function orphanLabSetsForTests() {
  return orphanLabSets;
}

/** Fold held lab sets into the entry that finally carries their patient. */
function takeOrphanLabSets(entry) {
  var pid = String(entry.patient.id || '');
  var ids = readOrphanLabIds();
  var persisted = ids.indexOf(pid) >= 0;
  if (persisted) writeOrphanLabIds(ids.filter(function (x) { return x !== pid; }));
  var held = orphanLabSets.get(pid);
  if (!held) {
    if (persisted) requestWholeRoomLabRepull();
    return;
  }
  orphanLabSets.delete(pid);
  entry.labHistory = mergeLabHistorySets(held, Array.isArray(entry.labHistory) ? entry.labHistory : []);
}

/**
 * Lab sets that reached this device without their patient row — the row came in an
 * earlier pull, and Nube pushes a lab set as its own mutation right after it. Merge
 * them into the local patient; a set for a patient not here yet is skipped.
 * @param {Record<string, unknown[]>} labsByPatientId
 * @returns {number} patients whose lab history changed
 */
export function applyLanLabSetsToExistingPatients(labsByPatientId) {
  var changed = 0;
  Object.keys(labsByPatientId || {}).forEach(function (pid) {
    var local = getPatients().find(function (p) {
      return p && p.id === pid;
    });
    if (local) {
      if (mergeLabSetsIntoLocalPatient(local.id, labsByPatientId[pid])) changed += 1;
    } else if (pid && Array.isArray(labsByPatientId[pid]) && labsByPatientId[pid].length) {
      // The room never resends an op once the revision moves past it, so a set that beats
      // its patient row here is held until the row arrives (see takeOrphanLabSets).
      orphanLabSets.set(pid, mergeLabHistorySets(orphanLabSets.get(pid) || [], labsByPatientId[pid]));
      var ids = readOrphanLabIds();
      if (ids.indexOf(pid) < 0) writeOrphanLabIds(ids.concat(pid));
    }
  });
  if (changed) {
    persistClinicalState({ domains: ['patients'] });
    scheduleIdleClinicalPersist();
  }
  return changed;
}

/** Order-free content of an eventualidades store (entries, deletions, labsText), clock left out. */
function eventualidadesContentKey(store) {
  var s = store || {};
  var rows = (Array.isArray(s.entries) ? s.entries : []).map(function (e) {
    return JSON.stringify([e && e.id, e && e.at, e && e.text]);
  });
  return JSON.stringify([rows.sort(), Object.keys(s.deletedIds || {}).sort(), String(s.labsText || '').trim()]);
}

function applyLanPatientNested(existing, entry, p) {
  var changed = false;
  if (p.eventualidades && typeof p.eventualidades === 'object') {
    var mergedEv = mergeEventualidades(existing.eventualidades, p.eventualidades) || p.eventualidades;
    if (eventualidadesContentKey(mergedEv) !== eventualidadesContentKey(p.eventualidades)) {
      // We hold entries the room lacks (a same-time add lost the whole-blob LWW):
      // re-push the union with a fresh clock, or the other device never gets ours.
      mergedEv.updatedAt = new Date().toISOString();
      censusRepushNeeded = true;
    }
    if (!lanJsonEqual(existing.eventualidades, mergedEv)) {
      existing.eventualidades = mergedEv;
      changed = true;
    }
  }
  if (applyLanPatientCharts(existing, entry)) changed = true;
  var monBefore = JSON.stringify(existing);
  mergePatientMonitoreoFromImported(existing, withSupersededMonitoreoRows(p));
  if (monitoreoAddsToIncoming(existing.monitoreo, p.monitoreo) && shouldRepushMonitoreo(existing.id, existing.monitoreo, p.monitoreo)) {
    // Same as eventualidades: the room's monitoreo is a whole-blob LWW, so a same-time
    // edit on this device lost there — re-push the merged blob with a fresh clock.
    existing.monitoreo.estadoClinicoUpdatedAt = new Date().toISOString();
    censusRepushNeeded = true;
  }
  if (JSON.stringify(existing) !== monBefore) changed = true;
  // R+ Neumo studies: union by id, never drop a local one; re-push when we hold studies the room lacks.
  var neumo = applyNeumoStudiesToPatient(existing, p.neumoStudies);
  if (neumo.changed) changed = true;
  if (neumo.repush) censusRepushNeeded = true;
  // Meds grid marks: merge per mark, never clear ours; re-push when we hold marks the room lacks.
  var marks = applyMedAdminToPatient(existing, p.medAdmin, p.medAdminSuperseded, cloudSyncNowIso(), function (mine, theirs) {
    return shouldRepushMonitoreo(existing.id + '/medAdmin', mine, theirs);
  });
  if (marks.changed) changed = true;
  if (marks.repush) censusRepushNeeded = true;
  return changed;
}

/** @param {Record<string, unknown>} mine @param {Record<string, unknown>} theirs */
function ecHasExtra(mine, theirs) {
  return Object.keys(mine).some(function (k) {
    return String(mine[k] || '').trim() !== '' && String(mine[k]) !== String(theirs[k] || '');
  });
}

/** @param {Record<string, string[]>} mine @param {Record<string, string[]>} theirs */
function manualMedsHaveExtra(mine, theirs) {
  return Object.keys(mine).some(function (cat) {
    var have = Array.isArray(theirs[cat]) ? theirs[cat] : [];
    return (mine[cat] || []).some(function (x) { return have.indexOf(x) < 0; });
  });
}

/**
 * Rows from monitoreo blobs the same pull saw and the Worker then overwrote (see
 * foldEntryField): merged in, but `p.monitoreo` stays the room's copy, so the
 * re-push check below still sees what the room lacks.
 */
function withSupersededMonitoreoRows(p) {
  var lost = p.monitoreoSupersededRows;
  if (!Array.isArray(lost) || !p.monitoreo || typeof p.monitoreo !== 'object') return p;
  var room = p.monitoreo;
  var historial = (Array.isArray(room.historial) ? room.historial : []).concat(lost);
  return Object.assign({}, p, { monitoreo: Object.assign({}, room, { historial: historial }) });
}

/** patientId → { key: content (ours + room's, clocks left out), tries } of the last monitoreo re-push. */
var monitoreoRepushKeys = new Map();
var MONITOREO_REPUSH_MAX = 3;

function monitoreoContentKey(mon) {
  return JSON.stringify(Object.assign({}, mon, { estadoClinicoUpdatedAt: undefined }));
}

/**
 * Up to MONITOREO_REPUSH_MAX re-pushes per (our content, room content): a re-push can
 * lose a tie or another race too. When the room never absorbs our extras (its copy
 * stays the same after our push), a fresh clock on every pull only loops: new "now"
 * each cycle, same rejection. A new local edit or a changed room copy re-arms it.
 */
function shouldRepushMonitoreo(patientId, mine, theirs) {
  var key = monitoreoContentKey(mine) + '|' + monitoreoContentKey(theirs);
  var last = monitoreoRepushKeys.get(patientId);
  var tries = last && last.key === key ? last.tries + 1 : 1;
  if (tries > MONITOREO_REPUSH_MAX) return false;
  monitoreoRepushKeys.set(patientId, { key: key, tries: tries });
  return true;
}

/** Row id + its clock: a row the room has at an older edit still counts as missing. */
function monitoreoRowKey(r) {
  return String(r.id) + '|' + String(r.savedAt || r.recordedAt || '');
}

/** True when the merged local monitoreo holds content the incoming room copy lacks. */
function monitoreoAddsToIncoming(merged, incoming) {
  if (!merged || !incoming || typeof incoming !== 'object') return false;
  if (ecHasExtra(merged.estadoClinico || {}, incoming.estadoClinico || {})) return true;
  if (manualMedsHaveExtra(merged.manualMeds || {}, incoming.manualMeds || {})) return true;
  var roomRows = new Set((incoming.historial || []).filter(Boolean).map(monitoreoRowKey));
  return (merged.historial || []).some(function (r) {
    return r && r.id && !roomRows.has(monitoreoRowKey(r));
  });
}

var ARTIFACT_STORES = {
  medReceta: getMedRecetaByPatient,
  medPharmProfile: getMedPharmProfileByPatient,
  vpo: getVpoByPatient,
  listadoProblemas: getListadoProblemas,
};

function applyLanPatientMedArtifacts(existing, entry) {
  var changed = false;
  Object.keys(ARTIFACT_STORES).forEach(function (field) {
    if (applyLanArtifactField(existing, entry, field)) changed = true;
  });
  return changed;
}

/** Fingerprint as the push sends it: the perfil paste draft never leaves this device. */
function artifactFingerprint(value, field) {
  if (field === 'medPharmProfile' && value && value.draftPaste !== undefined) {
    value = Object.assign({}, value);
    delete value.draftPaste;
  }
  return cloudMedRecetaFingerprint(value, field);
}

/** True when the local doc holds content this device has not sent yet (fingerprint index). */
function localDiffersFromSynced(patientId, field, local) {
  var synced = readMedRecetaFingerprintIndex()['entries/' + patientId + '/' + field];
  return !!synced && artifactFingerprint(local, field) !== synced;
}

/**
 * Who wins between a local doc and the room copy (medReceta, VPO, listado, perfil).
 * - Local has `editedAt` (a person's edit time here): compare it with the room's op clock.
 *   A fixed client pushes with its `editedAt`, an 8.6.2 client with the push time, so both
 *   compare on time. Room newer → room wins; room same or older → keep local (our echo, or
 *   a doc edited before a restore). With no room clock (not a Nube pull), the incoming doc's
 *   own `editedAt`: same stamp with other content is an 8.6.2 edit on top of ours, so it wins.
 * - Local has no `editedAt`: no person edited it here since the clock shipped (an old or
 *   restored copy). The room copy wins, as the Worker does with its floor-clock push.
 * @returns {boolean} true = keep the local doc
 */
function keepLocalArtifact(local, incoming, roomAt) {
  var mine = String(local.editedAt || '');
  if (!mine) return false;
  if (roomAt) return roomAt <= mine;
  var theirs = String((incoming && incoming.editedAt) || '');
  return !!theirs && theirs < mine;
}

/** A local edit not yet in the room was replaced by a newer room copy: leave a trace. */
function traceReplacedLocalEdit(patientId, field, local, roomAt) {
  var detail = { path: 'entries/' + patientId + '/' + field, localEditedAt: local.editedAt || '', roomAt: roomAt || '' };
  console.warn('[nube] edición local reemplazada por una copia más nueva de la sala', detail);
  void import('../cloud-sync/cloud-sync-diagnostics.mjs')
    .then(function (m) {
      m.recordCloudSyncTrace('artifact-local-edit-replaced', detail);
    })
    .catch(function () {});
}

function applyLanArtifactField(existing, entry, field) {
  // A cloud entry without the key (partial fold, or an older peer) must not wipe the local copy.
  if (!Object.prototype.hasOwnProperty.call(entry, field)) return false;
  var store = ARTIFACT_STORES[field]();
  var local = store[existing.id];
  var incoming = entry[field] || null;
  if (lanJsonEqual(local || null, incoming)) return false;
  // A person's edit since the last persist gets its clock before it is compared.
  if (local) stampArtifactEditClocks(existing.id);
  var roomAt = String((entry.roomClocks && entry.roomClocks[field]) || '');
  if (local && keepLocalArtifact(local, incoming, roomAt)) {
    censusRepushNeeded = true;
    return false;
  }
  if (local && localDiffersFromSynced(existing.id, field, local)) {
    traceReplacedLocalEdit(existing.id, field, local, roomAt);
  }
  if (incoming) store[existing.id] = incoming;
  else delete store[existing.id];
  noteArtifactBaseline(field, existing.id, incoming);
  return true;
}

function repushWithFreshClock(patient) {
  patient.lanUpdatedAt = cloudSyncNowIso();
  censusRepushNeeded = true;
}

/**
 * Census blob of one entry: the values this computer could not open first, then the normal merge,
 * and only then the fresh clock of a repair, so a repair never sends an older bed over the room's.
 * @param {boolean} [lockedOnly] skip the normal merge unless the room lost a value
 */
function applyLanPatientCensus(existing, entry, lockedOnly) {
  var locked = reconcileLockedFields(existing, entry.roomFields, entry.roomId);
  if (locked.resend) censusRepushNeeded = true;
  if (lockedOnly && !locked.lost) return locked.changed;
  var changed = applyLanPatientScalars(existing, entry.patient);
  if (locked.lost) repushWithFreshClock(existing);
  return changed || locked.changed || locked.lost;
}

/** Whole-room read (cloud-sync/sealed-fields.mjs): chart number and diagnoses of patients already held here. */
export function reconcileLockedFieldsOfLocalPatients(entries) {
  var changed = false;
  (entries || []).forEach(function (entry) {
    var existing = entry && entry.patient && findExistingPatient(entry);
    if (!existing) return;
    if (applyLanPatientCensus(existing, entry, true)) changed = true;
  });
  if (changed) persistClinicalState({ domains: ['patients'] });
  flushCensusRepush();
}

function applyLanPatientEntryToExisting(existing, entry, opts) {
  if (!existing || !entry || !entry.patient) return false;
  var p = entry.patient;
  var changed = applyLanPatientCensus(existing, entry);
  if (applyLanPatientNested(existing, entry, p)) changed = true;
  if (!opts.skipTodos && saveEntryTodosOnLocalPatient(existing.id, entry)) changed = true;
  return changed;
}

function findExistingPatient(entry) {
  var reg = String(entry.patient.registro || '').trim();
  var existing = reg ? lanRuntime().findPatientByRegistro(reg) : null;
  if (!existing && entry.patient.id) {
    existing = getPatients().find(function (p) {
      return p && p.id === entry.patient.id;
    });
  }
  return existing;
}

function seedNewPatientArtifacts(remoteId, entry) {
  getNotes()[remoteId] = entry.note || {};
  getIndicaciones()[remoteId] = entry.indicaciones || {};
  var labs = trimMobileLabHistorySets(
    Array.isArray(entry.labHistory) ? entry.labHistory : []
  );
  reparseLabSetsFromSome(labs);
  getLabHistory()[remoteId] = labs;
  if (labs.length) bumpLabHistoryRevision(remoteId);
  if (Object.prototype.hasOwnProperty.call(entry, 'medReceta') && entry.medReceta) {
    getMedRecetaByPatient()[remoteId] = entry.medReceta;
  }
  if (Object.prototype.hasOwnProperty.call(entry, 'medPharmProfile') && entry.medPharmProfile) {
    getMedPharmProfileByPatient()[remoteId] = entry.medPharmProfile;
  }
  if (entry.vpo) getVpoByPatient()[remoteId] = entry.vpo;
  noteArtifactBaselines(remoteId);
}

/** Docs that came from the room are not local edits: no `editedAt` stamp for them. */
function noteArtifactBaselines(patientId) {
  EDIT_CLOCK_FIELDS.forEach(function (field) {
    noteArtifactBaseline(field, patientId, ARTIFACT_STORES[field]()[patientId]);
  });
}

function attachOptionalPatientFields(newPat, patient) {
  if (patient.eventualidades && typeof patient.eventualidades === 'object') {
    newPat.eventualidades = patient.eventualidades;
  }
  if (patient.neumoStudies) applyNeumoStudiesToPatient(newPat, patient.neumoStudies);
  if (applyMedAdminToPatient(newPat, patient.medAdmin, patient.medAdminSuperseded, cloudSyncNowIso()).repush) censusRepushNeeded = true;
}

/**
 * An entry that carried no census data (a note or lab op reached us before the fields)
 * must not claim a fresh clock: this shell would then push its blank blob over the real one.
 */
function newShellClock(p) {
  if (p.lanUpdatedAt) return p.lanUpdatedAt;
  return isPlaceholderPatientName(p.nombre) ? CLOCKLESS_FLOOR_CLOCK : cloudSyncNowIso();
}

function createNewPatientShell(entry) {
  var remoteId = String(entry.patient.id || '').trim();
  var p = entry.patient;
  var newPat = {
    id: remoteId,
    nombre: lanRuntime().ensureUniquePatientName(p.nombre || 'PACIENTE SIN NOMBRE'),
    area: p.area || '',
    servicio: p.servicio || '',
    cuarto: p.cuarto || '',
    cama: p.cama || '',
    peso: p.peso || '',
    talla: p.talla || '',
    viaAcceso: p.viaAcceso || '',
    edad: p.edad || '',
    sexo: p.sexo || 'F',
    registro: p.registro || '',
    fromLab: !!p.fromLab,
    lanUpdatedAt: newShellClock(p),
    interconsultServiceIds: Array.isArray(p.interconsultServiceIds) ? p.interconsultServiceIds.slice() : [],
  };
  if (p.consultInfo && typeof p.consultInfo === 'object') newPat.consultInfo = Object.assign({}, p.consultInfo);
  mergePatientMonitoreoFromImported(newPat, p);
  mergeCensoPatientFields(newPat, p);
  mergeFieldClocks(newPat, p);
  mergePatientRegistrationMeta(newPat, p);
  attachOptionalPatientFields(newPat, p);
  reconcileLockedFields(newPat, entry.roomFields, entry.roomId);
  getPatients().unshift(newPat);
  seedNewPatientArtifacts(remoteId, entry);
  return remoteId;
}

function addLanPatientFromEntry(entry, opts) {
  var remoteId = String(entry.patient.id || '').trim();
  var idTaken =
    remoteId &&
    getPatients().some(function (p) {
      return p && p.id === remoteId;
    });
  var newId;
  if (remoteId && !idTaken) {
    newId = createNewPatientShell(entry);
  } else {
    newId = lanRuntime().applyImportEntry(entry, 'duplicate', null);
  }
  if (entry.listadoProblemas && newId) getListadoProblemas()[newId] = entry.listadoProblemas;
  if (newId) noteArtifactBaselines(newId);
  if (!opts.skipTodos) saveEntryTodosOnLocalPatient(newId, entry);
  return true;
}

function refreshLanPatientUiAfterApply() {
  if (typeof entryDeps.renderPatientListLanSilent === 'function') {
    entryDeps.renderPatientListLanSilent();
  }
}

function flushCensusRepush() {
  if (!censusRepushNeeded) return;
  censusRepushNeeded = false;
  // Dynamic: mutate-bridge pulls the whole cloud stack; LAN-only apply never needs it.
  void import('../cloud-sync/mutate-bridge.mjs')
    .then(function (m) {
      m.scheduleCloudSyncPush();
    })
    .catch(function () {});
}

export function applyLanPatientEntries(entries, opts) {
  opts = opts || {};
  if (!entries || !entries.length) return { added: 0, updated: 0 };
  var scopedEntries = opts.skipTeamScopeFilter
    ? entries
    : filterIncomingPatientEntriesForScope(entries);
  if (!scopedEntries.length) return { added: 0, updated: 0 };
  var added = 0;
  var updated = 0;
  for (var i = 0; i < scopedEntries.length; i += 1) {
    var entry = scopedEntries[i];
    if (!entry || !entry.patient) continue;
    takeOrphanLabSets(entry);
    var existing = findExistingPatient(entry);
    if (existing) {
      if (applyLanPatientEntryToExisting(existing, entry, opts)) updated += 1;
    } else if (addLanPatientFromEntry(entry, opts)) {
      added += 1;
    }
  }
  if (added || updated) {
    persistClinicalState({ domains: ['patients'] });
    scheduleIdleClinicalPersist();
    if (!shouldEnforceTeamPatientMirror()) {
      refreshLanPatientUiAfterApply();
    }
  }
  flushCensusRepush();
  return { added: added, updated: updated };
}
