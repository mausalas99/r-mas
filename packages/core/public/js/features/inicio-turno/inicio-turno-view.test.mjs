import test from 'node:test';
import assert from 'node:assert/strict';
import { loadJsx } from '../preact-view-test-helpers.mjs';

const rows = [
  { id: 'p1', name: 'Ana Pérez', ageLabel: '54 a', stayLabel: 'D3', reasonText: 'Hipotensión', alteredText: 'TA 80/50', urgency: 'vencido', sinceLabel: '2 h', action: { tone: 'primary', label: 'Abrir' }, bedLabel: 'Cama 4' },
  { id: 'p2', name: 'Luis & Co', ageLabel: '', stayLabel: 'D1', reasonText: 'Labs pendientes', alteredText: '', urgency: 'en_espera', sinceLabel: '30 min', action: { tone: 'secondary', label: 'Ver' }, bedLabel: 'Cama 5' },
  { id: 'p3', name: 'Rosa', ageLabel: '70 a', stayLabel: '', reasonText: 'Hereda', alteredText: '', urgency: 'curso', sinceLabel: '1 h', action: { tone: 'secondary', label: 'Ver' }, bedLabel: 'Cama 6' },
];
const base = {
  context: 'lun · 07:02 · R2 Mau', total: 3,
  heredas: { open: 1, overdue: 1 }, signos: { receivedToday: 2, total: 3, percent: 67 }, ingresos: { admittedToday: 2, incompleteChart: 0 },
  lo: { rows, remainingCount: 1, totalCount: 3 },
  zones: [{ id: 'a', label: 'Piso A', count: 2 }, { id: 'b', label: 'Piso B', count: 1 }],
  initialZones: ['b'],
  onZonesChange() {}, onClose() {}, onOpenPatient() {}, onOpenLab() {}, onOpenInterconsulta() {},
};

const mod = await loadJsx(import.meta.url, `import { InicioTurnoBody } from './inicio-turno-view.jsx';
  export const html = (p) => renderToString(<InicioTurnoBody {...p} />);`);
const has = (html, list) => { for (const text of list) assert.ok(html.includes(text), text); };

test('Inicio de turno shows the counts, the rows and the zones', () => {
  has(mod.html(base), [
    'lun · 07:02 · R2 Mau', 'Censo completo', 'Recibir 3 pacientes',
    '1 abierto', '1 vencido', '2 de 3 recibidos', '2 nuevos',
    'Lo primero · 3 camas', 'Ana Pérez', 'Luis &amp; Co', 'Hipotensión', 'TA 80/50',
    'wb-it-since--vencido', 'wb-it-since--espera', 'wb-it-since--curso', 'data-it-row-action="p1"',
    '1 paciente sin nada urgente al recibir', 'Piso A · 2', 'Piso B · 1', 'Abrir laboratorio', 'Abrir modo interconsultas',
  ]);
});

test('Inicio de turno with no zones and no rows says so', () => {
  has(mod.html({ ...base, zones: [], lo: { rows: [], remainingCount: 0, totalCount: 3 }, total: 1, heredas: { open: 2, overdue: 0 }, ingresos: { admittedToday: 1, incompleteChart: 2 } }), [
    'Recibir 1 paciente', '2 abiertos', '1 nuevo', '2 con ficha incompleta',
    'Los 3 pacientes están sin nada urgente al recibir', 'Ningún paciente del censo tiene un área asignada todavía.',
  ]);
});

test('Inicio de turno keeps the ids other code reads', () => {
  const html = mod.html(base);
  for (const id of ['mode-frame', 'counters', 'lo-primero', 'entrega', 'zonas', 'internos', 'labs-empty', 'ic-empty']) {
    assert.ok(html.includes(`id="inicio-turno-${id}"`), id);
  }
});
