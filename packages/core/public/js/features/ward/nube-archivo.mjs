/**
 * The archive of patients who left, shared by the whole service through Nube.
 * Nube holds sealed text only: gzip, then AES-GCM with an archive key made here. That key travels
 * locked with the key of a ward room, so whoever can open the ward can open the archive. Each
 * device locks the keys it holds for its next month room, so the 2 years stay readable.
 *
 * Local kinds: 'archivo-llave' (keys), 'archivo-baja' (undone stays Nube still has),
 * 'archivo-nube' (one row: how far this computer read).
 */
import { loadDocs, docs, doc, putDoc, removeDoc, readDocOnce } from './store.mjs';
import { isPending, reconcileArchivo } from './archivo.mjs';
import {
  generateDek, exportDekRaw, importDekRaw, encryptValue, decryptValue, toBase64, fromBase64,
} from '../cloud-sync/crypto.mjs';

const STATE = 'archivo-nube';
const EVERY = 10 * 60 * 1000;
const FIRST = 20 * 1000;

const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

/** Gzip + AES-GCM. `label` ties the text to its stay and part, so rows cannot be swapped. @returns {Promise<string>} */
export async function seal(key, value, label) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const zipped = await through(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream('gzip'));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(label) }, key, zipped);
  return toBase64(iv) + '.' + toBase64(ct);
}

export async function unseal(key, sealed, label) {
  const [iv, ct] = String(sealed).split('.');
  const zipped = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(iv), additionalData: new TextEncoder().encode(label) }, key, fromBase64(ct)
  );
  return JSON.parse(new TextDecoder().decode(await through(new Uint8Array(zipped), new DecompressionStream('gzip'))));
}

/** How far this computer read. `locked`: some stays wait for a key this computer does not hold yet. */
const state = () => ({ seq: 0, locked: false, room: '', ...doc(STATE, 'estado') });
const saveState = (patch) => putDoc(STATE, 'estado', { ...state(), ...patch });

const keyCache = new Map();
/** @returns {Promise<CryptoKey|null>} */
async function heldKey(keyId) {
  const row = doc('archivo-llave', keyId);
  if (!row) return null;
  if (!keyCache.has(keyId)) keyCache.set(keyId, await importDekRaw(row.raw));
  return keyCache.get(keyId);
}
const heldIds = () => docs('archivo-llave').map((k) => k.id).sort();

/** Take the keys my rooms can open, give mine to my rooms, make the first one. @returns {Promise<boolean>} got a new key */
async function tradeKeys(d, roomId) {
  const { keys } = await d.api.archiveKeys();
  let fresh = false;
  for (const k of keys) {
    const dek = d.roomKey(k.roomId);
    if (!dek || doc('archivo-llave', k.keyId)) continue;
    try {
      const raw = await decryptValue(dek, { enc: 1, iv: k.iv, ct: k.ct });
      await importDekRaw(raw);
      await putDoc('archivo-llave', k.keyId, { raw });
      fresh = true;
    } catch { /* locked with another key: not for this computer */ }
  }
  const has = new Set(keys.map((k) => k.keyId + ' ' + k.roomId));
  const give = async (keyId, raw, room) => {
    if (has.has(keyId + ' ' + room)) return;
    const { iv, ct } = await encryptValue(d.roomKey(room), raw);
    await d.api.archivePutKey({ keyId, roomId: room, iv, ct });
  };
  if (!heldIds().length) {
    const keyId = crypto.randomUUID();
    const raw = await exportDekRaw(await generateDek());
    await give(keyId, raw, roomId); // Nube first: a stay sealed with a key nobody else can get is lost
    await putDoc('archivo-llave', keyId, { raw });
  }
  for (const { id, body } of docs('archivo-llave')) {
    await give(id, body.raw, roomId);
    for (const other of d.rooms()) {
      if (other === roomId) continue;
      await give(id, body.raw, other).catch(() => {}); // a room this account left
    }
  }
  return fresh;
}

async function sendUndone(d) {
  for (const { id } of docs('archivo-baja')) {
    try {
      await d.api.archiveRemove(id);
    } catch (err) {
      if (err.status !== 403) throw err; // 403: another account of this computer saved it
      console.warn('[ward] archive undo refused', id);
    }
    await removeDoc('archivo-baja', id);
  }
}

async function takeRow(row) {
  const mine = doc('archivo', row.id);
  if (row.deleted) {
    if (mine) {
      await removeDoc('archivo', row.id);
      await removeDoc('expediente', row.id);
    }
    return true;
  }
  if (mine) {
    if (!mine.nube) await putDoc('archivo', row.id, { ...mine, nube: true });
    return true;
  }
  const key = await heldKey(row.keyId);
  if (!key) return false;
  try {
    await putDoc('archivo', row.id, { ...(await unseal(key, row.summary, row.id + '|resumen')), id: row.id, own: false, nube: true });
  } catch (err) {
    if (err.name !== 'OperationError') throw err;
    console.warn('[ward] archive row does not open', row.id); // damaged: never opens, so do not wait for it
  }
  return true;
}

async function pull(d) {
  for (let more = true; more;) {
    const page = await d.api.archiveList(state().seq);
    let { seq, locked } = state();
    for (const row of page.rows) {
      if (!(await takeRow(row))) locked = true;
      seq = row.seq;
    }
    if (page.rows.length) await saveState({ seq, locked });
    more = page.more;
  }
}

async function push(d) {
  const keyId = heldIds()[0];
  const key = await heldKey(keyId);
  for (const { id, body } of docs('archivo')) {
    if (body.nube || body.own === false || isPending(body.patientId)) continue;
    const chart = await readDocOnce('expediente', id);
    try {
      await d.api.archivePut(id, {
        keyId, leftAt: body.at, summary: await seal(key, body, id + '|resumen'), chart: await seal(key, chart, id + '|expediente'),
      });
    } catch (err) {
      if (err.status !== 400 && err.status !== 413) throw err;
      console.warn('[ward] archive stay refused', id, err.status); // stays on this computer
      continue;
    }
    if (doc('archivo', id)) await putDoc('archivo', id, { ...doc('archivo', id), nube: true });
    else await putDoc('archivo-baja', id, { id }); // undone while it was on its way
  }
}

/** One full turn. @returns {Promise<boolean>} true when this computer and Nube agree */
export async function syncArchivo(d) {
  const roomId = d.roomId();
  if (!d.signedIn() || !roomId || !d.roomKey(roomId)) return false;
  for (const kind of ['archivo', 'archivo-llave', 'archivo-baja', STATE]) await loadDocs(kind);
  await reconcileArchivo(d.livePatients());
  const s = state();
  if (s.room !== roomId || s.locked || !heldIds().length) {
    const fresh = await tradeKeys(d, roomId);
    await saveState({ room: roomId, ...(fresh && s.locked ? { seq: 0, locked: false } : {}) }); // read again what did not open
  }
  await sendUndone(d);
  await pull(d);
  await push(d);
  return true;
}

let live = null;
async function realDeps() {
  if (live) return live;
  const [client, settings, deks, app] = await Promise.all([
    import('../cloud-sync/api-client.mjs'), import('../cloud-sync/settings.mjs'), import('../cloud-sync/room-dek.mjs'), import('../../app-state.mjs'),
  ]);
  live = {
    api: client.createCloudSyncApi({ getBaseUrl: settings.getCloudSyncUrl, getToken: settings.getCloudSyncToken }),
    signedIn: () => !!settings.getCloudSyncToken(),
    roomId: settings.getCloudSyncRoomId,
    roomKey: deks.getCachedRoomDek,
    rooms: () => Object.keys(settings.getStoredRoomDeks()),
    livePatients: () => app.getPatients().filter((p) => p && !p.archived).map((p) => p.id),
  };
  return live;
}

let shared = false;
let running = null;
let next = null;

/** One turn at a time. Never throws: without Nube the archive goes on, on this computer. */
export function shareArchivo() {
  // Asked during a turn: that turn may have passed the new stay already, so one more follows it.
  if (running) return (next ||= running.then(() => { next = null; return shareArchivo(); }));
  running = realDeps().then(syncArchivo).then(
    (ok) => { shared = ok; },
    (err) => { shared = false; console.warn('[ward] archive share', err && err.message); }
  ).finally(() => { running = null; });
  return running;
}

/** For the page: is it shared now, does some stay wait for a key, and the last admin backup. */
export const archivoNube = () => ({ shared, ...state() });

export function startNubeArchivo() {
  setTimeout(shareArchivo, FIRST);
  setInterval(shareArchivo, EVERY);
}

/** The full chart: from this computer, or from Nube when another one saved it. */
export async function readExpediente(id, deps) {
  const here = await readDocOnce('expediente', id);
  const row = doc('archivo', id);
  if (here || !row || !row.nube) return here;
  const { keyId, chart } = await (deps || (await realDeps())).api.archiveChart(id);
  await loadDocs('archivo-llave');
  const key = await heldKey(keyId);
  if (!key) throw new Error('Este expediente es de otra sala. Todavía no se puede abrir aquí.');
  return unseal(key, chart, id + '|expediente');
}

/** Admin saved the backup: Nube may erase those stays from 1 April on. @returns {Promise<number>} that date */
export async function confirmBackup(before) {
  const res = await (await realDeps()).api.adminArchiveBackup({ before, seq: state().seq });
  const purgeAt = Math.max(res.purgeAt, Date.now()); // after 1 April, Nube erases them the same day
  await saveState({ backup: { before, purgeAt } });
  return purgeAt;
}
