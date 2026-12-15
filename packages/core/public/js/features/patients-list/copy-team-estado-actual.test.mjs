import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setMedRecetaByPatient } from '../../app-state.mjs';
import { hydrateClinicalReadModel } from '../../clinical-read-model.mjs';
import { registerEstadoActualPanelRuntime } from '../estado-actual-panel-runtime.mjs';
import { buildTeamEstadoActualCopyText, copyTeamEstadoActualForToday } from './copy-team-estado-actual.mjs';

function dmy(daysAgo) {
  var d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return [d.getDate(), d.getMonth() + 1, d.getFullYear()].map((n) => String(n).padStart(2, '0')).join('/');
}

test('⌘⇧C: cada fijado usa su propia receta, no la del paciente abierto', () => {
  hydrateClinicalReadModel({ patients: [
    { id: 'abierto', nombre: 'PRUEBA ABIERTA', pinned: false },
    {
      id: 'fijado',
      nombre: 'PRUEBA FIJADA',
      pinned: true,
      monitoreo: { estadoClinico: { abx: 'ERTAPENEM 1 G DIA 19' }, confirmado: { abx: true } },
    },
  ] });
  setMedRecetaByPatient({
    abierto: { fechaActualizacion: dmy(11), items: [] },
    fijado: { fechaActualizacion: dmy(0), items: [] },
  });
  registerEstadoActualPanelRuntime({ getActiveId: () => 'abierto' });

  var { text } = buildTeamEstadoActualCopyText();

  assert.match(text, /DIA 19\b/);
});

test('⌘⇧C: solo copia fijados dentro del filtro activo', () => {
  var patients = [
    { id: 'a', nombre: 'PRUEBA DENTRO', pinned: true },
    { id: 'b', nombre: 'PRUEBA FUERA', pinned: true },
  ];
  hydrateClinicalReadModel({ patients });
  var all = buildTeamEstadoActualCopyText();
  var scoped = buildTeamEstadoActualCopyText([patients[0]]);
  assert.equal(all.patientCount, 2);
  assert.equal(scoped.patientCount, 1);
  assert.doesNotMatch(scoped.text, /FUERA/);
});

test('⌘⇧C: avisa qué pacientes tienen huecos', async () => {
  hydrateClinicalReadModel({ patients: [
    { id: 'h', nombre: 'PRUEBA HUECOS', pinned: true, monitoreo: { estadoClinico: {} } },
  ] });
  var toast = [];
  registerEstadoActualPanelRuntime({ copyToClipboardSafe: async () => true, getActiveId: () => 'h' });

  await copyTeamEstadoActualForToday((msg, type) => { toast = [msg, type]; });

  assert.match(toast[0], /Faltan datos en: PRUEBA HUECOS/i);
  assert.equal(toast[1], 'warn');
});
