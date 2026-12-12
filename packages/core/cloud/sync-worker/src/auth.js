import { SyncError } from './errors.js';
import { hashPassword, verifyPassword } from './password.js';
import {
  assertNotRateLimited,
  clearAuthFailures,
  clientIp,
  rateLimitKeys,
  recordAuthFailure,
} from './rate-limit.mjs';
import { approvalPayload, pendingRequestStatements, validateSala } from './sala-requests.js';
import { createSession, revokeSession, userFromAuthHeader } from './session.js';
import {
  dbBlobToHex,
  userPayload,
  parseJsonBody,
  normalizeUsername,
  validateUsername,
  validatePassword,
  sanitizeAppVersion,
  assertNubeClient,
} from './auth-util.js';
import {
  mintRecoveryForUser,
  userNeedsRecoveryMint,
  handleRecover,
  handleRegenerateRecovery,
} from './auth-recovery.js';

export { normalizeUsername, validateUsername, validatePassword } from './auth-util.js';

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request @param {string} ip @param {boolean} gateEnabled */
async function handleRegister(db, request, ip, gateEnabled) {
  const body = await parseJsonBody(request);
  const username = normalizeUsername(body?.username);
  const password = body?.password ?? '';
  const displayName = String(body?.displayName ?? '').trim();

  const stamp = gateEnabled ? assertNubeClient(body) : sanitizeAppVersion(body?.appVersion);
  validateUsername(username);
  validatePassword(password);
  const requestedSala = body?.requestedSala ? validateSala(body.requestedSala) : null;

  const rlKeys = rateLimitKeys('register', ip, username);
  await assertNotRateLimited(db, rlKeys);

  const existing = await db
    .prepare('SELECT id, disabled FROM users WHERE username = ? COLLATE NOCASE')
    .bind(username)
    .first();
  if (existing) {
    await recordAuthFailure(db, rlKeys);
    if (Number(existing.disabled) !== 0) {
      throw new SyncError('forbidden', 'Cuenta deshabilitada.');
    }
    throw new SyncError('conflict', 'Ese usuario ya existe.');
  }

  const { salt, hash, iterations } = await hashPassword(password);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const appVersion = stamp;

  try {
    await db
      .prepare(
        `INSERT INTO users (id, username, password_salt, password_hash, password_iterations, display_name, created_at, updated_at, app_version, app_version_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, username, salt, hash, iterations, displayName, now, now, appVersion || null, appVersion ? now : null)
      .run();
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      await recordAuthFailure(db, rlKeys);
      throw new SyncError('conflict', 'Ese usuario ya existe.');
    }
    throw err;
  }

  await clearAuthFailures(db, rlKeys);
  if (requestedSala) await db.batch(pendingRequestStatements(db, id, requestedSala).statements);
  const session = await createSession(db, id);
  const recoveryCode = await mintRecoveryForUser(db, id);
  return Response.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: { id, username, displayName },
    recoveryCode,
    approval: await approvalPayload(db, id, requestedSala ? 'pending' : 'approved'),
  });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request @param {string} ip @param {boolean} gateEnabled */
async function handleLogin(db, request, ip, gateEnabled) {
  const body = await parseJsonBody(request);
  const username = normalizeUsername(body?.username);
  const password = body?.password ?? '';

  if (!username || !password) {
    throw new SyncError('invalid_request', 'Usuario y contraseña requeridos.');
  }
  const stamp = gateEnabled ? assertNubeClient(body) : sanitizeAppVersion(body?.appVersion);

  const rlKeys = rateLimitKeys('login', ip, username);
  await assertNotRateLimited(db, rlKeys);

  const row = await db
    .prepare(
      `SELECT id, username, display_name, password_salt, password_hash, password_iterations, recovery_hash, disabled, approval_status
       FROM users WHERE username = ? COLLATE NOCASE`
    )
    .bind(username)
    .first();

  if (!row) {
    await recordAuthFailure(db, rlKeys);
    throw new SyncError('invalid_credentials', 'Usuario o contraseña incorrectos.');
  }

  const saltHex = dbBlobToHex(row.password_salt);
  const hashHex = dbBlobToHex(row.password_hash);
  const ok = await verifyPassword(password, saltHex, hashHex, Number(row.password_iterations) || undefined);
  if (!ok) {
    await recordAuthFailure(db, rlKeys);
    throw new SyncError('invalid_credentials', 'Usuario o contraseña incorrectos.');
  }

  if (Number(row.disabled) !== 0) {
    throw new SyncError('forbidden', 'Cuenta deshabilitada.');
  }

  await clearAuthFailures(db, rlKeys);
  const appVersion = stamp;
  if (appVersion) {
    await db
      .prepare('UPDATE users SET app_version = ?, app_version_at = ? WHERE id = ?')
      .bind(appVersion, new Date().toISOString(), row.id)
      .run();
  }
  const session = await createSession(db, row.id);
  const payload = {
    token: session.token,
    expiresAt: session.expiresAt,
    user: userPayload(row),
    approval: await approvalPayload(db, row.id, row.approval_status),
  };
  if (userNeedsRecoveryMint(row)) {
    payload.recoveryCode = await mintRecoveryForUser(db, row.id);
  }
  return Response.json(payload);
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function handleLogout(db, request) {
  const user = await userFromAuthHeader(db, request);
  if (!user) {
    throw new SyncError('auth_required', 'Sesión inválida o expirada.');
  }
  await revokeSession(db, request);
  return Response.json({ ok: true });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function handleMe(db, request) {
  const user = await userFromAuthHeader(db, request);
  if (!user) {
    throw new SyncError('auth_required', 'Sesión inválida o expirada.');
  }
  return Response.json({
    user: userPayload(user),
    approval: await approvalPayload(db, user.id, user.approval_status),
  });
}

/** @param {import('@cloudflare/workers-types').D1Database} db @param {Request} request */
async function handleChangeUsername(db, request) {
  const user = await userFromAuthHeader(db, request);
  if (!user) {
    throw new SyncError('auth_required', 'Sesión inválida o expirada.');
  }
  const body = await parseJsonBody(request);
  const username = normalizeUsername(body?.username);
  validateUsername(username);
  try {
    await db
      .prepare('UPDATE users SET username = ?, updated_at = ? WHERE id = ?')
      .bind(username, new Date().toISOString(), user.id)
      .run();
  } catch (err) {
    if (String(err?.message || '').includes('UNIQUE')) {
      throw new SyncError('conflict', 'Ese usuario ya existe.');
    }
    throw err;
  }
  return Response.json({ user: userPayload({ ...user, username }) });
}

/**
 * @param {Request} request
 * @param {{ DB?: import('@cloudflare/workers-types').D1Database }} env
 * @param {string} subpath e.g. "/register"
 */
export async function handleAuth(request, env, subpath) {
  const db = env.DB;
  if (!db) {
    throw new SyncError('error', 'Base de datos no configurada.');
  }

  const ip = clientIp(request);
  const method = request.method;
  const gateEnabled = Boolean(env.NUBE_VERSION_GATE_ENABLED);

  if (subpath === '/register' && method === 'POST') {
    return handleRegister(db, request, ip, gateEnabled);
  }
  if (subpath === '/login' && method === 'POST') {
    return handleLogin(db, request, ip, gateEnabled);
  }
  if (subpath === '/logout' && method === 'POST') {
    return handleLogout(db, request);
  }
  if (subpath === '/me' && method === 'GET') {
    return handleMe(db, request);
  }
  if (subpath === '/username' && method === 'POST') {
    return handleChangeUsername(db, request);
  }
  if (subpath === '/recover' && method === 'POST') {
    return handleRecover(db, request, ip);
  }
  if (subpath === '/regenerate-recovery' && method === 'POST') {
    return handleRegenerateRecovery(db, request);
  }

  throw new SyncError('not_found', 'Ruta de auth no encontrada.');
}
