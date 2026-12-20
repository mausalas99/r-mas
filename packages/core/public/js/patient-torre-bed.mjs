/**
 * Torre HU beds are floor-room-bed. They are stored as cuarto = floor and cama = «room-bed»,
 * so sync, censo and exports need nothing new; only the labels and the forms show three parts.
 */
import { clinicalSessionContext } from './clinical-session-context.mjs';

export function isTorreUser() {
  return String(clinicalSessionContext.user?.sala || '').trim() === 'Torre HU';
}

export function splitTorreCama(cama) {
  const [room, ...bed] = String(cama || '').trim().split('-');
  return { room: room.trim(), bed: bed.join('-').trim() };
}

/** `cama` with one part («room» or «bed») changed. */
export function withTorreCamaPart(cama, part, value) {
  const { room, bed } = { ...splitTorreCama(cama), [part]: String(value || '').trim() };
  return bed ? room + '-' + bed : room;
}

/**
 * Bed text in parts: «Cto. 412», «Cama 3». For a Torre user: «Piso 4», «Cto. 2», «Cama 1».
 * A floor has 1 or 2 digits, so a patient from another ward («207») keeps its own labels.
 * @param {{ cuarto?: unknown, cama?: unknown }|null|undefined} p @param {{ labels?: boolean }} [opts] labels: false → numbers only
 */
export function bedParts(p, { labels = true } = {}) {
  const cuarto = String(p?.cuarto || '').trim();
  const cama = String(p?.cama || '').trim();
  const { room, bed } = splitTorreCama(cama);
  const parts = isTorreUser() && /^\d{1,2}$/.test(cuarto)
    ? [['Piso ', cuarto], ['Cto. ', room], ['Cama ', bed]]
    : [['Cto. ', cuarto], ['Cama ', cama]];
  return parts.filter(([, v]) => v).map(([label, v]) => (labels ? label : '') + v);
}
