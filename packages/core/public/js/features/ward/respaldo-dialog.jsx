/** Admin: download the stays older than 2 years, then say it is safe so Nube may erase them. */
import { useState } from 'preact/hooks';
import { Dialog } from '../../ui-kit/kit.jsx';
import { showToast } from '../../ui-toast.mjs';
import { Btn } from './kit.jsx';
import { KEYS } from './facts.mjs';
import { archivoNube, confirmBackup, readExpediente } from './nube-archivo.mjs';
import { dateShort } from './memoria-model.mjs';
import { backupPage } from './respaldo.mjs';

const MIN = 8;

async function save(old, password, onStep) {
  const items = [];
  for (const r of old) {
    const expediente = await readExpediente(r.id);
    if (!expediente) throw new Error('Falta el expediente de un paciente. No se hizo el respaldo.');
    items.push({ resumen: r, expediente });
    onStep(items.length);
  }
  const url = URL.createObjectURL(new Blob([await backupPage(items, password, Object.fromEntries(KEYS))], { type: 'text/html' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'respaldo-memoria-' + new Date().toISOString().slice(0, 10) + '.html';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** @param {{ old: object[], before: number, onClose: () => void }} p */
export function RespaldoDialog({ old, before, onClose }) {
  const [one, setOne] = useState('');
  const [two, setTwo] = useState('');
  const [step, setStep] = useState('ask'); // ask | work | saved
  const [n, setN] = useState(0);
  const [error, setError] = useState('');
  const { shared } = archivoNube();
  const run = async (fn, next) => {
    setError('');
    const was = step;
    setStep('work');
    try {
      await fn();
      if (next) setStep(next); else onClose();
    } catch (err) {
      console.error('[ward] backup', err);
      setError((err && err.message) || 'No se pudo hacer el respaldo.');
      setStep(was);
    }
  };
  const download = () => run(() => save(old, one, setN), 'saved');
  const confirm = () => run(async () => {
    const at = await confirmBackup(before);
    showToast('Listo. Se borran de Nube a partir del ' + dateShort(at) + '.', 'success');
  });
  return (
    <Dialog title="Respaldo de la memoria" open class="wp wp-alert" headClass="wp-head" onClose={() => step !== 'work' && onClose()}>
      {step === 'saved' ? (
        <p>Abre el archivo que se descargó y escribe la contraseña. Si ves a los pacientes, el respaldo sirve.{shared ? ' Después confirma aquí, para que Nube pueda borrar esos expedientes.' : ''}</p>
      ) : (
        <div class="wp-why">
          <span>El archivo trae nombres de pacientes y se abre con esta contraseña. Nadie puede recuperarla si se pierde.</span>
          <input class="wp-input" type="password" autocomplete="new-password" value={one} onInput={(e) => setOne(e.target.value)} placeholder={'Contraseña, mínimo ' + MIN + ' letras'} aria-label="Contraseña" />
          <input class="wp-input" type="password" autocomplete="new-password" value={two} onInput={(e) => setTwo(e.target.value)} placeholder="Otra vez" aria-label="Repite la contraseña" />
        </div>
      )}
      {error ? <p role="alert">{error}</p> : null}
      <footer>
        <span class="wp-note" role="status">{step === 'work' && n ? n + ' de ' + old.length : ''}</span>
        {step === 'saved'
          ? (shared ? <Btn primary data-backup-ok onClick={confirm}>Ya lo abrí, sirve</Btn> : <Btn primary data-backup-ok onClick={onClose}>Listo</Btn>)
          : <Btn primary data-backup-save disabled={step === 'work' || one.length < MIN || one !== two} onClick={download}>Descargar respaldo</Btn>}
      </footer>
    </Dialog>
  );
}
