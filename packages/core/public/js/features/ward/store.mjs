/**
 * Ward records on this computer (table ward_docs): study orders, alert rules,
 * Word forms, archive. Only the archive goes to Nube (nube-archivo.mjs).
 * Read with `await loadDocs(kind)`, then `docs(kind)` is in memory and sync.
 */
var cache = new Map();
var listeners = new Set();

function api() {
  return (typeof window !== 'undefined' && window.electronAPI) || {};
}

function check(res) {
  if (!res || res.ok !== true) throw new Error((res && res.error) || 'No se pudo guardar en esta computadora.');
  return res;
}

function changed(kind) {
  listeners.forEach(function (fn) { fn(kind); });
}

/** @param {string} kind @returns {Promise<{ id: string, updatedAt: number, body: any }[]>} */
export async function loadDocs(kind) {
  if (!cache.has(kind)) {
    var rows = api().dbWardDocsList ? check(await api().dbWardDocsList(kind)).rows : [];
    if (!cache.has(kind)) {
      cache.set(kind, new Map(rows.map(function (r) { return [r.id, r]; })));
      changed(kind);
    }
  }
  return docs(kind);
}

/** What is in memory. Empty until loadDocs(kind) ends. */
export function docs(kind) {
  return Array.from((cache.get(kind) || new Map()).values());
}

/** @param {string} kind @param {string} id */
export function doc(kind, id) {
  var row = cache.get(kind) && cache.get(kind).get(String(id));
  return row ? row.body : null;
}

/** Full charts: too big to keep every one in memory. Read them with readDocOnce. */
var BIG = 'expediente';

/** Saves first, then shows it: a failed write must not look saved. */
export async function putDoc(kind, id, body) {
  if (kind !== BIG) await loadDocs(kind);
  check(await api().dbWardDocsPut({ kind: kind, id: String(id), body: body }));
  if (kind === BIG) return;
  cache.get(kind).set(String(id), { id: String(id), updatedAt: Date.now(), body: body });
  changed(kind);
}

export async function removeDoc(kind, id) {
  if (kind !== BIG) await loadDocs(kind);
  check(await api().dbWardDocsRemove({ kind: kind, id: String(id) }));
  if (kind === BIG) return;
  cache.get(kind).delete(String(id));
  changed(kind);
}

/** One big record that must not stay in memory (a full chart). */
export async function readDocOnce(kind, id) {
  return check(await api().dbWardDocsGet({ kind: kind, id: String(id) })).body;
}

/** @param {(kind: string) => void} fn @returns {() => void} stop */
export function onDocs(fn) {
  listeners.add(fn);
  return function () { listeners.delete(fn); };
}
