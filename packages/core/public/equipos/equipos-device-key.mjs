/* global btoa */
/**
 * This phone's Equipos key: made once at random and kept in localStorage. The server lets
 * only the phone that joined a queue spot (or took a device) leave, skip or return it.
 * Clearing site data makes a new key; the admin can then clear the old spot.
 */
export const DEVICE_KEY_STORAGE = 'rpc-equipos-device-key';

/** @param {Uint8Array} bytes */
function base64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * @param {{ storage?: Storage, cryptoImpl?: Crypto }} [deps]
 * @returns {string} 43 base64url characters (256 random bits)
 */
export function getEquiposDeviceKey({ storage = globalThis.localStorage, cryptoImpl = globalThis.crypto } = {}) {
  const saved = String(storage?.getItem(DEVICE_KEY_STORAGE) || '');
  if (/^[A-Za-z0-9_-]{43}$/.test(saved)) return saved;
  const key = base64Url(cryptoImpl.getRandomValues(new Uint8Array(32)));
  try {
    storage?.setItem(DEVICE_KEY_STORAGE, key);
  } catch {
    // Private mode / full storage: the key still works for this page load.
  }
  return key;
}
