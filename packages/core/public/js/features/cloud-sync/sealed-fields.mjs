/**
 * Census values this computer cannot open (no room key): kept aside on the patient as
 * `sealedFields` and sent back untouched, so a blank never replaces them in the room.
 * Keys, sealing and opening live elsewhere; here the sealed value is only carried.
 */
import { compareFieldClock } from '../../patient-diagnosticos.mjs';
import { CLOCKLESS_FLOOR_CLOCK } from './cloud-sync-clock.mjs';
import { getCloudSyncRoomId } from './settings.mjs';

/** Values the room keeps sealed → the key clock that tells who edited them last. */
const LOCKED = { registro: 'registro', diagnosticosList: 'diagnosticosList', diagnosticosText: 'diagnosticosList' };
const REPAIR_EVERY_MS = 10 * 60_000;
// ponytail: per-session map; it only stops a push loop with an 8.6.4 computer that has no key.
const lastRepairAt = new Map();

const isSealed = (v) => !!v && typeof v === 'object' && v.enc === 1;
const isBlank = (v) => (Array.isArray(v) ? v.every(isBlank) : !String(v ?? '').trim());

/** Replace the set-aside copy with the one from a room copy that is not older. True when it changed. */
function keepSealedCopy(patient, roomFields, roomId) {
  const at = String(roomFields.lanUpdatedAt || '');
  const before = patient.sealedFields;
  if (before && before.roomId === roomId && before.at > at) return false;
  const values = Object.fromEntries(Object.entries(roomFields).filter(([, v]) => isSealed(v)));
  if (values.registro && roomFields.registroFp) values.registroFp = roomFields.registroFp;
  if (Object.keys(values).length) patient.sealedFields = { roomId, at, values };
  else delete patient.sealedFields;
  return JSON.stringify(before) !== JSON.stringify(patient.sealedFields);
}

/** @returns {'fill'|'lost'|''} fill = take the room value, lost = the room lost the value we hold */
function lockedFieldState(patient, roomFields, key) {
  const here = isBlank(patient[key]);
  if (isSealed(roomFields[key]) || here === isBlank(roomFields[key])) return '';
  const cmp = compareFieldClock(patient, roomFields, LOCKED[key]);
  // Equal key clock with a blank here: this computer had no key when it took the patient.
  if (here) return cmp === -1 ? '' : 'fill';
  // A newer key clock on a blank is a person who cleared it.
  return cmp === 1 ? '' : 'lost';
}

/** Room copy older than ours: our own push is on its way. Else one repair per patient per window. */
function mayRepair(patient, roomFields) {
  if (String(roomFields.lanUpdatedAt || '') < String(patient.lanUpdatedAt || '')) return false;
  const id = String(patient.id);
  if (Date.now() - (lastRepairAt.get(id) ?? -Infinity) < REPAIR_EVERY_MS) return false;
  lastRepairAt.set(id, Date.now());
  return true;
}

/**
 * Reconcile one local patient with the room's raw `fields`, before the normal merge.
 * @param {Record<string, any>} patient @param {Record<string, any>|undefined} roomFields
 * @param {string} [roomId] the room it was pulled from (the active one can change meanwhile)
 * @returns {{ changed: boolean, lost: boolean, resend: boolean }} lost = the room copy is blank where
 *   we hold the value and nobody cleared it: the caller re-sends the patient with a fresh clock.
 *   resend = first copy of a new room, older than our edit: until now that edit went out with the
 *   floor clock (resolveSealedOp), so send it again with its own.
 */
export function reconcileLockedFields(patient, roomFields, roomId = getCloudSyncRoomId()) {
  if (!roomFields) return { changed: false, lost: false, resend: false };
  const tag = patient.sealedFields?.roomId ?? roomId;
  const resend = tag !== roomId && String(patient.lanUpdatedAt || '') > String(roomFields.lanUpdatedAt || '');
  let changed = keepSealedCopy(patient, roomFields, roomId);
  const states = Object.keys(LOCKED).map((key) => [key, lockedFieldState(patient, roomFields, key)]);
  for (const [key, state] of states) {
    if (state !== 'fill') continue;
    patient[key] = roomFields[key];
    changed = true;
  }
  return { changed, lost: states.some(([, state]) => state === 'lost') && mayRepair(patient, roomFields), resend };
}

/**
 * Every census op passes here before it is queued: `sealedFields` leaves the value, and the
 * set-aside values go back where the local value is blank.
 * @template {{ value: unknown, updatedAt: string }} Op @param {Op} op @returns {Op}
 */
export function resolveSealedOp(op) {
  if (!/** @type {any} */ (op?.value)?.sealedFields) return op;
  const { sealedFields, ...value } = /** @type {Record<string, any>} */ (op.value);
  const { registroFp, ...values } = sealedFields.values;
  for (const [key, sealed] of Object.entries(values)) {
    if (!isBlank(value[key])) continue;
    value[key] = sealed;
    if (key === 'registro' && registroFp) value.registroFp = registroFp;
  }
  const out = { ...op, value };
  // Each room and month has its own key: sealed elsewhere, nobody could open it here.
  return sealedFields.roomId === getCloudSyncRoomId() ? out : sealedFieldsFloored(out);
}

/**
 * The same op for a room with another key: without the sealed values (nobody there could
 * open them) and with the floor clock, so it adds a missing patient but beats no copy.
 * @template {{ value: unknown, updatedAt: string }} Op @param {Op} op @returns {Op}
 */
export function sealedFieldsFloored(op) {
  const value = /** @type {Record<string, any>} */ (op.value);
  if (!value || !Object.values(value).some(isSealed)) return op;
  const open = Object.fromEntries(Object.entries(value).filter(([k, v]) => k !== 'registroFp' && !isSealed(v)));
  return { ...op, value: { ...open, lanUpdatedAt: CLOCKLESS_FLOOR_CLOCK }, updatedAt: CLOCKLESS_FLOOR_CLOCK };
}
