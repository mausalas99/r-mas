/** «¿Por qué sale?» before a delete (R+ desktop). Own small dialog; openConfirm stays as it is. */
import { render } from 'preact';
import { useState } from 'preact/hooks';
import { Dialog } from '../../ui-kit/kit.jsx';
import { Btn, Chip } from './kit.jsx';
import { SALIDAS, WRONG } from './archivo.mjs';

/** @param {{ title: string, many: boolean, onDone: (why: string|null) => void }} p */
export function SalidaDialog({ title, many, onDone }) {
  const [why, setWhy] = useState(null);
  const [open, setOpen] = useState(true);
  const end = (value) => { setOpen(false); onDone(value); };
  return (
    <Dialog title={title} open={open} class="wp wp-alert" headClass="wp-head" onClose={() => open && end(null)}>
      <div class="wp-why">
        <b>{many ? '¿Por qué salen? Se aplica a todos.' : '¿Por qué sale?'}</b>
        <div class="wp-chips">
          {[...SALIDAS, WRONG].map((w) => <Chip key={w} on={why === w} data-why={w} onClick={() => setWhy(w)}>{w}</Chip>)}
        </div>
        <span class="wp-mute">
          {why === WRONG ? 'No se guarda nada en el archivo.' : 'Sale de tu lista. Su expediente se guarda en el archivo. Con Nube, todo el servicio puede verlo.'}
        </span>
      </div>
      <footer>
        <span />
        <div class="wp-actions">
          <Btn data-salida-cancel onClick={() => end(null)}>Cancelar</Btn>
          <Btn primary disabled={!why} data-salida-ok onClick={() => why && end(why)}>Eliminar</Btn>
        </div>
      </footer>
    </Dialog>
  );
}

/** @returns {Promise<string|null>} the reason, or null when the user cancels */
export function askSalida({ title, many }) {
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const done = (why) => { render(null, host); host.remove(); resolve(why); };
    render(<SalidaDialog title={title} many={many} onDone={done} />, host);
  });
}
