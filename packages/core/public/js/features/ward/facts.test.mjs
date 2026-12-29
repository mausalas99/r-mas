import test from 'node:test';
import assert from 'node:assert/strict';
import { setLabHistory, setPatients, setMedRecetaByPatient } from '../../app-state.mjs';
import { registerExpedienteRuntime } from '../expediente/expediente-runtime.mjs';
import { splitResLabsByTipo } from '../../cultivo-block-core.mjs';
import { procesarLabs } from '../../labs.js';
import {
  KEYS, labSets, dayOf, today, daysBetween, value, latest, isOut,
  antibioticsOf, antibiotics, cultures, maxTempByDay, diagnoses, stay,
} from './facts.mjs';

const URO = `Expediente:\t0000005-5\tSolicitud:\t2605050805
Nombre:\tPACIENTE DE PRUEBA SIETE\tFecha Registro:\t05/05/2026 06:16:18 p. m.
BACTERIOLOGIA
UROCULTIVO POR SONDA
PRODUCTO\t
*
MICROORGANISMO\t
*
Pseudomonas aeruginosa
COMENTARIO:\t
*
SE DETECTO CARBAPENEMASA. (METODO DE INACTIVACION DE DISCO)
CUENTA DE KASS\t
*
50,000 UFC/mL
ANTIBIOGRAMA\t
*
IMIPENEM
>4\tR
*
PIP/TAZO
<=16\tS
*`;

const set = (id, fecha, hora, pb, extra) => ({ id, fecha, hora, parsedBySection: pb, ...extra });
const NOW = new Date(2026, 4, 10, 12, 0);

function seed() {
  const sets = [
    set('b', '07/05/2026', '08:00', { ESC: { K: 3.2, Na: '141' }, QS: { Cr: '2.4*' }, BH: { Hb: 9.1, Leu: 15.2, Plt: 90 } }),
    set('a', '05/05/2026', '06:00', { ESC: { K: 4.1, Na: 138 }, QS: { Cr: 1.1 }, BH: { Hb: 12.5 } }),
    set('x', 'Anterior', '', { QS: { Cr: 5 } }),
    set('u', '05/05/2026', '18:16', {}, { resLabs: procesarLabs(URO).resLabs, sourceText: URO }),
  ];
  setLabHistory({ p1: sets });
  setPatients([{ id: 'p1', nombre: 'DEMO UNO' }, { id: 'p2', nombre: 'DEMO DOS' }]);
  registerExpedienteRuntime({
    ensureParsedLabHistory: (pid) => (pid === 'p1' ? sets : []),
    splitResLabsByTipo,
    buildLabSetDateLine: (s) => s.fecha,
  });
}

test('dates and days', () => {
  assert.equal(daysBetween('2026-05-05', '2026-05-10'), 5);
  assert.equal(daysBetween('2026-05-10', '2026-05-05'), -5);
  assert.equal(today(NOW), '2026-05-10');
  assert.equal(dayOf({ fecha: 'Anterior' }), null);
  assert.equal(dayOf({ fecha: '07/05/2026', hora: '08:00' }), '2026-05-07');
  assert.equal(KEYS.length, 6);
});

test('lab sets oldest first, values, latest, isOut', () => {
  seed();
  const sets = labSets('p1');
  assert.deepEqual(sets.map((s) => s.id), ['a', 'u', 'b']); // «Anterior» left out
  assert.equal(value(sets[2], 'Cr'), 2.4);
  assert.equal(value(sets[0], 'Leu'), null);
  assert.deepEqual(latest('p1', 'K'), { value: 3.2, day: '2026-05-07' });
  assert.deepEqual(latest('p1', 'Hb'), { value: 9.1, day: '2026-05-07' });
  assert.equal(latest('nobody', 'K'), null);
  assert.equal(isOut(sets[2], 'K'), true); // 3.2 < 3.5
  assert.equal(isOut(sets[0], 'K'), false);
  assert.equal(isOut(sets[2], 'Cr'), true);
  assert.equal(isOut(sets[0], 'Leu'), false); // no value
});

test('antibiotics: medication list first, Estado actual line as fallback', () => {
  const block = { fechaActualizacion: '08/05/2026', items: [
    { nombreRaw: 'MEROPENEM 1 g', dosisRaw: '1 g', frecuenciaRaw: 'c/8h', viaRaw: 'IV', diaTratamiento: 3 },
    { nombreRaw: 'PARACETAMOL 1 g', dosisRaw: '1 g', frecuenciaRaw: 'c/8h', viaRaw: 'IV' },
    { nombreRaw: 'VANCOMICINA 1 g', dosisRaw: '1 g', frecuenciaRaw: 'c/12h', viaRaw: 'IV', diaTratamiento: 1, suspendido: true },
  ] };
  const a = antibioticsOf({}, block, NOW);
  assert.equal(a.length, 1);
  assert.equal(a[0].name, 'MEROPENEM');
  assert.equal(a[0].day, 5); // day 3 on 08/05 -> day 5 on 10/05
  assert.equal(a[0].from, '2026-05-06');
  const p = { monitoreo: { estadoClinico: { abx: 'Cefepime 1 g IV c/8h (día 2)' } } };
  const b = antibioticsOf(p, null, NOW);
  assert.equal(b[0].name, 'Cefepime');
  assert.equal(b[0].day, 2);
  assert.deepEqual(antibioticsOf({}, null, NOW), []);
  setMedRecetaByPatient({ p1: block });
  assert.equal(antibiotics({ id: 'p1' }).length, 1);
  assert.deepEqual(antibiotics(null), []);
});

test('cultures: germ, resistance, sensitivity, state', () => {
  seed();
  const c = cultures('p1');
  assert.equal(c.length, 1);
  assert.equal(c[0].organism.toUpperCase(), 'PSEUDOMONAS AERUGINOSA');
  assert.equal(c[0].state, 'final');
  assert.match(c[0].resistance, /Carb-R/i);
  assert.deepEqual(c[0].sensitivity.map((s) => s.result).sort(), ['R', 'S']);
  assert.equal(c[0].day, '2026-05-05');
  assert.deepEqual(cultures('p2'), []);
});

test('temperature, diagnoses, stay', () => {
  seed();
  const p = { id: 'p1', monitoreo: { historial: [
    { id: '1', recordedAt: new Date(2026, 4, 9, 8).toISOString(), vitals: { temp: 37.1 } },
    { id: '2', recordedAt: new Date(2026, 4, 9, 20).toISOString(), vitals: { temp: 38.4 } },
    { id: '3', recordedAt: new Date(2026, 4, 9, 22).toISOString(), deleted: true },
  ] }, diagnosticosList: ['NEUMONIA', ' ', 'DM2'] };
  assert.deepEqual([...maxTempByDay(p)], [['2026-05-09', 38.4]]);
  assert.deepEqual(diagnoses(p), ['NEUMONIA', 'DM2']);
  assert.deepEqual(diagnoses({ diagnosticosText: '1. A + B' }), ['A', 'B']);
  assert.deepEqual(stay({ ...p, fimiFecha: '2026-05-01' }, 'p1', NOW), { from: '2026-05-01', days: 10, exact: true });
  assert.deepEqual(stay(p, 'p1', NOW), { from: '2026-05-05', days: 6, exact: false });
  assert.equal(stay({}, 'nobody', NOW), null);
});

test('a carrier fluid and local creams are not antibiotic treatment', () => {
  const items = [
    { nombreRaw: 'HARTMANN SOL INY 1000 ML', dosisRaw: 'PARA TRIMETOPRIMA', viaRaw: 'IV' },
    { nombreRaw: 'ISOCONAZOL CREMA', viaRaw: 'TÓPICA' },
    { nombreRaw: 'MEROPENEM 1 G', viaRaw: 'IV', diaTratamiento: 3 },
  ];
  assert.deepEqual(antibioticsOf({}, { items }).map((a) => a.name), ['MEROPENEM']);
});
