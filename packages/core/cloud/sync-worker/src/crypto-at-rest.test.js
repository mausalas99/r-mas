/* global TextEncoder -- Node has the WHATWG encoding globals. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createDecipheriv } from 'node:crypto';
import {
  encryptJson,
  decryptJson,
  encodeRoomState,
  decodeRoomState,
  __test,
} from './crypto-at-rest.js';

describe('crypto-at-rest', () => {
  it('encodeRoomState round-trips AES-256-GCM', async () => {
    const env = { WORKER_DATA_KEY: 'ab'.repeat(32) };
    const obj = { hello: 'world', n: 1 };
    const { ciphertext, iv, storageBytes } = await encodeRoomState(env, obj);
    assert.equal(iv.byteLength, 12);
    assert.ok(storageBytes > 0);
    const plainPrefix = new TextEncoder().encode(JSON.stringify(obj)).slice(0, 4);
    assert.notDeepEqual(Array.from(ciphertext.slice(0, 4)), Array.from(plainPrefix)); // not plain JSON
    const decoded = await decodeRoomState(env, ciphertext, iv);
    assert.deepEqual(decoded, obj);
  });

  it('decodeRoomState still reads legacy AES-GCM blobs', async () => {
    const env = { WORKER_DATA_KEY: 'ab'.repeat(32) };
    const obj = { legacy: true, entries: [] };
    const { ciphertext, iv } = await encryptJson(env, obj);
    const decoded = await decryptJson(env, ciphertext, iv);
    assert.deepEqual(decoded, obj);
  });

  it('decodeRoomState accepts JSON returned as a string (D1 quirk)', async () => {
    const obj = { sala: 'Sala 2', entries: [] };
    const raw = JSON.stringify(obj);
    const decoded = await decodeRoomState({}, raw, '');
    assert.deepEqual(decoded, obj);
  });

  it('toUint8Array accepts number[] BLOB shape', () => {
    const bytes = __test.toUint8Array([0x7b, 0x7d]);
    assert.equal(bytes.byteLength, 2);
    assert.equal(bytes[0], 0x7b);
  });

  it('legacy AES round-trip via decryptJson', async () => {
    const env = { WORKER_DATA_KEY: 'cd'.repeat(32) };
    const obj = { hello: 'world' };
    const { ciphertext, iv } = await encryptJson(env, obj);
    const decoded = await decryptJson(env, ciphertext, iv);
    assert.deepEqual(decoded, obj);
  });

});

describe('crypto-at-rest: security properties of the room snapshot', () => {
  const KEY = 'ab'.repeat(32);
  const env = { WORKER_DATA_KEY: KEY };
  const ROOM = { sala: 'MI', entries: [{ nombre: 'Paciente Prueba', nota: 'disnea, SatO2 88%' }] };
  const flip = (bytes, i) => {
    const out = Uint8Array.from(bytes);
    out[i < 0 ? out.length + i : i] ^= 0x01;
    return out;
  };

  it('every save uses a fresh 12-byte IV and a different ciphertext', async () => {
    const ivs = new Set();
    const cts = new Set();
    for (let i = 0; i < 100; i += 1) {
      const { ciphertext, iv } = await encodeRoomState(env, ROOM);
      assert.equal(iv.byteLength, 12);
      ivs.add(Buffer.from(iv).toString('hex'));
      cts.add(Buffer.from(ciphertext).toString('hex'));
    }
    assert.equal(ivs.size, 100, 'an IV was reused under WORKER_DATA_KEY');
    assert.equal(cts.size, 100);
  });

  it('is standard AES-256-GCM under WORKER_DATA_KEY (checked with node:crypto) and hides the plaintext', async () => {
    const { ciphertext, iv } = await encodeRoomState(env, ROOM);
    const ct = Buffer.from(ciphertext);
    assert.equal(ct.includes(Buffer.from('Paciente Prueba')), false);
    assert.equal(ct.includes(Buffer.from('disnea')), false);
    const d = createDecipheriv('aes-256-gcm', Buffer.from(KEY, 'hex'), iv);
    d.setAuthTag(ct.subarray(-16));
    const plain = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).toString('utf8');
    assert.deepEqual(JSON.parse(plain), ROOM);
  });

  it('a flipped bit in the ciphertext, tag or IV is rejected, never returned as a state', async () => {
    const { ciphertext, iv } = await encodeRoomState(env, ROOM);
    for (const i of [1, Math.floor(ciphertext.length / 2), -16, -1]) {
      await assert.rejects(decodeRoomState(env, flip(ciphertext, i), iv), `ct byte ${i}`);
    }
    for (const i of [0, 11]) {
      await assert.rejects(decodeRoomState(env, ciphertext, flip(iv, i)), `iv byte ${i}`);
    }
    await assert.rejects(decodeRoomState(env, ciphertext.subarray(0, -1), iv), 'truncated tag');
  });

  it('a different WORKER_DATA_KEY cannot read it, even right after the first key was used (key cache)', async () => {
    const { ciphertext, iv } = await encodeRoomState(env, ROOM);
    assert.deepEqual(await decodeRoomState(env, ciphertext, iv), ROOM);
    await assert.rejects(decodeRoomState({ WORKER_DATA_KEY: 'cd'.repeat(32) }, ciphertext, iv));
    assert.deepEqual(await decodeRoomState(env, ciphertext, iv), ROOM, 'the original key still works afterwards');
  });

  it('refuses to encrypt with a missing or malformed WORKER_DATA_KEY instead of storing plaintext', async () => {
    for (const bad of [undefined, '', 'ab'.repeat(16), 'ab'.repeat(33)]) {
      await assert.rejects(encodeRoomState({ WORKER_DATA_KEY: bad }, ROOM), /WORKER_DATA_KEY/);
    }
  });
});
