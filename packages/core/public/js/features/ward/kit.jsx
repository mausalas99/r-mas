/** Pieces every ward page uses. Classes live in styles/ward-pages.css (`wp-`). */
import { useEffect, useState } from 'preact/hooks';
import { onLabHistoryRevision } from '../../lab-history-cache.mjs';
import { loadDocs, onDocs } from './store.mjs';

/** Title row. `children` are the controls on the right. */
export function PageHead({ title, sub, children }) {
  return <header class="wp-head"><div><h2>{title}</h2>{sub ? <p>{sub}</p> : null}</div><div class="wp-actions">{children}</div></header>;
}

/** Button with the app's look. @param {{ primary?: boolean, children: any, [attr: string]: any }} p */
export function Btn({ primary, children, ...rest }) {
  return <button type="button" class={'wb-btn ' + (primary ? 'wb-btn-primary' : 'wb-btn-secondary')} {...rest}>{children}</button>;
}

/** One choice out of a few. @param {{ items: [string, any][], value: string, onPick: (id: string) => void, label: string }} p */
export function Seg({ items, value, onPick, label }) {
  return (
    <div class="wp-seg" role="group" aria-label={label}>
      {items.map(([id, text]) => <button key={id} type="button" aria-pressed={String(id === value)} onClick={() => onPick(id)}>{text}</button>)}
    </div>
  );
}

/** A filter or a mark that goes on and off. */
export function Chip({ on, children, ...rest }) {
  return <button type="button" class="wp-chip" aria-pressed={String(!!on)} {...rest}>{children}</button>;
}

/** State word in a cell. tone: 'ok' | 'wait' | '' */
export function Tag({ tone = '', title, children }) {
  return <span class={'wp-tag ' + tone} title={title}>{children}</span>;
}

/** Redraw when labs change or when one of these ward record kinds changes. Loads the kinds. */
export function useWardData(kinds = []) {
  const [, bump] = useState(0);
  useEffect(() => {
    const again = () => bump((n) => n + 1);
    const stops = [onLabHistoryRevision(again), onDocs((k) => { if (kinds.includes(k)) again(); })];
    kinds.forEach((k) => { loadDocs(k).catch((err) => console.error('[ward] load', k, err)); });
    return () => stops.forEach((stop) => { if (typeof stop === 'function') stop(); });
  }, []);
}
