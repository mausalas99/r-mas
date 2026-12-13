/* global btoa, TextEncoder */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isJpeg, savePhotoFromBase64 } from './photos.js';
import { sqliteD1 as sqliteD1For } from '../../sync-worker/src/test-sqlite-d1.mjs';

// The sync Worker's D1 test adapter, on this Worker's schema/*.sql.
const sqliteD1 = () => sqliteD1For(new URL('../schema/', import.meta.url));

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const text = (s) => b64([...new TextEncoder().encode(s)]);

function bucket() {
  const puts = [];
  return { puts, async put(key, body, opts) { puts.push({ key, body, opts }); } };
}

describe('photo upload type check', () => {
  it('isJpeg accepts the JPEG signature only', () => {
    assert.equal(isJpeg(JPEG), true);
    assert.equal(isJpeg(Uint8Array.from([0x89, 0x50, 0x4e, 0x47])), false, 'PNG');
    assert.equal(isJpeg(new TextEncoder().encode('<svg onload=alert(1)>')), false);
    assert.equal(isJpeg(Uint8Array.from([0xff, 0xd8])), false, 'too short');
  });

  it('a JPEG (raw or data URL) is stored as image/jpeg', async () => {
    const db = sqliteD1();
    for (const input of [b64(JPEG), `data:image/jpeg;base64,${b64(JPEG)}`]) {
      const r2 = bucket();
      const id = await savePhotoFromBase64(input, { deviceType: 'lumify', photoKind: 'pickup' }, r2, db);
      assert.equal(r2.puts.length, 1);
      assert.equal(r2.puts[0].opts.httpMetadata.contentType, 'image/jpeg');
      assert.ok(db.sqlite.prepare('SELECT id FROM equipos_photos WHERE id = ?').get(id));
    }
  });

  it('HTML, SVG or PNG sent as a photo is refused and nothing is stored', async () => {
    for (const input of [
      text('<html><script>alert(1)</script></html>'),
      `data:image/jpeg;base64,${text('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')}`,
      b64([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    ]) {
      const db = sqliteD1();
      const r2 = bucket();
      await assert.rejects(
        savePhotoFromBase64(input, { deviceType: 'lumify', photoKind: 'pickup' }, r2, db),
        (err) => err.code === 'photo_invalid'
      );
      assert.equal(r2.puts.length, 0);
      assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM equipos_photos').get().n, 0);
    }
  });
});
