import { SyncError } from './errors.js';
import { assertApproved } from './sala-requests.js';
import { userFromAuthHeader } from './session.js';

/**
 * Archive of patients who left, shared by the service (schema 020). The Worker stores sealed
 * text and the wrapped keys; it can open neither. Every approved account may read and add;
 * only the author undoes a stay.
 */

const PAGE = 100;
/** One D1 row holds 2,000,000 bytes at most. */
const MAX_CHART = 1_800_000;
const MAX_SUMMARY = 100_000;
/** Kept 2 years (owner 2026-12-28). */
export const KEEP_MS = 2 * 365 * 864e5;

function text(value, name, max) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new SyncError('invalid_request', `Falta ${name}.`);
  if (s.length > max) throw new SyncError('payload_too_large', `${name} es demasiado grande.`);
  return s;
}

async function readBody(request) {
  try {
    return (await request.json()) || {};
  } catch {
    throw new SyncError('invalid_request', 'JSON inválido.');
  }
}

async function listRows(db, since) {
  const { results } = await db
    .prepare('SELECT id, seq, key_id, left_at, summary, deleted FROM ward_archive WHERE seq > ? ORDER BY seq LIMIT ?')
    .bind(since, PAGE)
    .all();
  const rows = (results || []).map((r) => ({
    id: r.id, seq: Number(r.seq), keyId: r.key_id, leftAt: Number(r.left_at), summary: r.summary, deleted: !!r.deleted,
  }));
  return Response.json({ rows, more: rows.length === PAGE });
}

async function putRow(db, user, id, body) {
  const leftAt = Number(body.leftAt);
  if (!Number.isSafeInteger(leftAt) || leftAt <= 0 || leftAt > Date.now() + 864e5) {
    throw new SyncError('invalid_request', 'Fecha de salida inválida.');
  }
  // A retry of the same stay changes nothing; an erased stay does not come back.
  await db
    .prepare(
      `INSERT INTO ward_archive (id, seq, key_id, left_at, user_id, summary, chart)
       SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ? FROM ward_archive WHERE true
       ON CONFLICT(id) DO NOTHING`
    )
    .bind(id, text(body.keyId, 'keyId', 100), leftAt, user.id, text(body.summary, 'summary', MAX_SUMMARY), text(body.chart, 'chart', MAX_CHART))
    .run();
  return Response.json({ ok: true });
}

async function removeRow(db, user, id) {
  const row = await db.prepare('SELECT user_id, deleted FROM ward_archive WHERE id = ?').bind(id).first();
  if (row && row.user_id !== user.id) throw new SyncError('forbidden', 'Solo quien lo archivó puede quitarlo.');
  if (row && !row.deleted) {
    await db
      .prepare('UPDATE ward_archive SET summary = NULL, chart = NULL, deleted = 1, seq = (SELECT MAX(seq) FROM ward_archive) + 1 WHERE id = ?')
      .bind(id)
      .run();
  }
  return Response.json({ ok: true });
}

async function listKeys(db, user) {
  const { results } = await db
    .prepare(
      `SELECT k.key_id, k.room_id, k.ct, k.iv FROM ward_archive_keys k
       JOIN room_members m ON m.room_id = k.room_id AND m.user_id = ?`
    )
    .bind(user.id)
    .all();
  return Response.json({ keys: (results || []).map((k) => ({ keyId: k.key_id, roomId: k.room_id, ct: k.ct, iv: k.iv })) });
}

async function putKey(db, user, body) {
  const roomId = text(body.roomId, 'roomId', 100);
  const member = await db.prepare('SELECT 1 AS x FROM room_members WHERE room_id = ? AND user_id = ?').bind(roomId, user.id).first();
  if (!member) throw new SyncError('not_member', 'No eres miembro de esta sala.');
  await db
    .prepare('INSERT INTO ward_archive_keys (key_id, room_id, ct, iv) VALUES (?, ?, ?, ?) ON CONFLICT(key_id, room_id) DO NOTHING')
    .bind(text(body.keyId, 'keyId', 100), roomId, text(body.ct, 'ct', 500), text(body.iv, 'iv', 100))
    .run();
  return Response.json({ ok: true });
}

/** Routes under /archive. @param {string} subpath */
export async function handleWardArchive(db, request, subpath) {
  const user = await userFromAuthHeader(db, request);
  if (!user) throw new SyncError('auth_required', 'Sesión inválida o expirada.');
  assertApproved(user);
  const method = request.method;

  if (subpath === '/' && method === 'GET') {
    return listRows(db, Math.max(0, Number(new URL(request.url).searchParams.get('since')) || 0));
  }
  if (subpath === '/keys' && method === 'GET') return listKeys(db, user);
  if (subpath === '/keys' && method === 'PUT') return putKey(db, user, await readBody(request));

  const m = subpath.match(/^\/stay\/([^/]{1,600})$/);
  if (m) {
    const id = text(decodeURIComponent(m[1]), 'id', 200);
    if (method === 'GET') {
      const row = await db.prepare('SELECT key_id, chart FROM ward_archive WHERE id = ? AND deleted = 0').bind(id).first();
      if (!row) throw new SyncError('not_found', 'Expediente no encontrado.');
      return Response.json({ keyId: row.key_id, chart: row.chart });
    }
    if (method === 'PUT') return putRow(db, user, id, await readBody(request));
    if (method === 'DELETE') return removeRow(db, user, id);
  }
  throw new SyncError('not_found', 'Ruta no encontrada.');
}

/**
 * Admin (the caller checked it): the backup of every stay before `before`, up to number `seq`,
 * is downloaded. They are erased from 1 April of this year on. Without this call nothing is erased.
 */
export async function recordArchiveBackup(db, user, request, now = Date.now()) {
  const { before, seq } = await readBody(request);
  if (!Number.isSafeInteger(before) || before <= 0 || before > now - KEEP_MS || !Number.isSafeInteger(seq) || seq < 1) {
    throw new SyncError('invalid_request', 'Solo se borran expedientes de más de 2 años.');
  }
  const purgeAt = Date.UTC(new Date(now).getUTCFullYear(), 3, 1, 12);
  await db
    .prepare('INSERT INTO ward_archive_backups (before, seq, purge_at, user_id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(before) DO NOTHING')
    .bind(before, seq, purgeAt, user?.id || 'admin-key', new Date(now).toISOString())
    .run();
  return Response.json({ ok: true, purgeAt });
}

/** Daily: empty the stays an admin already backed up. @returns {Promise<number>} rows emptied */
export async function purgeWardArchive(db, now = Date.now()) {
  const { results } = await db.prepare('SELECT before, seq FROM ward_archive_backups WHERE purge_at <= ?').bind(now).all();
  let emptied = 0;
  for (const b of results || []) {
    const top = await db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM ward_archive').first();
    const res = await db
      .prepare('UPDATE ward_archive SET summary = NULL, chart = NULL, deleted = 1, seq = ? + rowid WHERE deleted = 0 AND left_at < ? AND seq <= ?')
      .bind(Number(top.s), Number(b.before), Number(b.seq))
      .run();
    emptied += Number(res.meta?.changes ?? 0);
  }
  return emptied;
}
