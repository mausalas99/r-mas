/** Historia: the last days of the open patient, one column each. R+ shows what it has. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { onLabHistoryRevision } from '../../lab-history-cache.mjs';
import { showToast } from '../../ui-toast.mjs';
import { storage } from '../../storage.js';
import { openProcedureAgendaModal } from '../agenda.mjs';
import { openTendEventComposeModal } from '../tendencias-event-compose.mjs';
import * as ev from '../eventualidades-store.mjs';
import { PageHead, Btn, Chip, Tag } from './kit.jsx';
import * as facts from './facts.mjs';
import { goLab } from './go-lab.mjs';
import { bedText } from './pedidos-model.mjs';
import { buildHistoria, tableText, short, sentence, DEFAULT_KEYS } from './historia-model.mjs';

const NAMES = Object.fromEntries(facts.KEYS);

/** «Eritrocitos, 2 U» · «Biopsia: riñón» · «Paracentesis» */
function eventName(e) {
  const kind = ev.resolveEventualidadKind(e);
  const detail = sentence(ev.deriveEventualidadDetail(e));
  if (kind === 'transfusion' && e.transfusionProduct) return ev.TRANSFUSION_PRODUCT_LABELS[e.transfusionProduct] + (detail ? ', ' + detail : '');
  return kind === 'biopsia' && !/biopsia/i.test(detail) ? 'Biopsia: ' + detail : detail;
}

/** Events of the patient (the same ones the trends show) plus their procedures in Agenda, oldest first. */
function procedures(patientId) {
  const patient = facts.getPatient(patientId);
  const events = ((patient && patient.eventualidades && patient.eventualidades.entries) || [])
    .filter((e) => e && (e.kind || ev.resolveEventualidadKind(e) !== 'otro') && !isNaN(new Date(e.at))) // a free note with no kind stays in Eventualidades
    .map((e) => ({ id: 'ev:' + e.id, name: eventName(e), at: new Date(e.at), time: '' }));
  const agenda = storage.getScheduledProcedures().filter((e) => e && String(e.patientId) === String(patientId) && !isNaN(new Date(e.start)))
    .map((e) => { const at = new Date(e.start); return { id: e.id, name: e.procedure || 'Procedimiento', at, time: at.toTimeString().slice(0, 5) }; });
  return events.concat(agenda).sort((a, b) => a.at - b.at).map((p) => ({ ...p, day: facts.today(p.at) }));
}

function openProc(patientId, id) {
  if (!id.startsWith('ev:')) return openProcedureAgendaModal(id);
  const entry = ev.findEventualidadEntry(facts.getPatient(patientId).eventualidades, id.slice(3));
  if (entry) openTendEventComposeModal({ entry });
}

function gather(patientId, keys, procs) {
  const patient = facts.getPatient(patientId);
  if (!patient) return null;
  return buildHistoria({
    today: facts.today(), stay: facts.stay(patient, patientId), abx: facts.antibiotics(patient), cultures: facts.cultures(patientId),
    temps: facts.maxTempByDay(patient), sets: facts.labSets(patientId), keys, names: NAMES, procs,
  });
}

function Cell({ c, patientId }) {
  if (c.kind === 'empty') return <td colSpan={c.span} />;
  if (c.kind === 'none') return <td colSpan={c.span} class="wp-mute">{c.text}</td>;
  if (c.kind === 'tags') return <td colSpan={c.span} class={c.back ? 'wp-back' : ''}>{c.items.map((i) => (i.id
    ? <button key={i.id} type="button" class="wp-tag wp-proc" title={i.title} onClick={() => openProc(patientId, i.id)}>{i.text}</button>
    : <Tag key={i.text} tone={i.tone || ''} title={i.text}>{i.text}</Tag>))}</td>;
  if (c.kind === 'cx') return <td colSpan={c.span} class={c.back ? 'wp-back' : ''}>{c.items.map((i) => <span key={i.text} class={'wp-cx ' + i.tone} title={i.title}>{i.text}</span>)}</td>;
  if (c.kind === 'abx') return <td colSpan={c.span}><div class="wp-abx" title={c.text} style={c.pre ? { '--pre': (c.pre / c.span) * 100 + '%' } : undefined}>{c.text}</div></td>;
  const cls = 'wp-val' + (c.out ? ' bad' : '');
  return <td colSpan={c.span}>{c.key ? <button type="button" class={cls} onClick={() => goLab(patientId, 'labs')}>{c.text}</button> : <span class={cls}>{c.text}</span>}</td>;
}

function copy(model) {
  navigator.clipboard.writeText(tableText(model)).then(() => showToast('Tabla copiada.', 'success'), () => showToast('No se pudo copiar la tabla.', 'error'));
}

export default function Historia({ patientId }) {
  const [keys, setKeys] = useState(DEFAULT_KEYS);
  const [procsOn, setProcsOn] = useState(true);
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const again = () => setRev((n) => n + 1);
    const stop = onLabHistoryRevision(again);
    ['rpc:agenda-changed', 'rpc:eventualidades-changed'].forEach((name) => document.addEventListener(name, again));
    return () => { ['rpc:agenda-changed', 'rpc:eventualidades-changed'].forEach((name) => document.removeEventListener(name, again)); if (typeof stop === 'function') stop(); };
  }, []);
  const patient = facts.getPatient(patientId);
  const procs = useMemo(() => procedures(patientId), [patientId, rev]);
  const next = procs.filter((p) => p.day > facts.today());
  const model = useMemo(() => {
    try { return gather(patientId, keys, procsOn ? procs : null); } catch (err) { console.error('[ward] historia', err); return null; }
  }, [patientId, keys, procs, procsOn, rev]);
  const toggle = (k) => setKeys((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : facts.KEYS.map(([id]) => id).filter((id) => cur.includes(id) || id === k)));
  const when = model && !model.empty ? ' · del ' + short(model.days[0]) + ' al ' + short(model.days[model.days.length - 1]) : '';
  const seg = (
    <div class="wp-seg wp-hoy" role="group" aria-label="Vista">
      <button type="button" aria-pressed="false" data-ward-page="">Hoy</button>
      <button type="button" aria-pressed="true">Historia</button>
    </div>
  );
  return (
    <>
      <PageHead title={patient ? patient.nombre || 'Paciente' : 'Paciente'} sub={patient ? bedText(patient) + when : ''}>
        {seg}
        {model && !model.empty ? <Btn onClick={() => copy(model)}>Copiar tabla</Btn> : null}
        <Btn primary data-ward-page="documentos">Resumen de egreso</Btn>
      </PageHead>
      {!model || model.empty ? <p class="wp-empty">Este paciente todavía no tiene labs, signos ni tratamientos en R+.</p> : (
        <>
          <div class="wp-chips wp-filter">
            <Chip on={procsOn} onClick={() => setProcsOn(!procsOn)}>Procedimientos</Chip>
            {facts.KEYS.map(([k, name]) => <Chip key={k} on={keys.includes(k)} onClick={() => toggle(k)}>{name}</Chip>)}
            <button type="button" class="wp-add" onClick={() => openTendEventComposeModal({ kind: 'procedimiento' })}>+ Procedimiento</button>
          </div>
          <div class="wp-card wp-line">
            <table>
              <thead><tr><th />{model.days.map((d) => <th key={d} scope="col" class={d === facts.today() ? 'is-today' : ''}>{d === facts.today() ? 'Hoy' : short(d)}</th>)}</tr></thead>
              <tbody>{model.rows.map((r, i) => <tr key={i}><th scope="row">{r.label}</th>{r.cells.map((c, j) => <Cell key={j} c={c} patientId={patientId} />)}</tr>)}</tbody>
            </table>
          </div>
          {procsOn && next.length ? <p class="wp-note">Próximos: {next.map((p) => sentence(p.name) + ', ' + (short(p.day) + ' ' + p.time).trim()).join('. ')}.</p> : null}
          <p class="wp-note">
            {model.truncated ? 'Se ven los últimos 14 días. ' + (model.exact ? 'Ingreso: ' : 'Primer dato: ') + short(model.from) + '. ' : ''}
            Rojo es fuera de rango. Toca un valor para ver los labs.
          </p>
        </>
      )}
    </>
  );
}
