/** «Internamiento previo»: earlier stays of the open patient's registro, read only. */
import { render } from 'preact';
import { Dialog } from '../../ui-kit/kit.jsx';
import { getPatients } from '../../app-state.mjs';
import { showToast } from '../../ui-toast.mjs';
import { Btn } from './kit.jsx';
import * as facts from './facts.mjs';
import { archivo, previosDe } from './archivo.mjs';
import { RecordView } from './archivo-view.jsx';
import { resumenTexto } from './memoria-model.mjs';

export function PrevioDialog({ patient, rows, nowOf, onClose }) {
  const names = Object.fromEntries(facts.KEYS);
  const copy = () => {
    const text = rows.map((r) => resumenTexto(r, nowOf, names)).join('\n\n');
    navigator.clipboard.writeText(text).then(() => showToast('Resumen copiado.', 'success'), () => showToast('No se pudo copiar.', 'error'));
  };
  return (
    <Dialog title="Internamiento previo" open class="wp wp-alert" headClass="wp-head" onClose={onClose}>
      <p class="wp-mute">{patient.nombre} · Registro {patient.registro}</p>
      {rows.map((r, i) => <div key={r.id}>{i ? <hr /> : null}<RecordView r={r} keys={facts.KEYS} nowOf={nowOf} /></div>)}
      <footer>
        <span class="wp-note">Es solo contexto. No cambia el expediente de hoy.</span>
        <Btn primary onClick={copy}>Copiar resumen</Btn>
      </footer>
    </Dialog>
  );
}

export function openPrevio(patientId) {
  const patient = getPatients().find((p) => p && String(p.id) === patientId);
  if (!patient) return;
  const rows = previosDe(archivo(), patient.registro, patient.id);
  if (!rows.length) return;
  const host = document.createElement('div');
  document.body.appendChild(host);
  const close = () => { render(null, host); host.remove(); };
  const nowOf = (k) => { const hit = facts.latest(patient.id, k); return hit ? hit.value : null; };
  render(<PrevioDialog patient={patient} rows={rows} nowOf={nowOf} onClose={close} />, host);
}
