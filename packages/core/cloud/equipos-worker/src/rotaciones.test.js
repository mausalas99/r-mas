/* global Request -- Node 18+ has the Fetch API; the Worker tests build real Requests. */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  EQUIPOS_ROTACIONES,
  equiposRotacionLabels,
  loadEquiposRotaciones,
  normalizeEquiposRotation,
  parseEquiposRotaciones,
  resetEquiposRotaciones,
} from './constants.js';
import { handleEquiposApi } from './routes.js';

/** D1 stub for equipos_rotaciones: SELECT all, DELETE, INSERT via batch. */
function fakeD1(rows = [], { fail = false } = {}) {
  const state = { rows: [...rows], reads: 0 };
  const stmt = (sql, args = []) => ({
    sql,
    args,
    async all() {
      state.reads += 1;
      if (fail) throw new Error('D1_ERROR: no such table: equipos_rotaciones');
      return { results: [...state.rows].sort((a, b) => a.position - b.position) };
    },
    bind: (...a) => stmt(sql, a),
  });
  return {
    state,
    prepare: (sql) => stmt(String(sql)),
    async batch(list) {
      for (const s of list) {
        if (s.sql.startsWith('DELETE')) state.rows = [];
        else state.rows.push({ name: s.args[0], label: s.args[1], position: s.args[2] });
      }
      return [];
    },
  };
}

afterEach(() => resetEquiposRotaciones());

describe('equipos ward list from D1', () => {
  it('loads the saved list; a ward added in Ajustes passes validation', async () => {
    assert.equal(normalizeEquiposRotation('Sala Norte'), '');
    const DB = fakeD1([
      { name: 'Sala 1', label: 'Sala 1', position: 0 },
      { name: 'Sala Norte', label: 'Sala Norte', position: 1 },
    ]);
    await loadEquiposRotaciones(DB, 1_000_000);
    assert.equal(normalizeEquiposRotation('Sala Norte'), 'Sala Norte');
    assert.equal(normalizeEquiposRotation('Torre HU'), '', 'a ward not on the saved list is refused');
    await loadEquiposRotaciones(DB, 1_010_000);
    assert.equal(DB.state.reads, 1, 'reads D1 at most once a minute per isolate');
  });

  it('keeps the code list when the table is missing (before the D1 upgrade)', async () => {
    await loadEquiposRotaciones(fakeD1([], { fail: true }), 2_000_000);
    assert.equal(normalizeEquiposRotation('Torre HU'), 'Torre HU');
    await loadEquiposRotaciones(fakeD1([]), 3_000_000);
    assert.equal(normalizeEquiposRotation('Torre HU'), 'Torre HU', 'an empty table is not a list');
  });

  it('parses only a clean list', () => {
    assert.equal(parseEquiposRotaciones([]), null);
    assert.equal(parseEquiposRotaciones([{ id: 'A' }, { id: 'A' }]), null);
    assert.equal(parseEquiposRotaciones([{ id: 'x'.repeat(61) }]), null);
    assert.deepEqual(parseEquiposRotaciones([{ id: ' Eme ', label: 'Urgencias' }]), [{ id: 'Eme', label: 'Urgencias' }]);
  });

  it('admin PUT /admin/rotaciones stores the list; it needs the admin key', async () => {
    const DB = fakeD1();
    const env = { DB, EQUIPOS_ADMIN_KEY: 'synthetic-admin-key' };
    const body = JSON.stringify({ rotaciones: [{ id: 'Sala 1', label: 'Sala 1' }, { id: 'Eme', label: 'Urgencias' }] });
    const put = (headers) =>
      handleEquiposApi(new Request('https://x/api/equipos/v1/admin/rotaciones', { method: 'PUT', headers, body }), env, '/admin/rotaciones');

    assert.equal((await put({})).status, 403);
    assert.equal(DB.state.rows.length, 0);

    const res = await put({ 'X-Equipos-Admin-Key': 'synthetic-admin-key' });
    assert.equal(res.status, 200);
    assert.deepEqual(DB.state.rows.map((r) => r.name), ['Sala 1', 'Eme']);
    assert.deepEqual([...EQUIPOS_ROTACIONES], ['Sala 1', 'Eme']);
    assert.equal(equiposRotacionLabels().find((r) => r.id === 'Eme').label, 'Urgencias');
  });
});
