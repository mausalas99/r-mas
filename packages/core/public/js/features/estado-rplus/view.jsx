/** Ajustes → «Estado de R+» (board variant B): verdict, then problems, then the rest folded. */
import { render } from 'preact';
import { Button } from '../../ui-kit/kit.jsx';
import { summarize } from './checks.mjs';

const MARKS = {
  ok: ['Bien', <path d="M5 12.5l4.5 4.5L19 7.5" />],
  warn: ['Por revisar', <><path d="M12 4l9 16H3z" /><path d="M12 10v4M12 17.2v.1" /></>],
  bad: ['Con falla', <path d="M6 6l12 12M18 6L6 18" />],
};

const Mark = ({ state }) => (
  <span class="estado-mark" data-state={state} role="img" aria-label={MARKS[state][0]}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{MARKS[state][1]}</svg>
  </span>
);

const verdict = ({ bad, warn }) => {
  if (bad) return `Hay ${bad} ${bad === 1 ? 'cosa' : 'cosas'} que arreglar`;
  if (warn) return `Hay ${warn} ${warn === 1 ? 'cosa' : 'cosas'} por revisar`;
  return 'Todo está bien';
};

function Act({ row, primary, onAction }) {
  if (!row.action) return null;
  return (
    <Button primary={primary} class={primary ? 'wb-btn-sm' : 'wb-btn-secondary wb-btn-sm'}
      onClick={() => onAction(row.action.id)}>{row.action.label}</Button>
  );
}

const Rows = ({ rows, onAction }) => (
  <ul class="estado-list">
    {rows.map((r) => (
      <li key={r.id}>
        <Mark state={r.state} />
        <div class="estado-copy">
          <p class="settings-card__title">{r.title}</p>
          <p class="settings-card__desc">{r.line}</p>
        </div>
        <Act row={r} onAction={onAction} />
      </li>
    ))}
  </ul>
);

export function EstadoView({ rows, checkedAt = '', onAction = () => {} }) {
  const total = summarize(rows);
  const problems = [...rows.filter((r) => r.state === 'bad'), ...rows.filter((r) => r.state === 'warn')];
  const fine = rows.filter((r) => r.state === 'ok');
  return (
    <div class="estado">
      <div class="estado-head">
        <Mark state={total.level} />
        <div class="estado-copy">
          <p class="estado-verdict">{verdict(total)}</p>
          {checkedAt && <p class="settings-card__desc">{checkedAt}</p>}
        </div>
        <Button class="wb-btn-secondary wb-btn-sm" onClick={() => onAction('recheck')}>Revisar todo</Button>
      </div>
      {problems.map((r) => (
        <section key={r.id} class="estado-problem">
          <Mark state={r.state} />
          <div class="estado-copy">
            <p class="settings-card__desc">{r.title}</p>
            <p class="estado-problem-line">{r.line}</p>
            <Act row={r} primary onAction={onAction} />
          </div>
        </section>
      ))}
      {problems.length ? (
        <details class="estado-rest">
          <summary>Lo demás está bien ({fine.length})</summary>
          <Rows rows={fine} onAction={onAction} />
        </details>
      ) : <Rows rows={fine} onAction={onAction} />}
      <div class="estado-foot">
        <p class="settings-card__desc">¿No se arregla? Manda este resumen a quien cuida R+. No lleva datos de pacientes.</p>
        <Button class="wb-btn-secondary wb-btn-sm" onClick={() => onAction('copy')}>Copiar resumen</Button>
      </div>
    </div>
  );
}

export const drawEstado = (host, props) => render(<EstadoView {...props} />, host);
