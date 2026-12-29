/**
 * Infecciones: patients on an antibiotic, and the germs of the ward.
 * R+ counts and shows. It never recommends treatment.
 */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getPatients } from '../../app-state.mjs';
import { onLabHistoryRevision } from '../../lab-history-cache.mjs';
import { PageHead, Btn, Seg, Chip, Tag } from './kit.jsx';
import * as facts from './facts.mjs';
import { goLab } from './go-lab.mjs';
import { wardPatients, bedText } from './pedidos-model.mjs';
import { FILTERS, MIN_FOR_PERCENT, MAX_DRUGS, buildRows, filterRows, countRows, germTable, drugLabel } from './infecciones-model.mjs';

function gather() {
  try {
    return { entries: wardPatients(getPatients()).map((p) => ({ id: p.id, bed: bedText(p), name: p.nombre || '', abx: facts.antibiotics(p), cultures: facts.cultures(p.id) })) };
  } catch (err) {
    console.error('[ward] infecciones', err);
    return { entries: [], failed: true };
  }
}

function Patients({ rows, filter, setFilter }) {
  const counts = countRows(rows);
  const show = filterRows(rows, filter);
  return (
    <>
      <div class="wp-chips wp-filter">{FILTERS.map(([k, label]) => <Chip key={k} on={filter === k} onClick={() => setFilter(k)}>{label} {counts[k]}</Chip>)}</div>
      <div class="wp-card wp-table">
        <table>
          <thead><tr><th>Cama</th><th>Paciente</th><th>Antibiótico</th><th>Día</th><th>Cultivo</th><th /></tr></thead>
          <tbody>
            {show.map((r) => (
              <tr key={r.id}>
                <td>{r.bed}</td>
                <td>{r.name}</td>
                <td>{r.abx || <span class="wp-mute">Sin antibiótico</span>}</td>
                <td>{r.day == null ? <span class="wp-mute">{r.abx ? 'Sin dato' : ''}</span> : <span class={'wp-day' + (r.day >= 7 ? ' long' : '')}>Día {r.day}</span>}</td>
                <td>{r.cx ? <>{r.cx.text}{r.cx.tag ? <><br /><Tag tone={r.cx.tag === 'nuevo' ? 'ok' : 'wait'}>{r.cx.tagText}</Tag></> : null}</> : <span class="wp-mute">Sin cultivos</span>}</td>
                <td><Btn onClick={() => goLab(r.id, 'cult')}>Ver cultivos</Btn></td>
              </tr>
            ))}
          </tbody>
        </table>
        {show.length ? null : <p class="wp-empty">{rows.length ? 'Ningún paciente aquí.' : 'Ningún paciente tiene antibiótico ni cultivo por revisar en R+.'}</p>}
      </div>
    </>
  );
}

export function Germs({ entries }) {
  const t = germTable(entries);
  return (
    <>
      <div class="wp-card wp-table">
        <table class="wp-germ">
          <thead><tr><th>Germen</th><th>Aislamientos</th>{t.drugs.map((d) => <th key={d}>{drugLabel(d)}</th>)}</tr></thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.germ}>
                <td><i>{r.germ}</i></td>
                <td>{r.n}</td>
                {t.drugs.map((d) => {
                  const c = r.cells[d];
                  return <td key={d}>{c ? <><b>{c.s} de {c.t}</b>{c.pct != null ? <small>{c.pct} %</small> : null}</> : <span class="wp-mute">Sin dato</span>}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {t.rows.length ? null : <p class="wp-empty">Ningún paciente de R+ tiene un cultivo con germen.</p>}
      </div>
      <p class="wp-note">
        Cuenta los cultivos de los {t.patients} pacientes que están en R+ ahora; {t.withGerm} con germen. No incluye pacientes archivados ni cultivos que no estén en R+.
        Un aislamiento por germen y por paciente (el más reciente). «S de T»: sensibles entre los que tienen resultado de ese antibiótico.
        Con menos de {MIN_FOR_PERCENT} no se muestra porcentaje.{t.drugs.length === MAX_DRUGS ? ' Se muestran los ' + MAX_DRUGS + ' antibióticos más probados.' : ''} R+ solo cuenta. No recomienda tratamiento.
      </p>
    </>
  );
}

export default function Infecciones() {
  const [tab, setTab] = useState('pac');
  const [filter, setFilter] = useState('todos');
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const stop = onLabHistoryRevision(() => setRev((n) => n + 1));
    return () => { if (typeof stop === 'function') stop(); };
  }, []);
  const data = useMemo(gather, [rev]);
  const rows = useMemo(() => buildRows(data.entries, facts.today()), [data]);
  const tabs = <Seg label="Vista" value={tab} onPick={setTab} items={[['pac', 'Pacientes'], ['germ', 'Gérmenes de la sala']]} />;
  const sub = tab === 'germ' ? 'Cuántos aislamientos fueron sensibles, entre los pacientes de R+ ahora.' : rows.length + (rows.length === 1 ? ' paciente' : ' pacientes') + ' con antibiótico o cultivo. Primero el que lleva más días.';
  return (
    <>
      <PageHead title="Infecciones" sub={sub}>{tabs}</PageHead>
      {data.failed ? <p class="wp-empty">No se pudieron leer los cultivos. Abre Laboratorio y vuelve a intentar.</p> : tab === 'germ' ? <Germs entries={data.entries} /> : <Patients rows={rows} filter={filter} setFilter={setFilter} />}
    </>
  );
}
