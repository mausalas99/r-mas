import { normalizeCloudSala } from './sala-allowlist.mjs';
import { shouldForcePanelRebuildOnAuthChange } from './panel-session-gate.mjs';
import { bridgeCloudIdentityToLocal, otherLocalUsername } from './identity-bridge.mjs';
import { hydrateClinicalTeamsAfterCloudPull } from './clinical-ops-hydrate.mjs';
import { isValidUsernameFormat, normalizeUsername } from '../../clinical-username.mjs';
import { userHasJoinedTeam } from './panel-conexion-html.mjs';
import { showRecoveryCodeModal } from './recovery-modal.mjs';
import {
  clearRoomDekCache,
  ensureRoomDek,
  loadRoomDek,
  exportCachedDeksForPersistence,
  NUBE_E2EE_ENABLED,
} from './room-dek.mjs';
import { ensureOwnerRoomKey } from './room-dek-migrate.mjs';
import { getCloudSyncClientId } from './client-id.mjs';
import { setStoredRoomDeks, setLeftTurnRoom } from './settings.mjs';
import { currentTurnKey } from './ensure-turn-room.mjs';
import { noteNubeSignedOut } from './session-expired-prompt.mjs';
import { showConfirmDialog } from '../../ui-approval-card.mjs';
import { getSharedNubeRuntime, getSharedNubeOutbox } from './panel-conexion-runtime.mjs';

/** DEK cache changed (created/loaded/re-wrapped) — mirror it to the durable Recuérdame store. */
async function persistRoomDeks() {
  setStoredRoomDeks(await exportCachedDeksForPersistence());
}

/**
 * Locks a room's content if this device is its owner and it isn't locked yet.
 * Goes through ensureOwnerRoomKey's gate: once this device holds the room's
 * key and no pull has shown plaintext, it returns without a request, and it
 * tries at most once per 10 minutes. Without the gate every reconnect pulled
 * the whole room twice (sweep + verify), adding D1 load (2026-10-05). Safe to
 * call on every reconnect (bootstrapConexionState) and not just a fresh login —
 * a remembered session used to skip this path entirely, leaving daily-used
 * rooms unlocked forever. Fire-and-forget: never throws.
 * @param {object} deps @param {{ id?: string, role?: string, code?: string }} room
 */
export async function ensureRoomEncryptionBackfill(deps, room) {
  if (!room?.id || !NUBE_E2EE_ENABLED) return;
  const result = await ensureOwnerRoomKey(deps.getApi(), room, getCloudSyncClientId()).catch(() => null);
  if (result && result.remaining > 0) {
    deps.toast('Sala ' + (room.code || room.id) + ': algunos datos aún no están protegidos. Reintenta más tarde.', 'error');
  }
  await persistRoomDeks();
}

/** Prefer explicit checkbox; else sticky Recuérdame preference; else persist on desktop. */
function resolveRememberFromSection(section, selector, deps) {
  const el = section?.querySelector?.(selector);
  if (el instanceof HTMLInputElement) return !!el.checked;
  if (typeof deps?.getCloudSyncRemember === 'function') return !!deps.getCloudSyncRemember();
  return true;
}

/** Refresh outer ⇄ chrome; never a substitute for in-place section render. */
function rebuildPanelOnAuthChange(deps, prevToken) {
  if (shouldForcePanelRebuildOnAuthChange(prevToken, deps.getCloudSyncToken())) {
    deps.renderLanPanel?.({ force: true });
  }
}
const REGENERATE_CONFIRM = '¿Regenerar código? El anterior deja de funcionar.';

/** @param {{ recoveryCode?: string } | null | undefined} data */
async function maybeShowRecoveryCodeModal(data) {
  const code = String(data?.recoveryCode || '').trim();
  if (code) await showRecoveryCodeModal({ code });
}

/** Persist token and show logged-in Conexión before recovery/profile work. */
export function enterCloudSession(deps, token, remember, prevToken) {
  const t = String(token || '').trim();
  if (!t) {
    const err = new Error('El servidor no devolvió sesión.');
    err.data = { message: err.message };
    throw err;
  }
  deps.setCloudSyncToken(t, { remember });
  rebuildPanelOnAuthChange(deps, prevToken);
  deps.renderAfterAuth();
}

/** Recovery modal + identity/room. Must not undo an already-entered session. */
async function finishCloudAuthProfile(deps, data, user) {
  try {
    await maybeShowRecoveryCodeModal(data);
    await afterAuthSuccess(deps, user);
  } catch (postErr) {
    deps.toast?.(
      postErr?.data?.message ||
        postErr?.message ||
        'Sesión iniciada; no se pudo completar el perfil.',
      'error'
    );
  }
}

/** @param {HTMLElement} section */
export function readRegisterForm(section) {
  const user = section.querySelector('[data-cloud-reg-user]');
  const pass = section.querySelector('[data-cloud-reg-pass]');
  const display = section.querySelector('[data-cloud-reg-display]');
  return {
    username: normalizeUsername(String(user?.value || '')),
    displayName: String(display?.value || '').trim(),
    password: String(pass?.value || ''),
  };
}

/** @param {{ username: string, displayName: string, password: string }} form @param {(msg: string, kind?: string) => void} toast */
export function validateRegisterForm(form, toast) {
  if (!isValidUsernameFormat(form.username)) {
    toast('Usuario inválido: minúsculas, sin espacios, 3–32 caracteres.', 'error');
    return false;
  }
  if (!form.displayName) {
    toast('Ingresa tu nombre en guardia.', 'error');
    return false;
  }
  if (!form.password) {
    toast('Ingresa una contraseña.', 'error');
    return false;
  }
  return true;
}

/** @param {Error & { data?: { message?: string } }} err @param {(msg: string, kind?: string) => void} toast */
export function toastRegisterError(err, toast) {
  const msg = err?.data?.message || err?.message || 'No se pudo registrar.';
  toast(/not found/i.test(msg) ? 'Dirección del servidor incorrecta o vacía. Revisa Avanzado → Dirección del servidor.' : msg, 'error');
}

/**
 * @param {object} deps
 * @param {{ username: string, displayName: string }} user
 */
export async function afterAuthSuccess(deps, user) {
  deps.setCloudUser({ username: user?.username || '', displayName: user?.displayName || '' });
  // Identity IPC + ensure-turn in parallel — don't serialize round-trips.
  const [, room] = await Promise.all([
    bridgeCloudIdentityToLocal({
      username: deps.getCloudUser().username,
      displayName: deps.getCloudUser().displayName,
    }),
    deps.tryAutoEnsureTurnRoom(),
  ]);
  // Existing rooms never got a DEK (only room *creation* triggers one) — the owner's
  // next login silently backfills it and re-encrypts already-stored plaintext content.
  void ensureRoomEncryptionBackfill(deps, room);
  const other = otherLocalUsername(user?.username);
  if (other) {
    deps.toast?.(`Entraste a Nube como @${user.username}, pero esta computadora sigue como @${other}.`, 'error');
    deps.renderAfterAuth?.(); // the account row shows the same warning
  }
  await hydrateClinicalTeamsAfterCloudPull();
  // Mi rotación must not block "conectado" — open in background if needed.
  if (!userHasJoinedTeam()) {
    void deps.handleOpenRotation();
  }
}

/** @param {object} deps */
export async function handleRegister(deps) {
  await deps.saveUrlFromUi();
  const form = readRegisterForm(deps.section);
  if (!validateRegisterForm(form, deps.toast)) return;
  try {
    const data = await deps.getApi().register(form);
    const prevToken = deps.getCloudSyncToken();
    enterCloudSession(
      deps,
      data.token,
      resolveRememberFromSection(deps.section, '[data-cloud-reg-remember]', deps),
      prevToken
    );
    deps.toast('Cuenta creada. Sesión nube iniciada.', 'success');
    await finishCloudAuthProfile(deps, data, data.user || form);
  } catch (err) {
    toastRegisterError(err, deps.toast);
  }
}

/** @param {HTMLElement} section */
export function readLoginForm(section) {
  const user = section.querySelector('[data-cloud-login-user]');
  const pass = section.querySelector('[data-cloud-login-pass]');
  const remember = section.querySelector('[data-cloud-login-remember]');
  return {
    username: normalizeUsername(String(user?.value || '')),
    password: String(pass?.value || ''),
    remember: !!(remember && /** @type {HTMLInputElement} */ (remember).checked),
  };
}

/** @param {object} deps @param {object} room */
export function persistCloudRoom(deps, room) {
  if (typeof deps.setCloudSyncRoomSnapshot === 'function') {
    deps.setCloudSyncRoomSnapshot(room);
    return;
  }
  deps.setCloudSyncRoomId(room.id);
  deps.setCloudSyncRevision(Number(room.revision) || 0);
}

/**
 * Ops already queued for the room this device is about to leave must be sent
 * there before the switch — `runFlushOutbox` reads whatever room is active
 * at flush time, so a pending edit from the old room would otherwise land in
 * the new one the moment it drains. Throws (blocking the switch) if the
 * queue can't be drained — e.g. offline — rather than risk it draining into
 * the wrong room later.
 * @param {object} _deps
 */
export async function flushOutboxBeforeRoomSwitch(_deps) {
  const outbox = getSharedNubeOutbox();
  if (!outbox || outbox.list().length === 0) return;
  const drained = await drainOutboxWithRetry(outbox, () => getSharedNubeRuntime()?.flushOutbox?.());
  if (!drained) {
    const err = new Error(
      'Hay cambios sin enviar en la sala actual. Toca «Reintentar ahora» en Conexión y cambia de sala de nuevo.'
    );
    err.data = { error: 'outbox_pending', message: err.message };
    throw err;
  }
}

/**
 * D1 overloads in bursts, so one failed flush is often transient — a few
 * spaced retries let a room switch succeed without the user retrying by hand.
 * @param {{ list: () => unknown[] }} outbox
 * @param {() => Promise<unknown> | undefined} flush
 * @returns {Promise<boolean>} true when the queue is empty
 */
export async function drainOutboxWithRetry(outbox, flush, { attempts = 3, waitMs = 2000 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      await flush();
    } catch {
      /* fall through to the emptiness check */
    }
    if (outbox.list().length === 0) return true;
    if (i < attempts - 1) await new Promise((r) => setTimeout(r, waitMs));
  }
  return false;
}

/**
 * Core of "join/switch to a room by code" — join, persist, render, load its
 * DEK. Shared by the manual Conexión form (`handleJoinRoom`, reads the code
 * from an input) and the network census view (switches this device to a
 * patient's room on click, code already known).
 * @param {object} deps
 * @param {string} code
 */
export async function joinRoomByCode(deps, code, opts = {}) {
  await flushOutboxBeforeRoomSwitch(deps);
  const data = await deps.getApi().joinRoom({ code });
  const room = data.room;
  setLeftTurnRoom(null); // joined on purpose: automatic ensure-turn may run again
  // `fullPull`: start from revision 0 so the first pull brings the room's history.
  // Storing room.revision would make it pull "since now" and miss everything before.
  persistCloudRoom(deps, opts.fullPull ? { ...room, revision: 0 } : room);
  deps.renderConnected(room);
  // Loading the room key is best-effort AFTER the join itself succeeded — a
  // key-load hiccup should never read to the user as "couldn't join."
  try {
    await loadRoomDek(deps.getApi(), room.id, room.code);
    await persistRoomDeks();
  } catch {
    deps.toast('Unido, pero no se pudo cargar la llave de cifrado de la sala.', 'error');
  }
  return room;
}

/** @param {object} deps */
export async function handleLogin(deps) {
  await deps.saveUrlFromUi();
  const form = readLoginForm(deps.section);
  if (!form.username || !form.password) {
    deps.toast('Usuario y contraseña requeridos.', 'error');
    return;
  }
  try {
    const data = await deps.getApi().login({
      username: form.username,
      password: form.password,
    });
    const prevToken = deps.getCloudSyncToken();
    enterCloudSession(deps, data.token, form.remember, prevToken);
    deps.toast(
      form.remember
        ? 'Sesión nube iniciada (se recordará en este dispositivo).'
        : 'Sesión nube iniciada.',
      'success'
    );
    await finishCloudAuthProfile(deps, data, data.user || { username: form.username });
  } catch (err) {
    deps.toast(err?.data?.message || err?.message || 'No se pudo iniciar sesión.', 'error');
  }
}

/** @param {HTMLElement} section */
export function readRecoverForm(section) {
  const user = section.querySelector('[data-cloud-recover-user]');
  const code = section.querySelector('[data-cloud-recover-code]');
  const pass = section.querySelector('[data-cloud-recover-pass]');
  const pass2 = section.querySelector('[data-cloud-recover-pass2]');
  return {
    username: normalizeUsername(String(user?.value || '')),
    recoveryCode: String(code?.value || '').trim(),
    password: String(pass?.value || ''),
    password2: String(pass2?.value || ''),
  };
}

/** @param {object} deps */
export async function handleRecover(deps) {
  await deps.saveUrlFromUi();
  const form = readRecoverForm(deps.section);
  if (!form.username || !form.recoveryCode) {
    deps.toast('Usuario y código de recuperación requeridos.', 'error');
    return;
  }
  if (form.password.length < 10) {
    deps.toast('Contraseña: mínimo 10 caracteres.', 'error');
    return;
  }
  if (form.password !== form.password2) {
    deps.toast('Las contraseñas no coinciden.', 'error');
    return;
  }
  try {
    const data = await deps.getApi().recover({
      username: form.username,
      recoveryCode: form.recoveryCode,
      newPassword: form.password,
    });
    // Room DEKs are wrapped with the room's own join code, not the login
    // password — recovering the password doesn't affect them at all.
    const prevToken = deps.getCloudSyncToken();
    enterCloudSession(
      deps,
      data.token,
      resolveRememberFromSection(deps.section, '[data-cloud-login-remember]', deps),
      prevToken
    );
    deps.toast('Cuenta recuperada. Sesión nube iniciada.', 'success');
    await finishCloudAuthProfile(deps, data, data.user || { username: form.username });
  } catch (err) {
    deps.toast(err?.data?.message || err?.message || 'No se pudo recuperar la cuenta.', 'error');
  }
}

/** @param {object} deps */
export async function handleRegenerateRecovery(deps) {
  const ok = await showConfirmDialog({
    id: 'cloud-sync-regenerate-recovery-confirm',
    title: 'Regenerar código',
    question: REGENERATE_CONFIRM,
    confirmLabel: 'Regenerar',
    cancelLabel: 'Cancelar',
  });
  if (!ok) return;
  try {
    const data = await deps.getApi().regenerateRecovery();
    await maybeShowRecoveryCodeModal(data);
    deps.toast('Código de recuperación regenerado.', 'success');
  } catch (err) {
    deps.toast(err?.data?.message || err?.message || 'No se pudo regenerar el código.', 'error');
  }
}

/** @param {object} deps */
export async function handleCreateRoom(deps) {
  await deps.saveUrlFromUi();
  if (!deps.getCloudSyncToken()) {
    deps.toast('Inicia sesión primero.', 'error');
    return;
  }
  const nameInput = deps.section.querySelector('[data-cloud-room-name]');
  const name = String(nameInput?.value || '').trim() || 'Turno ' + deps.normalizedSala;
  try {
    const data = await deps.getApi().createRoom({ name, sala: deps.normalizedSala });
    const room = data.room;
    setLeftTurnRoom(null);
    persistCloudRoom(deps, room);
    const dekOk = NUBE_E2EE_ENABLED
      ? await ensureRoomDek(deps.getApi(), room.id, room.code)
          .then(() => true)
          .catch(() => false)
      : false;
    await persistRoomDeks();
    deps.renderConnected(room);
    const encrypted = dekOk || !NUBE_E2EE_ENABLED;
    const suffix = encrypted ? '' : ' (sin cifrado — reintenta desde ⇄ si es necesario).';
    deps.toast('Sala creada: ' + room.code + suffix, encrypted ? 'success' : 'error');
  } catch (err) {
    deps.toast(err?.data?.message || err?.message || 'No se pudo crear la sala.', 'error');
  }
}

/** @param {object} deps */
export async function handleJoinRoom(deps) {
  await deps.saveUrlFromUi();
  if (!deps.getCloudSyncToken()) {
    deps.toast('Inicia sesión primero.', 'error');
    return;
  }
  const codeInput = deps.section.querySelector('[data-cloud-join-code]');
  const code = String(codeInput?.value || '').trim();
  if (!code) {
    deps.toast('Ingresa el código de sala.', 'error');
    return;
  }
  try {
    const room = await joinRoomByCode(deps, code, { fullPull: true });
    deps.toast('Unido a la sala ' + room.code + '.', 'success');
  } catch (err) {
    deps.toast(joinRoomErrorText(err), 'error');
  }
}

/** «Sala no encontrada» also covers a code an admin has since changed. */
export function joinRoomErrorText(err) {
  if (err?.data?.error === 'not_found') {
    return 'No hay ninguna sala con ese código. Revísalo; si un admin lo cambió, pide el nuevo.';
  }
  return err?.data?.message || err?.message || 'No se pudo unir a la sala.';
}

/**
 * The Worker's ensure-turn re-adds any caller, so autostart and the Conexión
 * bootstrap would undo «Salir». Record the left (sala, month); ensure-turn-room.mjs
 * skips it until the user joins again on purpose. Never blocks the leave.
 * @param {object} deps
 */
function rememberLeftTurnRoom(deps) {
  try {
    const snap = deps.getCloudSyncRoomSnapshot?.();
    const sala = normalizeCloudSala(snap?.sala || deps.normalizedSala || '');
    if (sala) setLeftTurnRoom({ sala, turnKey: snap?.turnKey || currentTurnKey() });
  } catch {
    /* no storage: the leave itself still stands */
  }
}

/** @param {object} deps */
export async function handleLeaveRoom(deps) {
  const roomId = deps.getCloudSyncRoomId();
  // Server first: if it still lists this user as a member, saying "Saliste"
  // would be a lie. "not_member" means the server already agrees.
  try {
    if (roomId) await deps.getApi().leaveRoom(roomId);
  } catch (err) {
    if (err?.data?.error !== 'not_member') {
      deps.toast(
        err?.data?.message || 'No se pudo salir de la sala. Revisa tu conexión e inténtalo de nuevo.',
        'error'
      );
      return;
    }
  }
  deps.stopRuntime();
  // Keep Nube auth (Recuérdame); only clear room membership.
  rememberLeftTurnRoom(deps);
  if (typeof deps.setCloudSyncRoomSnapshot === 'function') {
    deps.setCloudSyncRoomSnapshot(null);
  } else {
    deps.setCloudSyncRoomId('');
    deps.setCloudSyncRevision(0);
  }
  deps.onCloudRoomChange?.(false);
  deps.toast('Saliste de la sala en la nube.', 'info');
  deps.renderDisconnected();
}

/** @param {object} deps */
export async function handleLogout(deps) {
  const prevToken = deps.getCloudSyncToken();
  // Requests still in flight with the old token come back 403: that is this
  // sign-out, not an expired session.
  noteNubeSignedOut(prevToken);
  deps.stopRuntime();
  try { await deps.getApi().logout(); } catch { /* ignore */ }
  clearRoomDekCache();
  deps.clearCloudSyncSession();
  deps.setCloudUser(null);
  deps.onCloudRoomChange?.(false);
  rebuildPanelOnAuthChange(deps, prevToken);
  deps.renderDisconnected();
}

/** @param {(msg: string, kind?: string) => void} toast */
export async function handleOpenRotation(toast) {
  try {
    const { openConexionEquipoPanel } = await import('./panel-equipo-nav.mjs');
    await openConexionEquipoPanel({ toast });
  } catch {
    toast('No se pudo abrir equipos.', 'error');
  }
}

/** @param {object} deps */
export function renderAfterAuth(deps) {
  const roomId = deps.getCloudSyncRoomId();
  if (roomId) {
    const snap =
      typeof deps.getCloudSyncRoomSnapshot === 'function'
        ? deps.getCloudSyncRoomSnapshot()
        : null;
    // renderConnected starts the sync runtime — do not call startRuntime again.
    deps.renderConnected({
      id: roomId,
      revision: deps.getCloudSyncRevision(),
      sala: snap?.sala || normalizeCloudSala(deps.getUserSala()),
      code: snap?.code || '',
      turnKey: snap?.turnKey || '',
      name: snap?.name || '',
    });
  } else {
    deps.renderDisconnected();
  }
}
