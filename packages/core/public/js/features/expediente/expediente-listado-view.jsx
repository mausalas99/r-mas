/**
 * Listado de problemas form markup. Preact: same DOM, classes and data-* hooks the string builders in
 * expediente-listado.mjs made. That file still owns the data, autosave, Sortable and the click/input
 * handlers (data-onclick / data-oninput delegation), and runs its after-draw steps (date pickers,
 * textarea growth, drag) on the fresh DOM. Every draw replaces the host's contents, so those steps never
 * meet nodes Preact is tracking.
 */
import { render } from 'preact';
import { QuickExportButton, SignLine } from '../notes-indicaciones-view.jsx';

// Same blanks as the old esc(): null, undefined and 0 print as nothing.
const s = (v) => String(v || '');
const args = (list) => JSON.stringify(list);

const LETTERS = [['A', 'historia'], ['B', 'exploración'], ['C', 'laboratorios'], ['D', 'gabinete']];

function Row({ seccion, p, idx, onLetter }) {
  const id = String(p.id);
  return (
    <div class="listado-row" data-id={s(p.id)} data-seccion={seccion}>
      <div class="listado-num listado-drag-handle" title="Arrastra para reordenar" aria-label="Arrastrar para reordenar">{String(idx + 1)}</div>
      <input type="date" class="rpc-date-input" value={s(p.fecha)} data-oninput="updateProblemaField" data-oninput-args={args([seccion, id, 'fecha'])} data-oninput-pass="value" aria-label="Fecha del problema" />
      <div class="listado-text">
      {seccion === 'activos' && <div class="listado-letters">{LETTERS.map(([l, what]) => (
        <button type="button" class="listado-pill" onClick={() => onLetter(id, l)} aria-label={'Agregar línea ' + l + ') ' + what} title={'Línea ' + l + ') ' + what}>{'+ ' + l + ')'}</button>
      ))}</div>}
      <textarea rows="1" placeholder="Descripción del problema" data-oninput="updateProblemaField" data-oninput-args={args([seccion, id, 'descripcion'])} data-oninput-pass="value" aria-label="Descripción">{s(p.descripcion)}</textarea>
      </div>
      <button class="btn-remove-listado" data-onclick="removeProblemaUI" data-onclick-args={args([seccion, id])} aria-label="Quitar problema" title="Quitar">×</button>
    </div>
  );
}

function LabsHoy({ labs, onInsertLab }) {
  if (!labs.length) {
    return (
      <div class="listado-labs"><button type="button" class="listado-pill" disabled>Traer labs de hoy</button> <span class="listado-labs-note">Sin labs de hoy</span></div>
    );
  }
  return (
    <details class="listado-labs">
      <summary class="listado-pill">Traer labs de hoy</summary>
      <ul class="listado-labs-list">{labs.map((l) => (
        <li>
          <span>{l.phrase} {l.vs && <span class="listado-labs-note">{'vs ' + l.vs}</span>}</span>
          <button type="button" class="listado-pill" onClick={() => onInsertLab(l.phrase)} aria-label={'Insertar ' + l.name}>Insertar</button>
        </li>
      ))}</ul>
    </details>
  );
}

function Seccion({ seccion, label, lst, onLetter }) {
  const arr = lst[seccion] || [];
  return (
    <div class="listado-group" data-seccion-group={seccion}>
      <div class="listado-group-title">{label + ' (' + arr.length + ')'}</div>
      <div class="listado-group-body listado-sort-zone" data-seccion-rows={seccion}>
        {arr.length
          ? arr.map((p, i) => <Row seccion={seccion} p={p} idx={i} onLetter={onLetter} />)
          : <div class="listado-empty">{'Sin problemas ' + label.toLocaleLowerCase('es') + '.'}</div>}
      </div>
      <button type="button" class="listado-add-row listado-link" data-onclick="addProblemaUI" data-onclick-args={args([seccion])}>{'+ Agregar problema ' + label.toLocaleLowerCase('es').replace(/s$/, '')}</button>
    </div>
  );
}

function MedicoField({ k, label, full, medicos }) {
  return (
    <label class={'listado-field-group' + (full ? ' listado-field-group--full' : '')}>{label}
      <input type="text" class="listado-input" aria-label={label} value={s(medicos[k])} data-oninput="updateListadoMedico" data-oninput-args={args([k])} data-oninput-pass="value" />
    </label>
  );
}

/**
 * @param {{ patient: object, lst: object, medicos: object, hideAiPrompt: boolean }} props
 *   medicos — already merged with the profile template; hideAiPrompt — the profile preference.
 */
export function ListadoForm({ patient, lst, medicos, hideAiPrompt, profile = {}, labs = [], onLetter, onInsertLab }) {
  const patientLine = [
    patient.nombre,
    patient.registro ? ('Reg. ' + patient.registro) : '',
    [patient.edad, patient.sexo].filter(Boolean).join('/'),
    (patient.cuarto || patient.cama) ? ('Cto ' + [patient.cuarto, patient.cama].filter(Boolean).join('-')) : '',
  ].filter(Boolean).map(s).join(' · ');
  return (
    <div class="fit-screen">
      <div class="fit-head">
        <span class="fit-title">Listado</span>
        <span class="fit-spacer"></span>
        <QuickExportButton id="btn-quick-export-listado" />
        <button type="button" class="wb-btn wb-btn-primary rpc-doc-export" data-onclick="previewListado" id="btn-gen-listado">Generar listado</button>
      </div>
      <div class="fit-subhead">
        <label class="fit-inline">Fecha<input type="text" class="listado-input" value={s(lst.fecha)} placeholder="DD/MM/AAAA" data-oninput="updateListadoMeta" data-oninput-args='["fecha"]' data-oninput-pass="value" aria-label="Fecha" /></label>
        <label class="fit-inline fit-inline--short">Hora<input type="text" class="listado-input" value={s(lst.hora)} placeholder="HH:MM" data-oninput="updateListadoMeta" data-oninput-args='["hora"]' data-oninput-pass="value" aria-label="Hora" /></label>
      </div>
      <div class="listado-layout">
        <div class="listado-main">
          <div class="listado-patient-line">Fecha del problema (opcional) · ⇧↩ siguiente problema</div>
          <LabsHoy labs={labs} onInsertLab={onInsertLab} />
          <Seccion seccion="activos" label="Activos" lst={lst} onLetter={onLetter} />
          <Seccion seccion="inactivos" label="Inactivos" lst={lst} />
        </div>
        <div class="listado-side">
          <div class="listado-patient-line">{patientLine}</div>
          {!hideAiPrompt && <div class="listado-actions"><button type="button" class="listado-link" data-onclick="copyListadoProblemasAiPrompt" title="Copia el prompt para usar en un chat de IA">Copiar prompt IA</button></div>}
        </div>
      </div>
      <SignLine slots={['profesor', 'r4', 'r2', 'r1a', 'r1b'].map((k) => [medicos[k], profile[k]])}><div class="listado-medicos-grid">
        <MedicoField k="profesor" label="Profesor" full medicos={medicos} />
        <MedicoField k="r4" label="R4" medicos={medicos} />
        <MedicoField k="r2" label="R2" medicos={medicos} />
        <MedicoField k="r1a" label="R1 (1)" medicos={medicos} />
        <MedicoField k="r1b" label="R1 (2)" medicos={medicos} />
      </div></SignLine>
    </div>
  );
}

/** Replace the host's contents with the form, or empty it when `props` is null. */
export function drawListadoForm(host, props) {
  render(null, host);
  host.textContent = '';
  if (props) render(<ListadoForm {...props} />, host);
}
