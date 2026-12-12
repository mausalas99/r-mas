/**
 * A new desktop account asks for its ward when it signs up: the sync server lets an
 * account into a ward's room only once an admin approved that ward.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    clear: () => m.clear(),
  };
}
globalThis.localStorage = memoryStorage();
globalThis.sessionStorage = memoryStorage();

const { registerCloudDuringOnboarding } = await import('./register-during-onboarding.mjs');

function captureAuthBodies() {
  const bodies = {};
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const path = ['/auth/register', '/auth/login'].find((p) => u.endsWith(p));
    if (path) {
      bodies[path] = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ token: 'tok', user: { id: 'u1' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    // Stop the flow right after sign-in: what follows is not under test here.
    throw new TypeError('synthetic stop');
  };
  return bodies;
}

const base = { username: 'dra_x', displayName: 'Dra X', sala: 'UCI', password: 'clave-segura-123' };

describe('desktop onboarding sign-up', () => {
  it('a new account asks for the ward it picked', async () => {
    const bodies = captureAuthBodies();
    await registerCloudDuringOnboarding({ ...base, mode: 'register' });
    assert.equal(bodies['/auth/register']?.requestedSala, 'UCI');
  });

  it('signing in to an existing account files no request', async () => {
    const bodies = captureAuthBodies();
    await registerCloudDuringOnboarding({ ...base, mode: 'login' });
    assert.ok(bodies['/auth/login'], 'login was called');
    assert.equal('requestedSala' in bodies['/auth/login'], false);
  });
});
