/**
 * «Avísame si…»: make a rule for one patient. The alert is for this computer only.
 * The watcher (avisame-watch.mjs) fires the rules.
 */
import { h, render } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';
import { Dialog } from '../../ui-kit/kit.jsx';
import { getPatients } from '../../app-state.mjs';
import { showToast } from '../../ui-toast.mjs';
import { Btn, Chip, Seg, useWardData } from './kit.jsx';
import { docs, putDoc, removeDoc } from './store.mjs';
import * as facts from './facts.mjs';
import { KIND, EVENTS, LIMITS, newId, makeRule, ruleText, alreadyPast } from './avisame-model.mjs';

const NAMES = Object.fromEntries(facts.KEYS);
const fail = (err, what) => { console.error('[ward] aviso', err); showToast(what, 'error'); };
const bed = (p) => `Cto. ${p.cuarto || '?'}${p.cama ? ' · Cama ' + p.cama : ''}`;

function RuleRow({ doc, name, onKill }) {
  const r = doc.body;
  const f = r.fired;
  return (
    <li class={f ? 'fired' : ''}>
      <span>
        {name ? <><strong>{name}</strong><br /></> : null}
        {ruleText(r)} <small>{f ? `Se cumplió${f.value != null ? `: ${r.k} ${f.value}` : ''}` : 'Avisa en esta computadora'}</small>
      </span>
      <button type="button" class="wp-x" aria-label="Quitar aviso" onClick={() => onKill(doc.id)}>×</button>
    </li>
  );
}

export function AvisameDialog({ patientId, onClose }) {
  useWardData([KIND]);
  const [form, setForm] = useState({ k: 'K', ev: null, op: LIMITS.K[0], v: String(LIMITS.K[1]) });
  const list = docs(KIND).filter((d) => d.body);
  const mine = list.filter((d) => String(d.body.patientId) === String(patientId));
  const patients = getPatients() || [];
  const p = patients.find((x) => String(x.id) === String(patientId));
  const others = list.filter((d) => String(d.body.patientId) !== String(patientId) && patients.some((x) => String(x.id) === String(d.body.patientId)));

  // A fired rule on this dialog is seen: also one whose save lands while the dialog is open, or if it closes at once.
  const unseen = mine.filter((d) => d.body.fired && !d.body.seen);
  useLayoutEffect(() => {
    Promise.all(unseen.map((d) => putDoc(KIND, d.id, { ...d.body, seen: true }))).catch((err) => console.error('[ward] aviso seen', err));
  }, [unseen.map((d) => d.id).join()]);

  const pick = (k) => setForm({ k, ev: null, op: LIMITS[k][0], v: String(LIMITS[k][1]) });
  const v = Number(String(form.v).replace(',', '.'));
  const valid = form.ev || (form.k && form.v !== '' && Number.isFinite(v));
  const last = form.k ? facts.latest(patientId, form.k) : null;
  const save = async () => {
    const rule = makeRule({ patientId, k: form.k, ev: form.ev, op: form.op, v }, facts.labSets(patientId), facts.cultures(patientId));
    if (!rule) return;
    try { await putDoc(KIND, newId(), rule); showToast('Aviso guardado.', 'success'); } catch (err) { fail(err, 'No se pudo guardar el aviso en esta computadora.'); }
  };
  const kill = (id) => removeDoc(KIND, id).catch((err) => fail(err, 'No se pudo quitar el aviso.'));

  return (
    <Dialog open title="Avísame si…" onClose={onClose} class="wp wp-alert" headClass="wp-cardhead">
      <p class="wp-mute">{p ? `${bed(p)} · ${p.nombre}` : 'Paciente'}</p>
      {mine.length ? <ul class="wp-rules">{mine.map((d) => <RuleRow key={d.id} doc={d} onKill={kill} />)}</ul> : null}
      <h4>Nuevo aviso</h4>
      <div class="wp-chips">
        {Object.keys(LIMITS).map((k) => <Chip key={k} on={form.k === k} title={NAMES[k]} onClick={() => pick(k)}>{k}</Chip>)}
        {EVENTS.map((e) => <Chip key={e} on={form.ev === e} onClick={() => setForm({ k: null, ev: e, op: 'sube', v: '0' })}>{e}</Chip>)}
      </div>
      {form.k ? (
        <div class="wp-cond">
          <b>{form.k}</b>
          <Seg label="Condición" value={form.op} onPick={(op) => setForm({ ...form, op })} items={[['sube', 'sube de'], ['baja', 'baja de']]} />
          <input class="wp-input wp-num" type="number" step="0.1" value={form.v} aria-label="Límite" onInput={(e) => setForm({ ...form, v: e.currentTarget.value })} />
          <span class="wp-mute">{last ? `Último: ${last.value}${alreadyPast(last.value, form.op, v) ? '. Ya lo pasa. Avisa con el próximo.' : ''}` : 'Sin valor todavía'}</span>
        </div>
      ) : null}
      <footer>
        <span class="wp-note">Un aviso no reemplaza revisar los labs.</span>
        <Btn primary disabled={!valid} onClick={save}>Guardar aviso</Btn>
      </footer>
      {others.length ? <><h4>Otros avisos de la sala</h4><ul class="wp-rules">{others.map((d) => {
        const o = patients.find((x) => String(x.id) === String(d.body.patientId));
        return <RuleRow key={d.id} doc={d} name={`${o.cuarto || '?'} · ${o.nombre}`} onKill={kill} />;
      })}</ul></> : null}
    </Dialog>
  );
}

let host = null;

/** @param {string} patientId */
export function openAvisame(patientId) {
  if (host) return;
  if (!patientId) { showToast('Abre un paciente primero.', 'info'); return; }
  host = document.createElement('div');
  document.body.append(host);
  const close = () => { render(null, host); host.remove(); host = null; };
  render(h(AvisameDialog, { patientId: String(patientId), onClose: close }), host);
}
