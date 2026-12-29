/** One archived stay, read only. Used by the Memoria page and the «Internamiento previo» dialog. */
import { abxText, dateShort } from './memoria-model.mjs';

/** @param {{ r: object, keys: [string, string][], nowOf?: (key: string) => any }} p `nowOf`: today's value, to show beside the one at discharge */
export function RecordView({ r, keys, nowOf }) {
  const names = Object.fromEntries(keys);
  const labs = Object.keys(r.lastLabs || {});
  const cx = (r.cultures || []).map((c) => [c.type, c.organism || 'sin germen', c.state === 'pendiente' ? 'pendiente' : ''].filter(Boolean).join(', '));
  return (
    <div class="wp-rec">
      <h4>Área y a cargo</h4>
      <p>{r.area}{r.team ? ', ' + r.team : ''}. {r.by || 'Sin dato'}.</p>
      <h4>Salida</h4>
      <p>{r.salida}, {dateShort(r.at)}.{r.stay ? ' ' + r.stay.days + (r.stay.days === 1 ? ' día' : ' días') + ' de estancia' + (r.stay.exact ? '.' : ' (contado desde el primer dato).') : ''}</p>
      <h4>Diagnósticos</h4>
      <p>{(r.dx || []).join('; ') || <span class="wp-mute">Ninguno</span>}</p>
      <h4>Cultivos</h4>
      <p>{cx.length ? cx.join('; ') : <span class="wp-mute">Ninguno</span>}</p>
      <h4>Antibióticos</h4>
      <p>{abxText(r) || <span class="wp-mute">Ninguno</span>}</p>
      {r.meds ? <><h4>Medicamentos</h4><p class="wp-pre">{r.meds}</p></> : null}
      {labs.length ? (
        <>
          <h4>Laboratorios</h4>
          <table class="wp-mini-t">
            <thead><tr><th></th><th>Al salir</th>{nowOf ? <th>Ahora</th> : null}</tr></thead>
            <tbody>
              {labs.map((k) => (
                <tr key={k}><td>{names[k] || k}</td><td>{r.lastLabs[k].value}</td>{nowOf ? <td>{nowOf(k) == null ? 'Sin dato' : nowOf(k)}</td> : null}</tr>
              ))}
            </tbody>
          </table>
        </>
      ) : null}
    </div>
  );
}
