/**
 * Security properties of the Nube client crypto, not just round-trips:
 * - a fresh 12-byte IV on every encryption (AES-GCM nonce reuse breaks both secrecy and integrity);
 * - any change to iv, ct or tag is rejected, never decrypted into something else;
 * - the envelope is standard AES-256-GCM (checked with node:crypto, an independent implementation),
 *   so a round-trip through our own code cannot hide a wrong mode or a missing tag;
 * - wraps of the room key carry their own salt/IV/ephemeral key, and tampering is rejected;
 * - on pull, a tampered field stays locked instead of failing the pull or leaking.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, webcrypto } from 'node:crypto';
import {
  generateWrapSalt,
  deriveWrapKey,
  generateDek,
  wrapDek,
  unwrapDek,
  exportDekRaw,
  encryptValue,
  decryptValue,
  importAdminPublicKey,
  importAdminPrivateKey,
  wrapDekForAdmin,
  unwrapDekForAdmin,
} from './crypto.mjs';
import { encryptOpsForPush, decryptOpsFromPull, hasLockedOpValue } from './cloud-sync-crypto-wire.mjs';

const b64 = (s) => Buffer.from(s, 'base64');
const toB64 = (buf) => Buffer.from(buf).toString('base64');
/** Returns base64 `s` with byte `i` (negative = from the end) XOR-ed by 0x01. */
function flipByte(s, i) {
  const buf = b64(s);
  const at = i < 0 ? buf.length + i : i;
  buf[at] ^= 0x01;
  return toB64(buf);
}

const PATIENT = { nota: 'Paciente con disnea, SatO2 88%', registro: '2026-001234' };

describe('encryptValue: nonce and ciphertext properties', () => {
  it('uses a fresh 12-byte IV every time, so the same value never encrypts the same way twice', async () => {
    const dek = await generateDek();
    const ivs = new Set();
    const cts = new Set();
    for (let i = 0; i < 200; i += 1) {
      const env = await encryptValue(dek, PATIENT);
      assert.equal(b64(env.iv).length, 12);
      ivs.add(env.iv);
      cts.add(env.ct);
    }
    assert.equal(ivs.size, 200, 'an IV was reused under one key');
    assert.equal(cts.size, 200, 'identical ciphertexts reveal that two values are equal');
  });

  it('the ciphertext contains no plaintext and carries a 16-byte tag', async () => {
    const dek = await generateDek();
    const env = await encryptValue(dek, PATIENT);
    const plain = Buffer.from(JSON.stringify(PATIENT), 'utf8');
    const ct = b64(env.ct);
    assert.equal(ct.length, plain.length + 16);
    for (const needle of ['disnea', '2026-001234', 'nota']) {
      assert.equal(ct.includes(Buffer.from(needle)), false, needle);
    }
  });

  it('is standard AES-256-GCM: node:crypto decrypts what we encrypt, and we decrypt what it encrypts', async () => {
    const dek = await generateDek();
    const key = b64(await exportDekRaw(dek));
    assert.equal(key.length, 32);

    const env = await encryptValue(dek, PATIENT);
    const ct = b64(env.ct);
    const d = createDecipheriv('aes-256-gcm', key, b64(env.iv));
    d.setAuthTag(ct.subarray(-16));
    const out = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).toString('utf8');
    assert.deepEqual(JSON.parse(out), PATIENT);

    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const c = createCipheriv('aes-256-gcm', key, iv);
    const body = Buffer.concat([c.update(JSON.stringify({ fc: 72 }), 'utf8'), c.final(), c.getAuthTag()]);
    assert.deepEqual(await decryptValue(dek, { enc: 1, iv: toB64(iv), ct: toB64(body) }), { fc: 72 });
  });
});

describe('decryptValue: any tampering is rejected', () => {
  it('a flipped bit anywhere in the ciphertext body or tag, or in the IV, fails authentication', async () => {
    const dek = await generateDek();
    const env = await encryptValue(dek, PATIENT);
    const ctLen = b64(env.ct).length;
    for (const i of [0, Math.floor(ctLen / 2), ctLen - 17, ctLen - 16, ctLen - 1]) {
      await assert.rejects(decryptValue(dek, { ...env, ct: flipByte(env.ct, i) }), `ct byte ${i}`);
    }
    for (const i of [0, 11]) {
      await assert.rejects(decryptValue(dek, { ...env, iv: flipByte(env.iv, i) }), `iv byte ${i}`);
    }
  });

  it('a truncated tag, a missing tag, or an IV taken from another envelope is rejected', async () => {
    const dek = await generateDek();
    const env = await encryptValue(dek, PATIENT);
    const other = await encryptValue(dek, PATIENT);
    const ct = b64(env.ct);
    await assert.rejects(decryptValue(dek, { ...env, ct: toB64(ct.subarray(0, -1)) }));
    await assert.rejects(decryptValue(dek, { ...env, ct: toB64(ct.subarray(0, -16)) }));
    await assert.rejects(decryptValue(dek, { ...env, iv: other.iv }));
  });
});

describe('room key wrap (join code + salt)', () => {
  it('salts are 16 random bytes; each wrap gets its own IV and ciphertext', async () => {
    const salts = new Set(Array.from({ length: 50 }, () => generateWrapSalt()));
    assert.equal(salts.size, 50);
    for (const s of salts) assert.equal(b64(s).length, 16);

    const dek = await generateDek();
    const wrapKey = await deriveWrapKey('ABC234', generateWrapSalt());
    const a = await wrapDek(dek, wrapKey);
    const b = await wrapDek(dek, wrapKey);
    assert.notEqual(a.iv, b.iv);
    assert.notEqual(a.ct, b.ct);
    assert.equal(b64(a.iv).length, 12);
  });

  it('the wrapped key is not the raw key, and unwraps to exactly the same key', async () => {
    const dek = await generateDek();
    const salt = generateWrapSalt();
    const wrapped = await wrapDek(dek, await deriveWrapKey('ABC234', salt));
    const raw = b64(await exportDekRaw(dek));
    assert.equal(b64(wrapped.ct).includes(raw), false);
    const back = await unwrapDek(wrapped, await deriveWrapKey('ABC234', salt));
    assert.equal(await exportDekRaw(back), await exportDekRaw(dek));
  });

  it('the right code with another salt, a code differing in one letter, or a tampered wrap all fail', async () => {
    const dek = await generateDek();
    const salt = generateWrapSalt();
    const wrapped = await wrapDek(dek, await deriveWrapKey('ABC234', salt));
    await assert.rejects(unwrapDek(wrapped, await deriveWrapKey('ABC234', generateWrapSalt())));
    await assert.rejects(unwrapDek(wrapped, await deriveWrapKey('ABC235', salt)));
    const right = await deriveWrapKey('ABC234', salt);
    await assert.rejects(unwrapDek({ ...wrapped, ct: flipByte(wrapped.ct, 0) }, right));
    await assert.rejects(unwrapDek({ ...wrapped, ct: flipByte(wrapped.ct, -1) }, right));
    await assert.rejects(unwrapDek({ ...wrapped, iv: flipByte(wrapped.iv, 0) }, right));
  });
});

describe('admin rescue wrap', () => {
  async function adminPair() {
    const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
    return {
      pub: await importAdminPublicKey(toB64(await webcrypto.subtle.exportKey('raw', pair.publicKey))),
      priv: await importAdminPrivateKey(toB64(await webcrypto.subtle.exportKey('pkcs8', pair.privateKey))),
    };
  }

  it('every wrap uses a new ephemeral key and IV', async () => {
    const dek = await generateDek();
    const { pub } = await adminPair();
    const a = await wrapDekForAdmin(dek, pub);
    const b = await wrapDekForAdmin(dek, pub);
    assert.notEqual(a.ephemeralPubKey, b.ephemeralPubKey);
    assert.notEqual(a.iv, b.iv);
    assert.notEqual(a.ct, b.ct);
  });

  it('a tampered ciphertext, IV or swapped ephemeral key is rejected', async () => {
    const dek = await generateDek();
    const { pub, priv } = await adminPair();
    const w = await wrapDekForAdmin(dek, pub);
    const other = await wrapDekForAdmin(dek, pub);
    assert.equal(await exportDekRaw(await unwrapDekForAdmin(w, priv)), await exportDekRaw(dek));
    await assert.rejects(unwrapDekForAdmin({ ...w, ct: flipByte(w.ct, 3) }, priv));
    await assert.rejects(unwrapDekForAdmin({ ...w, iv: flipByte(w.iv, 3) }, priv));
    await assert.rejects(unwrapDekForAdmin({ ...w, ephemeralPubKey: other.ephemeralPubKey }, priv));
  });
});

describe('pull: a tampered field stays locked', () => {
  it('decryptOpsFromPull leaves a tampered envelope as ciphertext and still opens the others', async () => {
    const dek = await generateDek();
    const pushed = await encryptOpsForPush(dek, [
      { path: 'entries/p1/note', value: { text: 'estable' }, updatedAt: 't1', actorId: 'a1' },
      { path: 'entries/p2/note', value: { text: 'grave' }, updatedAt: 't1', actorId: 'a1' },
    ]);
    for (const op of pushed) {
      assert.equal(JSON.stringify(op).includes('estable') || JSON.stringify(op).includes('grave'), false);
    }
    const tampered = { ...pushed[1], value: { ...pushed[1].value, ct: flipByte(pushed[1].value.ct, 0) } };
    const pulled = await decryptOpsFromPull(dek, [pushed[0], tampered]);
    assert.deepEqual(pulled[0].value, { text: 'estable' });
    assert.deepEqual(pulled[1].value, tampered.value, 'kept as the ciphertext it arrived as');
    assert.equal(hasLockedOpValue([pulled[1]]), true);
    assert.equal(hasLockedOpValue([pulled[0]]), false);
  });
});
