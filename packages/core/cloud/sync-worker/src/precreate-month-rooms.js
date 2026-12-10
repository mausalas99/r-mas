import { encodeRoomState } from './crypto-at-rest.js';
import { generateUniqueRoomCode, monthRoomStartState } from './rooms.js';
import { defaultTurnKey, TURN_KEY_TIMEZONE } from './turn-key.js';

/** Only the first days of a month: a sala that skipped Nube past that stays as it is. */
export const PRECREATE_LAST_DAY = 3;

/** «2027-01» → «2026-12». @param {string} key */
export function previousTurnKey(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return '';
  let y = Number(m[1]);
  let mo = Number(m[2]) - 1;
  if (mo === 0) {
    mo = 12;
    y -= 1;
  }
  return `${y}-${String(mo).padStart(2, '0')}`;
}

/** Day of month in Mexico City. @param {Date} now */
function turnDayOfMonth(now) {
  return Number(new Intl.DateTimeFormat('en-CA', { timeZone: TURN_KEY_TIMEZONE, day: '2-digit' }).format(now));
}

/**
 * Day 1 (the daily cron runs at 06:00 UTC = 00:00 Mexico City): create this month's
 * room for every sala whose last-month room was in use, before anyone opens R+.
 * Every device that morning then joins one existing room instead of racing to
 * create it, and the new code exists from midnight.
 *
 * The room starts with last month's recent tombstones (monthRoomStartState), so a
 * device that missed a delete cannot seed the deleted patient back.
 *
 * Owner: last month's owner if still an active member, else its longest-standing
 * active member. That user's device creates the room key on its next sync; if it
 * never comes, a member may after 10 minutes (room-dek.js). Idempotent: salas that
 * already have this month's room, or rooms created by a racing device, are skipped.
 * @param {{ DB: import('@cloudflare/workers-types').D1Database, WORKER_DATA_KEY?: string }} env
 * @param {Date} [now]
 * @returns {Promise<{ turnKey: string, created: string[], skipped?: string }>}
 */
export async function precreateMonthRooms(env, now = new Date()) {
  const db = env.DB;
  const turnKey = defaultTurnKey(now);
  if (turnDayOfMonth(now) > PRECREATE_LAST_DAY) return { turnKey, created: [], skipped: 'not_month_start' };
  const prevKey = previousTurnKey(turnKey);

  const { results } = await db
    .prepare(
      `SELECT r.id, r.sala,
              (SELECT rm.user_id FROM room_members rm JOIN users u ON u.id = rm.user_id
                JOIN rooms ro ON ro.id = rm.room_id
                WHERE rm.room_id = r.id AND COALESCE(u.disabled, 0) = 0
                ORDER BY (rm.user_id = ro.owner_user_id) DESC, rm.joined_at ASC LIMIT 1) AS owner_id
       FROM rooms r
       WHERE r.turn_key = ? AND r.revision > 0
         AND NOT EXISTS (SELECT 1 FROM rooms n WHERE n.sala = r.sala AND n.turn_key = ?)`
    )
    .bind(prevKey, turnKey)
    .all();

  const created = [];
  for (const row of results ?? []) {
    if (!row.owner_id) continue;
    const id = crypto.randomUUID();
    const code = await generateUniqueRoomCode(db);
    const at = now.toISOString();
    const { ciphertext, iv, storageBytes } = await encodeRoomState(env, await monthRoomStartState(env, db, String(row.sala), turnKey, now));
    try {
      await db.batch([
        db
          .prepare(
            `INSERT INTO rooms (id, code, name, sala, turn_key, owner_user_id, revision, storage_bytes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
          )
          .bind(id, code, `${row.sala} ${turnKey}`, row.sala, turnKey, row.owner_id, storageBytes, at, at),
        db
          .prepare(`INSERT INTO room_members (room_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`)
          .bind(id, row.owner_id, at),
        db
          .prepare(`INSERT INTO room_state (room_id, ciphertext, iv, updated_at) VALUES (?, ?, ?, ?)`)
          .bind(id, ciphertext, iv, at),
      ]);
      created.push(String(row.sala));
    } catch (err) {
      // A device created it between the SELECT and here (UNIQUE(sala, turn_key)): fine.
      if (!/UNIQUE constraint failed/i.test(String(err?.message || err))) throw err;
    }
  }
  return { turnKey, created };
}
