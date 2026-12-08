/**
 * Estado actual "Estado clínico general" section (Preact). Loaded lazily from estado-actual-panel-render.mjs.
 * Props only (built by buildEstadoClinicoProps in estado-actual-panel-clinico.mjs): no data imports.
 */
import { EaSnapshotSection } from './estado-actual-panel-snapshot-view.jsx';
import { NEURO_ALERTA, NEURO_ESFERAS } from './estado-actual-panel-constants.mjs';

// Same text the old string builders wrote with escAttr/escHtml: empty for null, undefined, '' and 0.
const txt = (v) => String(v || '');

function KcalKgField({ ec }) {
  return (
    <label class="ea-field">
      <span class="ea-label">Kcal/kg</span>
      <input type="number" class="ea-input" data-ea-ec="kcalKg" step="any" value={txt(ec.kcalKg)} />
    </label>
  );
}

function MacroFields({ ec, kcalDisplay }) {
  return (
    <>
      <label class="ea-field">
        <span class="ea-label">Kcal total</span>
        <input type="number" class="ea-input" data-ea-ec="kcal" step="any" min="0" value={txt(kcalDisplay)} placeholder="kcal" />
      </label>
      <label class="ea-field">
        <span class="ea-label">Proteína (g/día)</span>
        <input type="number" class="ea-input" data-ea-ec="proteinG" step="any" min="0" value={txt(ec.proteinG)} placeholder="g/día" />
      </label>
    </>
  );
}

/** "Peso para cálculo" row: the weight, and a link to Datos del paciente where it is captured. */
function DietWeightRow({ dietWeight }) {
  const has = dietWeight != null;
  return (
    <div class="ea-sys-card ea-sys-card--peso">
      <h4 class="ea-sys-title">Peso para cálculo</h4>
      <div class="ea-sys-fields">
        <span class="ea-peso-value">{has ? [String(dietWeight), ' ', <span class="ea-peso-unit">kg</span>] : '—'}</span>
        <button type="button" class="ea-peso-link" data-onclick="switchInnerTab" data-onclick-args='["datos"]'>
          {has ? 'Datos del paciente' : 'Capturar en Datos del paciente'}
        </button>
      </div>
    </div>
  );
}

const hide = (show) => (show ? undefined : 'display:none');

function NumField({ num, cls, show, label, k, ph, min = '0', max }) {
  return (
    <label class={'ea-field ' + cls} style={hide(show)}>
      <span class="ea-label">{label}</span>
      <input type="number" class="ea-input" data-ea-ec={k} min={min} max={max} step="any" value={num[k]} placeholder={ph} />
    </label>
  );
}

function SoporteParams({ p, tier }) {
  const num = p.num;
  const litros = tier === 'litros';
  const hfnc = tier === 'hfnc';
  const vmni = tier === 'vmni';
  const vm = tier === 'vm';
  const tqt = tier === 'tqt';
  const needsFio2 = hfnc || vmni || vm || tqt;
  return (
    <div class="ea-soporte-params" data-ea-soporte-params="">
      <div class="ea-soporte-params-grid">
        <NumField num={num} cls="ea-soporte-tier-litros" show={litros} label="Litros de oxígeno" k="soporteLitros" ph="L/min" />
        <NumField num={num} cls="ea-soporte-tier-hfnc" show={hfnc} label="Flujo (L/min)" k="soporteFlujoLmin" ph="60" />
        <NumField num={num} cls="ea-soporte-tier-vmni ea-soporte-tier-vm" show={vmni || vm} label="PEEP / EPAP" k="vmPeep" ph="cmH₂O" />
        <NumField num={num} cls="ea-soporte-tier-vmni" show={vmni} label="PS (cmH₂O)" k="vmPsoporte" ph="Sobre EPAP" />
        <label class="ea-field ea-soporte-tier-vm" style={hide(vm)}>
          <span class="ea-label">Modo</span>
          <select class="ea-input" data-ea-ec="vmModo">
            {p.vmModoOptions.map((opt) => (
              <option value={txt(opt.value)} selected={p.ec.vmModo === opt.value}>{opt.label}</option>
            ))}
          </select>
        </label>
        <NumField num={num} cls="ea-soporte-tier-vm" show={vm} label="VT (mL)" k="vmVt" ph="420" />
        <NumField num={num} cls="ea-soporte-tier-vm" show={vm} label="Flujo insp." k="vmFlujo" ph="L/min" />
        <NumField num={num} cls="ea-soporte-tier-vm" show={vm} label="P meseta" k="vmPmeseta" ph="cmH₂O" />
        <NumField num={num} cls="ea-soporte-tier-fio2" show={needsFio2} label="FiO₂ (%)" k="soporteFio2" ph="%" min="21" max="100" />
      </div>
    </div>
  );
}

function SoporteLabFeed({ labCtx }) {
  if (!labCtx || !labCtx.sourceLabel) {
    return (
      <div class="ea-soporte-lab-feed ea-soporte-lab-feed--empty">
        <div class="ea-soporte-lab-feed-label">Expediente</div>
        <div class="ea-soporte-lab-feed-text">Sin gasometría reciente — PaFi usa SpO₂ del pulsioxímetro si hay FiO₂.</div>
      </div>
    );
  }
  const values = [];
  if (labCtx.pO2 != null) values.push('pO₂ ' + labCtx.pO2);
  if (labCtx.pCO2 != null) values.push('pCO₂ ' + labCtx.pCO2);
  return (
    <div class="ea-soporte-lab-feed">
      <div class="ea-soporte-lab-feed-label">Expediente</div>
      <div class="ea-soporte-lab-feed-body">
        <div class="ea-soporte-lab-feed-text">{labCtx.sourceLabel}</div>
        {values.length ? <div class="ea-soporte-lab-feed-values">{values.join(' · ')}</div> : null}
      </div>
    </div>
  );
}

function SoporteCalcHints({ hints }) {
  if (!hints.length) return null;
  return (
    <ul class="ea-soporte-calc-list" data-ea-soporte-calc="">
      {hints.map((h) => <li class="ea-soporte-calc-item">{h}</li>)}
    </ul>
  );
}

/** Soporte label; with gaso/cálculos it is highlighted and hover shows them over the page. */
function SoporteHead({ p }) {
  const tier = p.soporteTier;
  if (tier !== 'hfnc' && tier !== 'vmni' && tier !== 'vm' && tier !== 'tqt') {
    return <span class="ea-label">Soporte respiratorio</span>;
  }
  return (
    <div class="ea-soporte-head" tabindex="0">
      <span class="ea-label ea-soporte-label--hints">Soporte respiratorio</span>
      <div class="ea-soporte-insights">
        <SoporteLabFeed labCtx={p.vitalsCtx && p.vitalsCtx.lab ? p.vitalsCtx.lab : null} />
        <SoporteCalcHints hints={p.calcHints} />
      </div>
    </div>
  );
}

/** Round toggle buttons over a hidden `data-ea-ec` input; the click is wired in estado-actual-panel-clinico.mjs. */
function Pills({ k, value, options, multi }) {
  const isOn = (val) => (multi ? value.includes(val) : value === val);
  return (
    <span class="ea-pills" role="group" data-ea-multi={multi ? '1' : null}>
      <input type="hidden" data-ea-ec={k} value={value} />
      {options.map(([val, label]) => (
        <button type="button" class={'ea-pill' + (isOn(val) ? ' is-on' : '')} data-ea-pill={val} aria-pressed={isOn(val) ? 'true' : 'false'}>{label}</button>
      ))}
    </span>
  );
}

// Old records only have the number of esferas; 3 means oriented in all.
const orientOf = (ec) => ec.orient || (String(ec.esferas) === '3' ? 'TLP' : '');

function VitalsRow({ p }) {
  const tier = p.soporteTier;
  const num = p.num;
  return (
    <>
      <div class="ea-sys-card ea-sys-card--neuro">
        <h4 class="ea-sys-title">Neurológico</h4>
        <div class="ea-sys-fields">
          <Pills k="alerta" value={NEURO_ALERTA.includes(p.ec.alerta) ? p.ec.alerta : ''} options={NEURO_ALERTA.map((v) => [v, v[0] + v.slice(1).toLowerCase()])} />
          <label class="ea-field">
            <span class="ea-label">FOUR</span>
            <input type="number" class="ea-input" data-ea-ec="four" min="0" max="16" step="1" value={num.four} />
          </label>
          <label class="ea-field">
            <span class="ea-label">Glasgow</span>
            <input type="number" class="ea-input" data-ea-ec="glasgow" min="3" max="15" step="1" value={num.glasgow} />
          </label>
          <span class="ea-field">
            <span class="ea-label">Orientado en</span>
            <Pills k="orient" value={orientOf(p.ec)} options={NEURO_ESFERAS} multi />
          </span>
          <label class="ea-field">
            <span class="ea-label">RASS</span>
            <input type="number" class="ea-input" data-ea-ec="rass" min="-5" max="4" step="1" value={num.rass} />
          </label>
        </div>
      </div>
      <div class="ea-sys-card ea-sys-card--focal">
        <h4 class="ea-sys-title">Focalización</h4>
        <div class="ea-sys-fields">
          <Pills k="focal" value={p.ec.focal === 'con' || p.ec.focal === 'sin' ? p.ec.focal : ''} options={[['sin', 'Sin datos'], ['con', 'Con datos']]} />
          <input type="text" class="ea-input ea-input--focal" data-ea-ec="focalTxt" aria-label="Hallazgo de focalización" placeholder="Hallazgo" hidden={p.ec.focal !== 'con'} value={txt(p.ec.focalTxt)} />
        </div>
      </div>
      <div class="ea-sys-card ea-sys-card--soporte">
        <SoporteHead p={p} />
        <div class="ea-field ea-field--soporte">
          <select class="ea-input" data-ea-ec="soporte" aria-label="Soporte respiratorio">
            {p.soporteOptions.map((opt) => <option value={opt} selected={p.soporteCurrent === opt}>{opt}</option>)}
          </select>
        </div>
        {tier ? (
          <div class="ea-soporte-vent-block" data-ea-soporte-wrap="">
            <SoporteParams p={p} tier={tier} />
          </div>
        ) : null}
      </div>
    </>
  );
}

function NutritionRow({ ec, dietPending, dietaSuplemento, kcalDisplay, dietaParenteral }) {
  return (
    <>
      <div class="ea-sys-card ea-sys-card--nutri">
        <h4 class="ea-sys-title">Nutrición</h4>
        <div class="ea-sys-fields">
          <label class="ea-field ea-field--dieta">
            <span class="ea-label">
              Dieta{dietPending ? [' ', <span class="ea-pendiente-badge">Propuesta</span>] : null}
            </span>
            <input type="text" class="ea-input" data-ea-ec="dieta" value={txt(ec.dieta)} />
          </label>
          {dietaSuplemento || dietaParenteral ? null : <KcalKgField ec={ec} />}
        </div>
      </div>
      {dietaSuplemento ? null : (
        <div class="ea-sys-card ea-sys-card--macros">
          <h4 class="ea-sys-title">Macros</h4>
          <div class="ea-sys-fields">
            <MacroFields ec={ec} kcalDisplay={kcalDisplay} />
          </div>
        </div>
      )}
    </>
  );
}

function DietProposalBar({ dietOptions, selectedIndex }) {
  const many = Array.isArray(dietOptions) && dietOptions.length > 1;
  return (
    <div class="ea-diet-proposal-bar">
      {many ? (
        <div class="ea-diet-options" role="radiogroup" aria-label="Opciones de dieta desde SOME">
          <span class="ea-diet-options-lead">Varias dietas detectadas — elige cuál aplicar:</span>
          {dietOptions.map((opt, idx) => (
            <label class="ea-diet-option">
              <input
                type="radio"
                name="ea-diet-option"
                value={String(idx)}
                checked={idx === selectedIndex}
                data-onchange="selectEaDietOption"
                data-onchange-args={'[' + idx + ']'}
              />
              <span>{opt.label || opt.descripcion || 'Opción ' + (idx + 1)}</span>
            </label>
          ))}
        </div>
      ) : null}
      <span class="ea-diet-proposal-lead">Dieta importada desde SOME — revisa los valores y confirma o descarta.</span>
      <div class="ea-diet-proposal-actions">
        <button type="button" class="ea-btn ea-btn--success" data-onclick="confirmEaDietProposal">Confirmar dieta</button>
        <button type="button" class="ea-btn" data-onclick="discardEaDietProposal">Descartar</button>
      </div>
    </div>
  );
}

/**
 * The whole `<details>`. The medication grid is still a string (estado-actual-med-ui.mjs): this
 * leaves its empty frame as the last child of `.ea-clinico-body` and the caller fills it.
 * @param {ReturnType<typeof import('./estado-actual-panel-clinico.mjs').buildEstadoClinicoProps>} p
 */
export function EaClinicoSection(p) {
  return (
    <details class="ea-estado-clinico" open>
      <summary>Estado clínico general</summary>
      <div class="ea-clinico-body">
        <div class="ea-top-grid">
          <EaSnapshotSection {...p.snapshot} />
          <div class="ea-clinico-grid ea-sys-grid">
            <VitalsRow p={p} />
            <NutritionRow
              ec={p.ec}
              dietPending={p.dietPending}
              dietaSuplemento={p.dietaSuplemento}
              kcalDisplay={p.kcalDisplay}
              dietaParenteral={p.dietaParenteral}
            />
            {p.dietaSuplemento || p.dietaParenteral ? null : <DietWeightRow dietWeight={p.dietWeight} />}
          </div>
        </div>
        {p.dietPending ? (
          <DietProposalBar dietOptions={p.dietOptions} selectedIndex={p.dietOptionSelected == null ? 0 : p.dietOptionSelected} />
        ) : null}
        <div class="ea-clinico-med-grid" data-ea-med-revealed="[]"></div>
      </div>
    </details>
  );
}
