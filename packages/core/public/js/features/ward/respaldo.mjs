/**
 * Backup of the archive as one web page locked with a password. It opens in any browser,
 * without R+: in some years nobody may have this program.
 */
import { toBase64 } from '../cloud-sync/crypto.mjs';
import { dateShort, expedienteTexto, resumenTexto } from './memoria-model.mjs';

const ROUNDS = 600_000;

/** Runs inside the saved page: everything it needs is in it. */
function viewer() {
  const el = (id) => document.getElementById(id);
  const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const box = JSON.parse(el('box').textContent);
  let rows = [];
  const paint = () => {
    const q = el('q').value.trim().toLowerCase();
    const hits = rows.filter((r) => (r.titulo + ' ' + r.texto).toLowerCase().includes(q));
    el('n').textContent = hits.length + ' de ' + rows.length + ' pacientes';
    el('list').replaceChildren(...hits.map((r) => {
      const d = document.createElement('details');
      const s = document.createElement('summary');
      const p = document.createElement('pre');
      s.textContent = r.titulo;
      p.textContent = r.texto;
      d.append(s, p);
      return d;
    }));
  };
  el('q').addEventListener('input', paint);
  el('f').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    el('msg').textContent = 'Abriendo…';
    try {
      const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(el('p').value), 'PBKDF2', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytes(box.salt), iterations: box.rounds, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      const zipped = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.ct));
      rows = await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
      el('f').hidden = true;
      el('open').hidden = false;
      paint();
    } catch {
      el('msg').textContent = 'La contraseña no abre este respaldo.';
    }
  });
}

/** @param {{ resumen: object, expediente: object }[]} items @param {string} password @returns {Promise<string>} the page */
export async function backupPage(items, password, labNames, now = Date.now()) {
  const rows = items.map(({ resumen: r, expediente }) => ({
    titulo: [r.nombre, 'Registro ' + (r.registro || 'sin registro'), r.salida, dateShort(r.at)].join(' · '),
    texto: resumenTexto(r, null, labNames) + '\n\n' + expedienteTexto(expediente || {}),
    datos: { resumen: r, expediente },
  }));
  // ponytail: the whole backup is one block in memory; split it by month if a year passes ~200 MB
  const zipped = await new Response(new Blob([JSON.stringify(rows)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ROUNDS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const box = { salt: toBase64(salt), iv: toBase64(iv), rounds: ROUNDS, ct: toBase64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, zipped)) };
  return `<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Respaldo de la memoria del servicio</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:820px;margin:40px auto;padding:0 20px}input,button{font:inherit;padding:6px 12px}pre{white-space:pre-wrap;font:inherit}summary{cursor:pointer;padding:6px 0;font-weight:600}</style>
<h1>Memoria del servicio</h1><p>Respaldo del ${dateShort(now)}. Tiene datos de pacientes.</p>
<form id="f"><label>Contraseña <input id="p" type="password" autofocus></label> <button>Abrir</button> <span id="msg" role="status"></span></form>
<div id="open" hidden><input id="q" type="search" placeholder="Buscar" aria-label="Buscar"> <span id="n"></span><div id="list"></div></div>
<script type="application/json" id="box">${JSON.stringify(box)}</script><script>(${viewer.toString()})()</script></html>`;
}
