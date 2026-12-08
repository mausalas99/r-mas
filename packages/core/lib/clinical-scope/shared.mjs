/** @param {unknown} value */
export function normalizeServiceKey(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

/** @param {Date|string|undefined} value @param {string|undefined} [fallbackIso] */
export function toMillis(value, fallbackIso) {
  if (value instanceof Date) return value.getTime();
  if (value != null && value !== '') return new Date(String(value)).getTime();
  if (fallbackIso) return new Date(String(fallbackIso)).getTime();
  return NaN;
}

/** id → shown name, set from Ajustes › Servicio. Empty in apps that never set it. */
let wardLabels = new Map();

/** @param {Record<string, string>} labels */
export function setClinicalWardLabels(labels) {
  wardLabels = new Map(Object.entries(labels || {}));
}

/**
 * Shown name of a ward. Stored data keeps the ward id; a rename in Ajustes changes only this.
 * @param {unknown} id
 */
export function clinicalWardLabel(id) {
  const key = String(id ?? '');
  return wardLabels.get(key) || key;
}
