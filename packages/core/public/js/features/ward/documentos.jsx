/** Documents of one patient: the service's own Word forms and the discharge summary. */
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { PageHead, Btn, useWardData } from './kit.jsx';
import { docs, doc, putDoc, removeDoc } from './store.mjs';
import { KEYS, getPatient, labSets, value, latest, antibiotics, cultures, diagnoses, stay, today, daysBetween } from './facts.mjs';
import { AUTO, ASK, unknownTags, tagMessage, autoValues, fillPlan, leftMessage, pieces, wordName, dmy } from './documentos-model.mjs';
import { SOURCES, labTable, stayDays, buildEgreso, missingMessage, egresoText } from './egreso-model.mjs';
import { readDocx, fillDocx, toB64, fromB64, MAX_BYTES } from './docx-formato.mjs';
import { egresoDocx } from './egreso-docx.mjs';
import { getMedRecetaByPatient, getNotes } from '../../app-state.mjs';
import { buildMedEgresoListLines } from '../medications-egreso-text.mjs';
import { manejoDiaOpts } from '../medications-utils.mjs';
import { copyToClipboardSafe } from '../soap-estado.mjs';
import { showSavedDocToast } from '../../document-export-client.mjs';
import { showToast } from '../../ui-toast.mjs';
import { openConfirm } from '../workbench/confirm.mjs';

var tagList = AUTO.concat(ASK);
var errText = (e) => (e && e.message) || 'No se pudo hacer.';

/** Writes the .docx where notes go (the app's saved-documents folder) and says so. */
async function saveWord(fileName, bytes) {
  var api = typeof window !== 'undefined' && window.electronAPI;
  if (!api || !api.saveExportedDocument) { showToast('Crear Word solo funciona en la app de escritorio.', 'error'); return; }
  try {
    var data = await api.saveExportedDocument({ fileName: fileName, buffer: bytes });
    showSavedDocToast({ showToast: showToast }, 'Documento guardado', data, fileName);
  } catch (e) { showToast('Error: ' + errText(e), 'error'); }
}

/** Left list. `children` go under the list (the egreso sources). */
export function DocList({ forms, sel, onPick, children }) {
  return (
    <aside class="wp-card wp-list">
      <button type="button" data-form="egreso" aria-current={sel === 'egreso' ? 'true' : undefined} onClick={() => onPick('egreso')}>Resumen de egreso</button>
      <h4 class="wp-gap">Formatos del servicio</h4>
      {forms.length ? null : <p class="wp-empty">Aún no hay formatos.</p>}
      {forms.map((f) => <button key={f.id} type="button" data-form={f.id} aria-current={sel === f.id ? 'true' : undefined} onClick={() => onPick(f.id)}>{f.body.name}</button>)}
      <Btn data-new onClick={() => onPick('nuevo')}>Agregar formato</Btn>
      {children}
    </aside>
  );
}

/** One form: its text, values R+ knows in green, inputs for the rest. */
export function FormView({ form, parsed, auto, own, onOwn }) {
  var plan = fillPlan(form.tags, auto, own);
  if (!parsed) return <section class="wp-card wp-paper"><h3>{form.name}</h3><p class="wp-empty">Abriendo el Word…</p></section>;
  return (
    <section class="wp-card wp-paper">
      <h3>{form.name}</h3>
      <div class="wp-body">{parsed.text.split('\n').map((line, i) => (
        <div key={i}>{pieces(line).map((p, j) => {
          if (p.text != null) return p.text;
          if (plan.known.has(p.tag)) return <mark key={j}>{plan.values[p.tag]}</mark>;
          return <input key={j} class="wp-fill" data-key={p.tag} value={own[p.tag] || ''} placeholder={AUTO.includes(p.tag) ? 'sin dato en R+' : p.tag} aria-label={p.tag} onInput={(e) => onOwn(p.tag, e.currentTarget.value)} />;
        })}</div>
      ))}</div>
    </section>
  );
}

/** Add a form: pick the Word, see its tags. `file` = { tags } once read. */
export function NewFormView({ name, file, error, onName, onFile, onSave }) {
  var bad = file ? unknownTags(file.tags) : [];
  var msg = error || (file ? tagMessage(file.tags) : '');
  return (
    <section class="wp-card">
      <h4>Formato nuevo</h4>
      <p class="wp-note">Elige tu Word (.docx, máximo 5 MB). R+ guarda tu archivo tal cual y solo llena las etiquetas que escribas, como {'{{nombre}}'}.</p>
      <input class="wp-input" data-name value={name} aria-label="Nombre del formato" placeholder="Nombre del formato" onInput={(e) => onName(e.currentTarget.value)} />
      <p><input type="file" data-file accept=".docx" aria-label="Archivo Word" onChange={(e) => onFile(e.currentTarget.files && e.currentTarget.files[0])} /></p>
      <p class={'wp-msg' + (error || bad.length ? ' err' : '')} role="status">{msg}</p>
      <h4>Etiquetas que puedes escribir en tu Word</h4>
      <div class="wp-chips">{tagList.map((k) => <span key={k} class="wp-tag">{'{{' + k + '}}'}</span>)}</div>
      <p class="wp-note">Las de la primera fila las llena R+ si tiene el dato. Las demás las escribes tú aquí.</p>
      <p><Btn primary data-saveform disabled={!file || !!bad.length || !name.trim()} onClick={onSave}>Guardar formato</Btn></p>
    </section>
  );
}

/** Egreso sources (checkboxes), under the list. */
export function EgresoSources({ sources, cut, onToggle }) {
  return (
    <>
      <h4 class="wp-gap">De dónde sale</h4>
      {sources.map(([k, t]) => <label key={k} class="wp-src"><input type="checkbox" checked={!cut[k]} onChange={() => onToggle(k)} />{t}</label>)}
    </>
  );
}

/** The discharge summary on paper + the fields the resident fills. */
export function EgresoView({ egreso, draft, rx, exact, guess, onDraft }) {
  return (
    <section class="wp-card wp-paper">
      <h3>Resumen clínico de egreso</h3>
      {egreso.head.map((h, i) => <p key={i} class="wp-mute">{h}</p>)}
      {exact ? null : (
        <p class="wp-note">
          <label>R+ no tiene la fecha de ingreso.{guess ? ' Vio datos desde el ' + dmy(guess) + '. ' : ' '}Confírmala:{' '}
            <input class="wp-fill" type="date" data-egr="ingreso" value={draft.ingreso || ''} aria-label="Fecha de ingreso" onInput={(e) => onDraft({ ingreso: e.currentTarget.value }, false)} onChange={(e) => onDraft({ ingreso: e.currentTarget.value }, true)} /></label>
        </p>
      )}
      {egreso.sections.map((s) => (
        <div key={s.key}>
          <h4 class="wp-gap">{s.title}</h4>
          {s.key === 'rx' ? (
            <>
              <textarea class="wp-input" rows={3} data-egr="rx" placeholder="Escribe los medicamentos de egreso" aria-label="Receta de egreso" value={rx} onInput={(e) => onDraft({ rx: e.currentTarget.value }, false)} onChange={(e) => onDraft({ rx: e.currentTarget.value }, true)} />
              {draft.rx === undefined && rx ? <p class="wp-mute">Viene de Manejo. Revisa qué sigue en casa.</p> : null}
            </>
          ) : s.table && s.table.length ? (
            <table class="wp-mini-t">
              <thead><tr><th></th><th>Ingreso</th><th>Máximo</th><th>Último</th></tr></thead>
              <tbody>{s.table.map((r) => <tr key={r[0]}>{r.map((v, i) => <td key={i}>{v}</td>)}</tr>)}</tbody>
            </table>
          ) : s.lines.map((l, i) => <p key={i}>{l}</p>)}
        </div>
      ))}
      <h4 class="wp-gap">Cita de control</h4>
      <input class="wp-fill" type="date" data-egr="cita" value={draft.cita || ''} aria-label="Fecha de la cita" onInput={(e) => onDraft({ cita: e.currentTarget.value }, false)} onChange={(e) => onDraft({ cita: e.currentTarget.value }, true)} />
      <p class="wp-note">{missingMessage(egreso.missing)} R+ no inventa lo que falta. Es un borrador: revísalo antes de firmar.</p>
    </section>
  );
}

function newId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2);
}

/** Everything the egreso needs, read from the app. */
function egresoInput(patientId, draft) {
  var patient = getPatient(patientId);
  var st = patient ? stay(patient, patientId) : null;
  var ingreso = st && st.exact ? st.from : draft.ingreso || '';
  var block = (getMedRecetaByPatient() || {})[patientId];
  var rxAuto = block && block.items ? buildMedEgresoListLines(block.items, manejoDiaOpts(block.fechaActualizacion), 'full').join('\n') : '';
  var rx = draft.rx === undefined ? rxAuto : draft.rx;
  var t = today();
  var sets = labSets(patientId);
  return {
    exact: !!(st && st.exact), guess: st && !st.exact ? st.from : '', rx: rx,
    input: {
      patient: patient, today: t, ingreso: ingreso, days: ingreso ? stayDays(ingreso, t, daysBetween) : null,
      dx: diagnoses(patient), abx: antibiotics(patient), cx: cultures(patientId),
      labRows: labTable(sets, KEYS, value), rx: rx, cita: draft.cita || '', cut: draft.cut || {},
    },
  };
}

/** @param {{ patientId: string }} props */
export default function Documentos({ patientId }) {
  useWardData(['formato', 'egreso']);
  var [sel, setSel] = useState('egreso');
  var [own, setOwn] = useState({});
  var [parsed, setParsed] = useState(null);
  var [draftNew, setDraftNew] = useState({ name: '', file: null, error: '' });
  var forms = docs('formato').slice().sort((a, b) => a.body.name.localeCompare(b.body.name, 'es'));
  var form = forms.find((f) => f.id === sel);
  var [draft, setDraft] = useState(doc('egreso', patientId) || {});
  // Before the screen paints: nothing typed for one patient may show on the next.
  useLayoutEffect(() => { setDraft(doc('egreso', patientId) || {}); setOwn({}); }, [patientId]);
  useEffect(() => {
    setParsed(null);
    if (!form) return undefined;
    var live = true;
    readDocx(fromB64(form.body.fileB64)).then((p) => { if (live) setParsed(p); }, (e) => { showToast(errText(e), 'error'); });
    return () => { live = false; };
  }, [sel, form && form.updatedAt]);

  var patient = getPatient(patientId);
  var where = patient ? [patient.cuarto ? 'Cuarto ' + patient.cuarto : '', patient.cama ? 'Cama ' + patient.cama : '', patient.nombre].filter(Boolean).join(' · ') : '';
  var back = <Btn data-ward-page="">Volver</Btn>;

  async function pickFile(file) {
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw new Error('El archivo pesa más de 5 MB.');
      var bytes = new Uint8Array(await file.arrayBuffer());
      var info = await readDocx(bytes);
      setDraftNew((d) => ({ name: d.name || file.name.replace(/\.docx$/i, ''), file: { bytes: bytes, tags: info.tags }, error: '' }));
    } catch (e) { setDraftNew((d) => ({ ...d, file: null, error: errText(e) })); }
  }
  async function saveForm() {
    try {
      var id = newId();
      await putDoc('formato', id, { name: draftNew.name.trim(), fileB64: toB64(draftNew.file.bytes), tags: draftNew.file.tags });
      setDraftNew({ name: '', file: null, error: '' });
      setSel(id);
      showToast('Formato guardado.', 'success');
    } catch (e) { showToast('No se guardó el formato: ' + errText(e), 'error'); }
  }
  async function dropForm() {
    var r = await openConfirm({ weight: 'destructive', title: '¿Borrar este formato?', message: 'Se borra «' + form.body.name + '» de esta computadora. Tu archivo Word original no cambia.', confirmLabel: 'Borrar' });
    if (r !== 'confirm') return;
    try { await removeDoc('formato', form.id); setSel('egreso'); } catch (e) { showToast('No se borró: ' + errText(e), 'error'); }
  }
  async function makeFormWord(plan) {
    if (plan.missing.length) { showToast(leftMessage(plan.missing.length) + ' No se creó el Word.', 'error'); return; }
    try {
      var bytes = await fillDocx(fromB64(form.body.fileB64), plan.values);
      await saveWord(wordName(form.body.name, patient && patient.nombre, today()), bytes);
    } catch (e) { showToast('Error: ' + errText(e), 'error'); }
  }
  function editDraft(patch, persist) {
    var next = { ...draft, ...patch };
    setDraft(next);
    if (persist) putDoc('egreso', patientId, next).catch((e) => showToast('No se guardó el borrador: ' + errText(e), 'error'));
  }
  function toggleSource(k) { editDraft({ cut: { ...(draft.cut || {}), [k]: !(draft.cut || {})[k] } }, true); }

  var list = (children) => <DocList forms={forms} sel={sel} onPick={setSel}>{children}</DocList>;

  if (sel === 'nuevo') {
    return (
      <>
        <PageHead title="Documentos" sub={where}>{back}</PageHead>
        <div class="wp-two">{list(null)}<NewFormView name={draftNew.name} file={draftNew.file} error={draftNew.error} onName={(name) => setDraftNew((d) => ({ ...d, name }))} onFile={pickFile} onSave={saveForm} /></div>
      </>
    );
  }
  if (form) {
    var medico = (getNotes() || {})[patientId];
    var auto = autoValues({ patient: patient, dx: diagnoses(patient), cr: latest(patientId, 'Cr'), hb: latest(patientId, 'Hb'), plt: latest(patientId, 'Plt'), medico: medico && medico.medico, day: today() });
    var plan = fillPlan(form.body.tags, auto, own[form.id] || {});
    return (
      <>
        <PageHead title="Documentos" sub={where}>{back}<Btn data-del onClick={dropForm}>Borrar formato</Btn><Btn primary data-word onClick={() => makeFormWord(plan)}>Crear Word</Btn></PageHead>
        <div class="wp-two">
          {list(null)}
          <div>
            <FormView form={form.body} parsed={parsed} auto={auto} own={own[form.id] || {}} onOwn={(tag, v) => setOwn((o) => ({ ...o, [form.id]: { ...(o[form.id] || {}), [tag]: v } }))} />
            <p class="wp-note">Lo verde lo puso R+. {leftMessage(plan.missing.length)}</p>
          </div>
        </div>
      </>
    );
  }
  var g = egresoInput(patientId, draft);
  var egreso = buildEgreso(g.input);
  async function makeEgresoWord() {
    if (egreso.missing.length) { showToast(missingMessage(egreso.missing) + ' No se creó el Word.', 'error'); return; }
    try { await saveWord(wordName('Resumen_de_egreso', patient && patient.nombre, today()), await egresoDocx(egreso)); } catch (e) { showToast('Error: ' + errText(e), 'error'); }
  }
  async function copyEgreso() {
    var ok = await copyToClipboardSafe(egresoText(egreso));
    showToast(ok ? 'Resumen copiado.' : 'No se pudo copiar.', ok ? 'success' : 'error');
  }
  return (
    <>
      <PageHead title="Documentos" sub={where}>{back}<Btn data-egcopy onClick={copyEgreso}>Copiar</Btn><Btn primary data-egword onClick={makeEgresoWord}>Crear Word</Btn></PageHead>
      <div class="wp-two">
        {list(<EgresoSources sources={SOURCES} cut={draft.cut || {}} onToggle={toggleSource} />)}
        <EgresoView egreso={egreso} draft={draft} rx={g.rx} exact={g.exact} guess={g.guess} onDraft={editDraft} />
      </div>
    </>
  );
}
