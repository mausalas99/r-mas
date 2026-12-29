import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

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

const ward = await loadJsx(import.meta.url, `
  import { setPatients, setLabHistory, setMedRecetaByPatient } from '../../app-state.mjs';
  import { registerExpedienteRuntime } from '../expediente/expediente-runtime.mjs';
  import { splitResLabsByTipo } from '../../cultivo-block-core.mjs';
  import { procesarLabs } from '../../labs.js';
  import Infecciones, { Germs } from './infecciones.jsx';
  import * as facts from './facts.mjs';
  import Historia from './historia.jsx';
  const d = (n) => { const x = new Date(); x.setDate(x.getDate() - n); return String(x.getDate()).padStart(2, '0') + '/' + String(x.getMonth() + 1).padStart(2, '0') + '/' + x.getFullYear(); };
  const URO = ${JSON.stringify(URO)}.replace('05/05/2026', d(3));
  export function seed(busy) {
    const sets = busy ? [
      { id: 'a', fecha: d(4), hora: '06:00', parsedBySection: { QS: { Cr: 1.1 }, ESC: { K: 4.1 }, BH: { Leu: 9 } } },
      { id: 'b', fecha: d(1), hora: '06:00', parsedBySection: { QS: { Cr: 2.6 }, ESC: { K: 3.1 }, BH: { Leu: 16 } } },
      { id: 'u', fecha: d(3), hora: '18:00', parsedBySection: {}, resLabs: procesarLabs(URO).resLabs, sourceText: URO },
    ] : [];
    setLabHistory({ p1: sets });
    setPatients([
      { id: 'p1', nombre: 'DEMO UNO', cuarto: '3', cama: '12', fimiFecha: new Date(Date.now() - 6 * 864e5).toISOString().slice(0, 10), diagnosticosList: ['NEUMONIA'], monitoreo: { historial: [{ id: 't', recordedAt: new Date(Date.now() - 864e5).toISOString(), vitals: { temp: 38.5 } }] } },
      { id: 'p2', nombre: 'DEMO DOS', cuarto: '3', cama: '13' },
    ]);
    setMedRecetaByPatient(busy ? { p1: { items: [{ nombreRaw: 'MEROPENEM 1 g', dosisRaw: '1 g', frecuenciaRaw: 'c/8h', viaRaw: 'IV', diaTratamiento: 4 }] } } : {});
    registerExpedienteRuntime({ ensureParsedLabHistory: (pid) => (pid === 'p1' ? sets : []), splitResLabsByTipo, buildLabSetDateLine: (s) => s.fecha });
  }
  export const inf = () => renderToString(<Infecciones />);
  export const germs = () => renderToString(<Germs entries={getPatientsEntries()} />);
  const getPatientsEntries = () => ['p1', 'p2'].map((id) => ({ id, cultures: facts.cultures(id) }));
  export const hist = (id) => renderToString(<Historia patientId={id} />);
`);

globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }; // Historia reads the procedures

test('Infecciones: busy ward lists the patient with antibiotic and culture', () => {
  ward.seed(true);
  const html = ward.inf();
  assert.match(html, /DEMO UNO/);
  assert.match(html, /MEROPENEM/);
  assert.match(html, /Cultivo nuevo|Ver cultivos/);
  assert.match(html, /Urocultivo: Pseudomonas aeruginosa/);
  assert.ok(!/DEMO DOS/.test(html));
  assert.match(html, /Todos 1/);
});

test('Infecciones: germ tab counts isolates and states who it covers', () => {
  ward.seed(true);
  const html = ward.germs();
  assert.match(html, /Pseudomonas aeruginosa/);
  assert.match(html, /1 de 1/);
  assert.ok(!/ %/.test(html)); // fewer than 10 isolates: no percent
  assert.match(html, /los 2 pacientes que están en R\+ ahora; 1 con germen/);
  ward.seed(false);
  assert.match(ward.germs(), /Ningún paciente de R\+ tiene un cultivo con germen/);
});

test('Infecciones: empty ward says so', () => {
  ward.seed(false);
  assert.match(ward.inf(), /Ningún paciente tiene antibiótico/);
});

test('Historia: busy patient has the day table, door buttons and values', () => {
  ward.seed(true);
  const html = ward.hist('p1');
  assert.match(html, /DEMO UNO/);
  assert.match(html, /data-ward-page[ >]/); // Hoy: the door with an empty value
  assert.match(html, /data-ward-page="documentos"/);
  assert.match(html, /Copiar tabla/);
  assert.match(html, /Meropenem|MEROPENEM/);
  assert.match(html, /wp-val bad/); // Cr 2.6 and K 3.1 are out of range
  assert.match(html, /Pseudomonas aeruginosa/);
});

test('Historia: patient with no data shows the empty state; unknown patient does not crash', () => {
  ward.seed(false);
  assert.match(ward.hist('p2'), /todavía no tiene/);
  assert.match(ward.hist('nobody'), /todavía no tiene/);
});
