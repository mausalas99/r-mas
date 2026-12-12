/* global Request */
/**
 * A 500 tells the client what kind of failure it was, never the raw message: a D1 error
 * can carry SQL, row values or stored ciphertext.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import worker, { publicServerErrorMessage } from './worker-app.mjs';
import { handleEquiposApi } from '../../equipos-worker/src/routes.js';

const SECRET = "D1_ERROR: no such column: password_hash in SELECT * FROM users WHERE username = 'dra.gomez'";
const throwingDb = (message) => ({
  prepare() {
    throw new Error(message);
  },
});

describe('unhandled errors are not echoed to the client', () => {
  it('sync worker: a D1 failure returns a generic message that keeps only the D1_ERROR marker', async () => {
    const res = await worker.fetch(
      new Request('https://x/api/sync/v1/auth/me', { headers: { Authorization: 'Bearer tok' } }),
      { DB: throwingDb(SECRET), WORKER_DATA_KEY: 'cd'.repeat(32) },
      { waitUntil() {} }
    );
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.equal(body.error, 'internal_error');
    assert.equal(body.message, 'Error interno del servidor (D1_ERROR). Se reintentará.');
    assert.equal(JSON.stringify(body).includes('password_hash') || JSON.stringify(body).includes('dra.gomez'), false);
    assert.equal(res.headers.get('X-Content-Type-Options'), 'nosniff');
  });

  it('publicServerErrorMessage hides everything but the D1_ERROR marker', () => {
    assert.equal(publicServerErrorMessage('TypeError: x is undefined at /src/a.js:1'), 'Error interno del servidor.');
    assert.match(publicServerErrorMessage(SECRET), /D1_ERROR/);
    assert.doesNotMatch(publicServerErrorMessage(SECRET), /users|password|gomez/);
  });

  it('equipos worker: an unexpected failure returns a generic message', async () => {
    const res = await handleEquiposApi(new Request('https://x/api/equipos/v1/board/stamp', { headers: { 'x-equipos-token': 'tok' } }), { DB: throwingDb('R2 bucket photos/abc.jpg secret-token-123') }, '/board/stamp');
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.deepEqual(body, { error: 'server_error', message: 'Error interno del servidor.' });
  });
});
