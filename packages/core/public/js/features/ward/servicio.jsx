/** Servicio: «Memoria» (search the archive) and «Informe» (month numbers). Reads only the archive. */
import { useEffect, useMemo, useState } from 'preact/hooks';
import { getPatients } from '../../app-state.mjs';
import { clinicalSessionContext } from '../../clinical-session-context.mjs';
import { effectiveClinicalRank, hasProgramAdminPrivileges } from '../../clinical-privileges-rules.mjs';
import { showToast } from '../../ui-toast.mjs';
import { PageHead, Btn, Seg, useWardData } from './kit.jsx';
import { archivo, reconcileArchivo } from './archivo.mjs';
import { archivoNube, readExpediente, shareArchivo } from './nube-archivo.mjs';
import { RespaldoDialog } from './respaldo-dialog.jsx';
import { RecordView } from './archivo-view.jsx';
import { KEYS } from './facts.mjs';
import { abxText, canExport, dateShort, dueBefore, exportTsv, expedienteTexto, germsOf, monthShort, oldRecords, optionsOf, searchArchive } from './memoria-model.mjs';
import { buildInforme, cambios, informeTsv, monthName, monthsOf } from './informe-model.mjs';

/** What the numbers cover, said plainly. */
function honest() {
  const n = archivoNube();
  if (!n.shared && !n.seq) return 'Solo pacientes que salieron de esta computadora.';
  if (!n.shared) return 'Sin conexión con Nube: pueden faltar los más recientes.';
  return 'Pacientes que salieron de todo el servicio.' + (n.locked ? ' Faltan los de otra sala: llegan cuando alguien de allá entre a la tuya.' : '');
}
const rules = { effectiveClinicalRank, hasProgramAdminPrivileges };

function copyText(text, ok) {
  navigator.clipboard.writeText(text).then(() => showToast(ok, 'success'), () => showToast('No se pudo copiar.', 'error'));
}

function Chart({ r }) {
  const [text, setText] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    readExpediente(r.id).then((e) => live && setText(e ? expedienteTexto(e) : ''), (err) => { console.warn('[ward] chart', err); if (live) setError(err.message || 'No se pudo abrir el expediente.'); });
    return () => { live = false; };
  }, [r.id]);
  if (error) return <p class="wp-note" role="alert">{error}</p>;
  if (text == null) return <p class="wp-note">Cargando…</p>;
  return <section class="wp-card wp-paper"><h4>Expediente guardado</h4><div class="wp-body">{text || 'El expediente guardado está vacío.'}</div></section>;
}

function Detail({ r, onBack }) {
  const [full, setFull] = useState(false);
  return (
    <>
      <PageHead title={r.nombre || 'Paciente'} sub={'Registro ' + (r.registro || 'sin registro') + (r.edad ? ' · ' + r.edad + ' años' : '')}>
        <Btn onClick={onBack}>Volver a la búsqueda</Btn>
        {full ? null : <Btn primary data-full onClick={() => setFull(true)}>Ver expediente completo</Btn>}
      </PageHead>
      <section class="wp-card wp-paper"><RecordView r={r} keys={KEYS} /></section>
      {full ? <Chart r={r} /> : null}
      <p class="wp-note">Solo para leer.</p>
    </>
  );
}

function Memoria() {
  const [f, setF] = useState({ q: '', area: '', germ: '', med: '', months: 6 });
  const [open, setOpen] = useState(null);
  const all = archivo();
  const opts = optionsOf(all);
  const hits = useMemo(() => searchArchive(all, f), [all.length, f]);
  const user = clinicalSessionContext.user;
  const old = oldRecords(all);
  const before = dueBefore();
  const saved = archivoNube().backup;
  const [backup, setBackup] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const row = all.find((r) => r.id === open);
  if (row) return <Detail r={row} onBack={() => setOpen(null)} />;
  const pick = (k, label, list, all_) => (
    <label class="wp-pick">{label}
      <select class="wp-input" value={f[k]} onChange={set(k)}><option value="">{all_}</option>{list.map((v) => <option key={v}>{v}</option>)}</select>
    </label>
  );
  return (
    <>
      <PageHead title="Memoria del servicio" sub="Pacientes que ya salieron de tu lista.">
        {canExport(user, rules) ? <Btn primary data-export disabled={!hits.length} onClick={() => copyText(exportTsv(hits), 'Tabla sin nombres copiada.')}>Exportar sin nombres</Btn> : null}
      </PageHead>
      {hasProgramAdminPrivileges(user) && old.length ? (
        <section class="wp-card wp-purge" role="status">
          <div><b>{old.length} {old.length === 1 ? 'expediente tiene' : 'expedientes tienen'} más de 2 años</b>
            <p>{saved && saved.before === before ? 'Ya tienes el respaldo. Nube los borra a partir del ' + dateShort(saved.purgeAt) + '.' : 'Descarga el respaldo. Sin respaldo no se borra nada.'}</p></div>
          <Btn primary data-backup onClick={() => setBackup(true)}>Descargar respaldo</Btn>
        </section>
      ) : null}
      {backup ? <RespaldoDialog old={old} before={before} onClose={() => setBackup(false)} /> : null}
      <div class="wp-search">
        <input class="wp-input" type="search" value={f.q} onInput={set('q')} placeholder="Nombre, registro, diagnóstico, germen o medicamento" aria-label="Buscar en la memoria" />
        {pick('area', 'Área', opts.areas, 'Todas')}{pick('germ', 'Germen', opts.germs, 'Todos')}{pick('med', 'Medicamento', opts.meds, 'Todos')}
        <Seg label="Periodo" items={[['1', 'Este mes'], ['6', '6 meses'], ['12', '1 año'], ['0', 'Todo']]} value={String(f.months)} onPick={(v) => setF({ ...f, months: +v })} />
      </div>
      {all.length ? (
        <>
          <p class="wp-count"><b>{hits.length} {hits.length === 1 ? 'paciente coincide' : 'pacientes coinciden'}.</b></p>
          <div class="wp-card wp-table">{hits.length ? (
            <table class="wp-germ"><thead><tr><th>Paciente</th><th>Área y a cargo</th><th>Diagnóstico</th><th>Germen</th><th>Antibiótico</th><th>Salida</th><th></th></tr></thead>
              <tbody>{hits.map((r) => (
                <tr key={r.id}>
                  <td>{r.nombre}<small>{r.registro}</small></td>
                  <td>{r.area}<small>{r.by}</small></td>
                  <td>{(r.dx || []).join('; ')}</td>
                  <td>{germsOf(r).join(', ') || <span class="wp-mute">Ninguno</span>}</td>
                  <td>{abxText(r) || <span class="wp-mute">Ninguno</span>}</td>
                  <td>{monthShort(r.at)}<small>{r.salida}</small></td>
                  <td><Btn data-open={r.id} onClick={() => setOpen(r.id)}>Abrir</Btn></td>
                </tr>))}</tbody></table>
          ) : <p class="wp-empty">Nadie coincide. Quita un filtro o busca otra palabra.</p>}</div>
        </>
      ) : <p class="wp-empty">Todavía no hay nadie. {honest()}</p>}
      {all.length ? <p class="wp-note">{honest()}</p> : null}
    </>
  );
}

function Stat({ title, value, delta, unit = '' }) {
  const text = delta == null ? 'Sin mes anterior' : delta === 0 ? 'Igual que el mes anterior' : `${Math.abs(delta)} ${delta > 0 ? 'más' : 'menos'} que el mes anterior`;
  return <div class="wp-card wp-stat"><span>{title}</span><b>{value == null ? '—' : value + unit}</b><small>{text}</small></div>;
}

function Bars({ title, rows }) {
  return (
    <section class="wp-card"><h4>{title}</h4>
      {rows.length ? rows.map(([n, v]) => <div class="wp-bar" key={n}><span>{n}</span><i><u style={{ width: (v / rows[0][1]) * 100 + '%' }} /></i><b>{v}</b></div>) : <p class="wp-mute">Sin datos este mes.</p>}
    </section>
  );
}

function Informe() {
  const all = archivo();
  const months = monthsOf(all);
  const [pickKey, setPick] = useState('');
  if (!months.length) return <><PageHead title="Informe del servicio" /><p class="wp-empty">Todavía no hay datos. {honest()}</p></>;
  const key = months.includes(pickKey) ? pickKey : months[0];
  const inf = buildInforme(all, key);
  const d = cambios(all, key) || {};
  const nowKey = monthsOf([{ at: Date.now() }])[0];
  return (
    <div class="wp-rep">
      <PageHead title="Informe del servicio" sub={key === nowKey ? 'Mes en curso, todavía cambia' : 'Mes completo'}>
        <Seg label="Mes" items={months.slice(0, 6).map((m) => [m, monthName(m)])} value={key} onPick={setPick} />
        <Btn primary data-copy onClick={() => copyText(informeTsv(inf), 'Tabla copiada.')}>Copiar tabla</Btn>
      </PageHead>
      <div class="wp-stats">
        {inf.ingresos != null ? <Stat title="Ingresos" value={inf.ingresos} delta={d.ingresos} /> : null}
        <Stat title="Altas" value={inf.altas} delta={d.altas} />
        <Stat title="Traslados" value={inf.traslados} delta={d.traslados} />
        <Stat title="Defunciones" value={inf.defunciones} delta={d.defunciones} />
        <Stat title="Estancia media" value={inf.estancia} delta={d.estancia} unit=" días" />
      </div>
      <div class="wp-half">
        <Bars title="Diagnósticos más frecuentes" rows={inf.dx} />
        <Bars title="Gérmenes aislados" rows={inf.germs} />
        <section class="wp-card"><h4>Salidas por área</h4>
          <table class="wp-mini-t"><thead><tr><th></th><th>Altas</th><th>Traslados</th><th>Defunciones</th></tr></thead>
            <tbody>{inf.areas.map((a) => <tr key={a[0]}>{a.map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody></table>
        </section>
      </div>
      <p class="wp-note">{honest()} El diagnóstico es texto libre: la cuenta es aproximada. {inf.ingresos != null ? 'Ingresos cuenta solo a quienes ya salieron.' : ''}</p>
    </div>
  );
}

export default function Page() {
  useWardData(['archivo', 'archivo-nube']);
  const [, redraw] = useState(0);
  const [tab, setTab] = useState('memoria');
  useEffect(() => {
    const live = getPatients().filter((p) => p && !p.archived).map((p) => p.id);
    reconcileArchivo(live).catch((err) => console.error('[ward] reconcile', err)).then(shareArchivo).then(() => redraw((n) => n + 1));
  }, []);
  return (
    <>
      <div class="wp-svc-tabs"><Seg label="Servicio" items={[['memoria', 'Memoria'], ['informe', 'Informe']]} value={tab} onPick={setTab} /></div>
      {tab === 'memoria' ? <Memoria /> : <Informe />}
    </>
  );
}
