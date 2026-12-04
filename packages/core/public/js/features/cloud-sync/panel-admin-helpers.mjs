
/** Session-only admin key for bootstrap (not persisted). */
let sessionAdminKey = '';

export function getSessionAdminKey() {
  return sessionAdminKey;
}

export function setSessionAdminKey(key) {
  sessionAdminKey = String(key || '').trim();
}
import { esc } from '../../dom-escape.mjs';
import { showConfirmDialog } from '../../ui-approval-card.mjs';

export const ROLE_LABELS = {
  member: 'Miembro',
  admin: 'Admin',
  program_admin: 'Admin programa',
};

/** @param {string} role */
export function fmtRole(role) {
  return ROLE_LABELS[role] || role || '—';
}

/**
 * Styled confirm dialog (replaces window.confirm). Resolves true/false.
 * @param {string} message
 * @returns {Promise<boolean>}
 */
export function confirmAction(message) {
  return showConfirmDialog({
    id: 'cloud-sync-admin-confirm',
    title: 'Confirmar acción',
    question: message,
    confirmLabel: 'Continuar',
    cancelLabel: 'Cancelar',
    // Administración is itself a modal nested in Conexión (--z-modal-nested) —
    // without this the confirm backdrop renders behind it (--z-modal, lower).
    stacked: true,
  });
}
