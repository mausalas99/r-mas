import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { DEVICE_KEY_STORAGE, getEquiposDeviceKey } from './equipos-device-key.mjs';
import { normalizeDeviceKey } from '../../cloud/equipos-worker/src/device-key.js';

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

describe('this phone\'s Equipos key', () => {
  it('is made once, kept, and has the form the server accepts', () => {
    const storage = memoryStorage();
    const key = getEquiposDeviceKey({ storage, cryptoImpl: webcrypto });
    assert.match(key, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(normalizeDeviceKey(key), key);
    assert.equal(storage.getItem(DEVICE_KEY_STORAGE), key);
    assert.equal(getEquiposDeviceKey({ storage, cryptoImpl: webcrypto }), key);
  });

  it('two phones get different keys', () => {
    const a = getEquiposDeviceKey({ storage: memoryStorage(), cryptoImpl: webcrypto });
    const b = getEquiposDeviceKey({ storage: memoryStorage(), cryptoImpl: webcrypto });
    assert.notEqual(a, b);
  });

  it('a damaged saved value is replaced, not sent', () => {
    const storage = memoryStorage();
    storage.setItem(DEVICE_KEY_STORAGE, 'bad');
    const key = getEquiposDeviceKey({ storage, cryptoImpl: webcrypto });
    assert.notEqual(key, 'bad');
    assert.equal(storage.getItem(DEVICE_KEY_STORAGE), key);
  });

  it('works when storage refuses to save (private mode)', () => {
    const storage = { getItem: () => null, setItem: () => { throw new Error('QuotaExceeded'); } };
    assert.match(getEquiposDeviceKey({ storage, cryptoImpl: webcrypto }), /^[A-Za-z0-9_-]{43}$/);
  });
});
