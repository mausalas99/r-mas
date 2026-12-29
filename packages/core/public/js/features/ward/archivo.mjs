/**
 * Archive of patients who left this computer's list (R+ desktop only).
 * kind 'archivo': small summary, kept in memory (loadDocs). kind 'expediente':
 * the full chart, read one at a time (readDocOnce), never with loadDocs.
 * Both use the id `${patientId}:${timestamp}`. Nothing here goes to Nube.
 */
import { loadDocs, docs, putDoc, removeDoc } from './store.mjs';

export const SALIDAS = ['Alta', 'Traslado', 'Defunción'];
export const WRONG = 'Registro equivocado';

/** Patients being saved right now: reconcile must not erase their record before the delete lands. */
var pending = new Set();

/** Registro as a match key: trimmed, no case. Empty never matches. */
export function regKey(registro) { return String(registro == null ? '' : registro).trim().toLowerCase(); }

var DEMO = /^demo-/;
export function isDemo(id) { return DEMO.test(String(id || '')); }

function clone(x) { return x === undefined ? null : JSON.parse(JSON.stringify(x)); }

/** Medicines of the receta as plain text, one per line. Stopped ones are left out. */
export function medsText(receta) {
  var items = receta && Array.isArray(receta.items) ? receta.items : [];
  return items
    .filter(function (it) { return it && !it.suspendido && String(it.nombreRaw || '').trim(); })
    .map(function (it) { return [it.nombreRaw, it.dosisRaw, it.viaRaw, it.frecuenciaRaw].map(function (s) { return String(s || '').trim(); }).filter(Boolean).join(' '); })
    .join('\n');
}

/**
 * Small summary of one patient.
 * @param {object} patient
 * @param {{ facts: object, receta?: object, salida: string, at: number, care: { area: string, team: string, by: string } }} c
 */
export function buildResumen(patient, c) {
  var f = c.facts;
  var id = String(patient.id);
  var lastLabs = {};
  f.KEYS.forEach(function (k) {
    var hit = f.latest(id, k[0]);
    if (hit) lastLabs[k[0]] = { value: hit.value, day: hit.day };
  });
  return {
    id: id + ':' + c.at,
    patientId: id,
    nombre: String(patient.nombre || ''),
    registro: String(patient.registro || '').trim(),
    sexo: String(patient.sexo || ''),
    edad: parseInt(patient.edad, 10) || null,
    area: c.care.area,
    team: c.care.team,
    by: c.care.by,
    salida: c.salida,
    at: c.at,
    day: f.today(new Date(c.at)),
    stay: f.stay(patient, id) || null,
    dx: f.diagnoses(patient),
    cultures: f.cultures(id).map(function (x) { return { type: x.type, day: x.day, state: x.state, organism: x.organism, resistance: x.resistance }; }),
    antibiotics: f.antibiotics(patient).map(function (a) { return { name: a.name, label: a.label, day: a.day, from: a.from }; }),
    meds: medsText(c.receta),
    lastLabs: lastLabs,
  };
}

/** Full chart of one patient. `state` holds the app maps by patient id. */
export function buildExpediente(patient, state) {
  var id = String(patient.id);
  var pick = function (map) { return clone(map && map[id]); };
  return {
    patient: clone(patient),
    notes: pick(state.notes),
    indicaciones: pick(state.indicaciones),
    labHistory: pick(state.labHistory),
    receta: pick(state.receta),
    problemas: pick(state.problemas),
    vpo: pick(state.vpo),
    todos: clone(state.todos),
    procedures: clone(state.procedures),
  };
}

/**
 * Saves summary + chart of each patient. Waits for the writes. Throws when one fails
 * (what was saved is removed again), so the caller never deletes unsaved data.
 * @returns {Promise<string[]>} ids saved; none for a wrong record or a demo patient
 */
export async function archivePatients(ids, salida, deps) {
  if (salida === WRONG) return [];
  var saved = [];
  var at = Date.now();
  var mine = ids.map(String).filter(function (id) { return !isDemo(id); });
  mine.forEach(function (id) { pending.add(id); });
  try {
    for (var i = 0; i < mine.length; i += 1) {
      var patient = deps.getPatient(mine[i]);
      if (!patient) continue;
      var resumen = buildResumen(patient, { facts: deps.facts, receta: deps.receta(mine[i]), salida: salida, at: at + i, care: deps.care(patient) });
      await putDoc('archivo', resumen.id, resumen);
      try {
        await putDoc('expediente', resumen.id, buildExpediente(patient, deps.state(mine[i])));
      } catch (err) {
        await removeDoc('archivo', resumen.id).catch(function () {});
        throw err;
      }
      saved.push(resumen.id);
    }
  } catch (err) {
    // Nothing is deleted after a failure, so no record may stay for the ones already saved.
    mine.forEach(function (id) { pending.delete(id); });
    for (var j = 0; j < saved.length; j += 1) {
      await removeDoc('archivo', saved[j]).catch(function () {});
      await removeDoc('expediente', saved[j]).catch(function () {});
    }
    throw err;
  }
  return saved;
}

/** The delete went through (or not): the ids are no longer in flight. */
export function archiveDone(ids) { ids.forEach(function (id) { pending.delete(String(id)); }); }

/** Summaries now in memory. Call loadArchivo() first. */
export function archivo() { return docs('archivo').map(function (r) { return r.body; }); }
export function loadArchivo() { return loadDocs('archivo'); }

/**
 * An undone delete brings the patient back: its record must go. Run when the app
 * shows patients and when the Memoria page opens.
 * @param {string[]} livePatientIds
 */
export async function reconcileArchivo(livePatientIds) {
  await loadArchivo();
  var live = new Set(livePatientIds.map(String));
  var gone = archivo().filter(function (r) { return live.has(r.patientId) && !pending.has(r.patientId); });
  for (var i = 0; i < gone.length; i += 1) {
    await removeDoc('archivo', gone[i].id);
    await removeDoc('expediente', gone[i].id);
  }
  return gone.length;
}

/** Earlier stays of this registro, newest first. Never the same patient id. */
export function previosDe(records, registro, patientId) {
  var key = regKey(registro);
  if (!key) return [];
  return records
    .filter(function (r) { return regKey(r.registro) === key && r.patientId !== String(patientId); })
    .sort(function (a, b) { return b.at - a.at; });
}
