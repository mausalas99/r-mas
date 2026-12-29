/**
 * Pedidos: what to order for tomorrow, and what ordered for today has arrived.
 * R+ keeps the list on this computer. It does not place the order in SOME.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { getPatients } from '../../app-state.mjs';
import { showToast } from '../../ui-toast.mjs';
import { PageHead, Btn, Seg, Chip, Tag, useWardData } from './kit.jsx';
import { doc, docs, loadDocs, putDoc, removeDoc } from './store.mjs';
import * as facts from './facts.mjs';
import {
  KIND, STUDIES, addDays, orderId, toggleLab, addOtro, removeOtro, mergeOrders,
  arrived, copyText, oldIds, wardPatients, bedText, isEmpty,
} from './pedidos-model.mjs';

// One write at a time, so two quick clicks cannot overwrite each other.
let chain = Promise.resolve();
function save(day, patientId, make) {
  chain = chain.then(async () => {
    const id = orderId(day, patientId);
    const next = make(doc(KIND, id));
    if (next === undefined) return;
    if (next === null) { if (doc(KIND, id)) await removeDoc(KIND, id); } else await putDoc(KIND, id, next);
  }).catch((err) => {
    console.error('[ward] pedido', err);
    showToast('No se pudo guardar el pedido en esta computadora.', 'error');
  });
  return chain;
}

async function updateLabs() {
  try {
    const mod = await (await import('../../lazy-feature-routes.mjs')).ensureLabsLoaded();
    mod.openLabRepoBatchModal();
  } catch (err) {
    console.error('[ward] actualizar labs', err);
    showToast('No se pudo abrir Actualizar labs.', 'error');
  }
}

function Tomorrow({ patients, day }) {
  const total = patients.reduce((n, p) => { const b = doc(KIND, orderId(day, p.id)); return n + (b ? b.labs.length + b.otros.length : 0); }, 0);
  const copy = () => {
    const rows = patients.map((p) => ({ cuarto: p.cuarto, nombre: p.nombre, body: doc(KIND, orderId(day, p.id)) }));
    navigator.clipboard.writeText(copyText(rows)).then(() => showToast('Lista copiada.', 'success'), () => showToast('No se pudo copiar la lista.', 'error'));
  };
  const repeat = async () => {
    const today = addDays(day, -1);
    let n = 0;
    for (const p of patients) {
      await save(day, p.id, (to) => { const m = mergeOrders(doc(KIND, orderId(today, p.id)), to); if (m) n += 1; return m || undefined; });
    }
    showToast(n ? `Se agregaron pedidos de ${n} ${n === 1 ? 'paciente' : 'pacientes'}.` : 'No hay pedidos de hoy que agregar.', n ? 'success' : 'info');
  };
  return (
    <>
      <div class="wp-actions wp-sub">
        <span class="wp-mute">{total ? `${total} estudios marcados para mañana` : 'Toca lo que hay que pedir mañana.'}</span>
        <Btn onClick={repeat}>Repetir lo de hoy</Btn>
        <Btn primary disabled={!total} onClick={copy}>Copiar lista</Btn>
      </div>
      <div class="wp-card wp-table"><table>
        <thead><tr><th>Cuarto</th><th>Paciente</th><th>Labs</th><th>Otro estudio</th></tr></thead>
        <tbody>{patients.map((p) => {
          const b = doc(KIND, orderId(day, p.id)) || { labs: [], otros: [] };
          return (
            <tr key={p.id}>
              <td>{bedText(p)}</td><td>{p.nombre}</td>
              <td><div class="wp-chips">{STUDIES.map((s) => <Chip key={s} on={b.labs.includes(s)} onClick={() => save(day, p.id, (cur) => toggleLab(cur, s))}>{s}</Chip>)}</div></td>
              <td><div class="wp-chips">
                {b.otros.map((o, i) => <span key={o} class="wp-tag">{o}<button type="button" class="wp-x" aria-label={'Quitar ' + o} onClick={() => save(day, p.id, (cur) => removeOtro(cur, i))}>×</button></span>)}
                <OtroInput name={p.nombre} onAdd={(t) => save(day, p.id, (cur) => addOtro(cur, t) || undefined)} />
              </div></td>
            </tr>
          );
        })}</tbody>
      </table>{patients.length ? null : <p class="wp-empty">No hay pacientes en la lista.</p>}</div>
      <p class="wp-note">R+ no hace el pedido en el SOME. Esta es tu lista para pedirlo.</p>
    </>
  );
}

function OtroInput({ name, onAdd }) {
  const ref = useRef(null);
  const add = () => { const t = ref.current.value.trim(); if (!t) return; ref.current.value = ''; onAdd(t); };
  return <input ref={ref} class="wp-input wp-mini" aria-label={'Otro estudio para ' + name} placeholder="Agregar" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} onBlur={add} />;
}

/** @returns {{ rows: any[], missing: number }} */
export function todayRows(patients, day) {
  let missing = 0;
  const rows = patients.map((p) => {
    const body = doc(KIND, orderId(day, p.id));
    if (isEmpty(body)) return null;
    const sets = facts.labSets(p.id).filter((s) => facts.dayOf(s) === day).map((s) => s.resLabs);
    const labs = body.labs.map((s) => ({ s, ok: arrived(sets, s) }));
    missing += labs.filter((l) => !l.ok).length;
    return { p, labs, otros: body.otros };
  }).filter(Boolean);
  return { rows, missing };
}

export function Today({ rows }) {
  return (
    <div class="wp-card wp-table"><table>
      <thead><tr><th>Cuarto</th><th>Paciente</th><th>Estudios</th></tr></thead>
      <tbody>{rows.map(({ p, labs, otros }) => (
        <tr key={p.id}>
          <td>{bedText(p)}</td><td>{p.nombre}</td>
          <td>{labs.map(({ s, ok }) => <Tag key={s} tone={ok ? 'ok' : 'wait'}>{s} {ok ? 'llegó' : 'no ha llegado'}</Tag>)}{otros.map((o) => <Tag key={o}>{o}</Tag>)}</td>
        </tr>
      ))}</tbody>
    </table>{rows.length ? null : <p class="wp-empty">No hay pedidos para hoy. Se marcan en la pestaña «Para mañana».</p>}</div>
  );
}

export default function Pedidos() {
  useWardData([KIND]);
  const [tab, setTab] = useState('manana');
  useEffect(() => {
    loadDocs(KIND).then((list) => Promise.all(oldIds(list, facts.today()).map((id) => removeDoc(KIND, id))))
      .catch((err) => console.error('[ward] purge pedidos', err));
  }, []);
  const today = facts.today();
  const patients = wardPatients(getPatients());
  const { rows, missing } = todayRows(patients, today);
  docs(KIND); // redraw is driven by useWardData
  return (
    <div class="wp-pedidos">
      <PageHead title="Pedidos de la sala" sub={tab === 'hoy' ? 'Lo que se pidió para hoy. R+ marca lo que ya llegó.' : 'Lo que vas a pedir mañana.'}>
        <Seg label="Pedidos" value={tab} onPick={setTab} items={[['manana', 'Para mañana'], ['hoy', 'De hoy' + (missing ? ` · faltan ${missing}` : '')]]} />
        {tab === 'hoy' ? <Btn primary onClick={updateLabs}>Actualizar labs</Btn> : null}
      </PageHead>
      {tab === 'hoy' ? <Today rows={rows} /> : <Tomorrow patients={patients} day={addDays(today, 1)} />}
    </div>
  );
}
