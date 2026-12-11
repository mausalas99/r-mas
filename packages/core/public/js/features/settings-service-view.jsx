/**
 * Ajustes › «Servicio» (board variant A, 2026-12-07): the service name, its wards and
 * rotation names in one list, a save bar that says what will change, export/import of
 * one settings file, and a warning that asks where people go before a ward is retired.
 * Data: lib/clinical-ward-config.mjs (rules), db:service-config-* (save), ./settings-service-model.mjs.
 * Locked on every entry: the editor shows only after the admin code is checked in the main
 * process (the Mi perfil PIN dialog), and locks again when the section is left or Ajustes closes.
 */
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '../ui-kit/kit.jsx';
import {
  addWard,
  mergeServiceFile,
  parseServiceFile,
  serializeServiceFile,
  slugifyWard,
} from '../../../lib/clinical-ward-config.mjs';
import { currentServiceConfig, loadServiceConfig, publishServiceConfig, pushServiceConfigToServers } from '../service-config-runtime.mjs';
import { getPatients, persistClinicalState } from '../app-state.mjs';
import { changeLines, movePatients, patientCountsByWard, relockService, unlockService, wardInUse, wardRows } from './settings-service-model.mjs';

const clone = (v) => JSON.parse(JSON.stringify(v));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function useServiceConfig() {
  const [state, setState] = useState(currentServiceConfig());
  useEffect(() => {
    const onChange = (e) => setState(e.detail);
    document.addEventListener('rpc-service-config-changed', onChange);
    if (!currentServiceConfig()) void loadServiceConfig();
    return () => document.removeEventListener('rpc-service-config-changed', onChange);
  }, []);
  return state;
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function GuardToggle({ ward, onPick }) {
  return (
    <div class="svc-seg" role="radiogroup" aria-label={`Guardia de ${ward.label}`}>
      {[['sala', 'Sala'], ['aparte', 'Aparte']].map(([kind, text]) => (
        <button type="button" role="radio" aria-checked={ward.kind === kind} class={ward.kind === kind ? 'is-on' : ''}
          onClick={() => onPick(kind)}>{text}</button>
      ))}
    </div>
  );
}

function RetireWarning({ ward, targets, value, onTarget, onCancel, onConfirm }) {
  const parts = [ward.patients && plural(ward.patients, 'paciente', 'pacientes'), ward.users && plural(ward.users, 'médico', 'médicos'),
    ward.teams && plural(ward.teams, 'equipo', 'equipos')].filter(Boolean);
  return (
    <div class="svc-warn" role="alertdialog" aria-labelledby="svc-warn-title">
      <p class="svc-warn__title" id="svc-warn-title">Retirar «{ward.label}»</p>
      <p class="settings-acc-hint">Hay {parts.join(', ')} en esta sala. Elige a dónde van. Las notas y censos ya guardados no cambian.</p>
      <label class="svc-field">Mover todo a
        <select class="profile-input" value={value} onChange={(e) => onTarget(e.currentTarget.value)}>
          {targets.map((t) => <option value={t.id}>{t.label} ({plural(t.patients, 'paciente', 'pacientes')})</option>)}
        </select>
      </label>
      <div class="svc-actions">
        <Button class="wb-btn-secondary wb-btn-sm" onClick={onCancel}>Cancelar</Button>
        <Button primary class="wb-btn-sm" onClick={onConfirm} disabled={!value}>Mover y retirar</Button>
      </div>
    </div>
  );
}

function WardRow({ row, rotation, retiring, targets, onLabel, onKind, onRetire, onTarget, onCancel, onConfirm }) {
  return (
    <div class={`svc-row${rotation ? ' svc-row--rot' : ''}`}>
      <div class="svc-name">
        <input class="profile-input" aria-label={rotation ? 'Nombre de la rotación' : 'Nombre de la sala'} value={row.label} maxLength={60}
          onInput={(e) => onLabel(e.currentTarget.value)} />
        {row.status && <span class="wb-chip svc-chip">{row.status}</span>}
      </div>
      {!rotation && <GuardToggle ward={row} onPick={onKind} />}
      <span class="svc-num">{row.patients}</span>
      <span class="svc-num">{row.users + row.teams}</span>
      <Button class="wb-btn-ghost wb-btn-sm" onClick={onRetire} aria-label={`Retirar ${row.label}`}>Retirar</Button>
      {retiring && (
        <RetireWarning ward={row} targets={targets} value={retiring.target}
          onTarget={onTarget} onCancel={onCancel} onConfirm={onConfirm} />
      )}
    </div>
  );
}

const PANEL_ID = 'settings-accordion-service';

/**
 * Calls onShow / onHide when the Servicio section becomes visible or stops being visible
 * (nav click, Ajustes search, a deep link, Ajustes opened or closed). Also remembers the
 * section that was open before, for «Cancelar».
 */
function watchServicePanel(onShow, onHide) {
  const dd = document.getElementById('settings-dropdown');
  if (!dd || typeof MutationObserver !== 'function') return { stop() {}, previous: () => null };
  let shown = false;
  let previous = null;
  const check = () => {
    // Look the panel up each time: Ajustes swaps the <details> for a new panel element when it builds the nav.
    const panel = document.getElementById(PANEL_ID);
    const active = dd.querySelector('.settings-panel.is-active');
    if (active && active !== panel) previous = active.id;
    const now = !!panel && dd.classList.contains('open') && panel.classList.contains('is-active') && !panel.hidden;
    if (now === shown) return;
    shown = now;
    (now ? onShow : onHide)();
  };
  const mo = new MutationObserver(check);
  mo.observe(dd, { attributes: true, attributeFilter: ['class', 'hidden'], subtree: true });
  check();
  return { stop: () => mo.disconnect(), previous: () => previous };
}

/** «Cancelar» on the code prompt: back to the section that was open before (else the first one). */
function leaveServicePanel(previousId) {
  const items = [...document.querySelectorAll('#settings-dropdown .settings-nav-item[data-settings-target]')]
    .filter((b) => !b.hidden && b.getAttribute('data-settings-target') !== PANEL_ID);
  const back = items.find((b) => b.getAttribute('data-settings-target') === previousId) || items[0];
  back?.click();
  back?.focus();
}

async function askAdminCode() {
  const shared = await import('./clinical-teams/shared.mjs');
  shared.wireAdminCodeModalControls();
  // The PIN only opens this section here: no admin privileges, so the dialog says so.
  return shared.promptAdminAccessCode((server) => ({
    title: 'Servicio',
    verify: {
      lead: server ? 'Introduce el PIN del servicio para abrir Servicio.' : 'Introduce el PIN de administrador de esta computadora para abrir Servicio.',
      submit: 'Abrir',
    },
    setup: {
      lead: server
        ? 'Aún no hay PIN del servicio. Créalo con una cuenta Nube con rol admin para abrir Servicio.'
        : 'Aún no hay PIN de administrador en esta computadora. Crea uno para abrir Servicio.',
      submit: 'Guardar y abrir',
    },
  }));
}

/** @param {{ adminCodeSet: boolean, server: boolean, onAsk: () => void }} p server: the PIN lives on Nube */
function ServiceLock({ adminCodeSet, server, onAsk }) {
  // Server mode: whether Nube holds a PIN is not known here (no network call), so one neutral line;
  // the dialog itself asks Nube and opens in verify or setup.
  const hint = server
    ? 'Esta sección se abre con el PIN del servicio.'
    : adminCodeSet
      ? 'Escribe el PIN de administrador para cambiar el servicio.'
      : 'Crea un PIN de administrador para cambiar el servicio.';
  return (
    <section class="svc-lock" aria-labelledby="svc-lock-title">
      <h5 id="svc-lock-title" class="settings-card__title">Sección protegida</h5>
      <p class="settings-acc-hint">{hint}</p>
      <Button primary class="wb-btn-sm" onClick={onAsk}>{server || adminCodeSet ? 'Escribir PIN' : 'Crear PIN'}</Button>
    </section>
  );
}

function ImportPreview({ preview, targets, onChange, onCancel, onUse }) {
  return (
    <div class="svc-import" role="region" aria-label="Revisar archivo">
      <p class="settings-card__title">Revisar «{preview.name}»</p>
      {preview.lines.length
        ? <ul class="svc-lines">{preview.lines.map((l) => <li>{l}</li>)}</ul>
        : <p class="settings-acc-hint">El archivo es igual a lo que tienes aquí.</p>}
      {preview.localOnly.length > 0 && (
        <fieldset class="svc-fieldset">
          <legend class="settings-card__title">Solo esta computadora tiene: {preview.localOnly.map((w) => `«${w.label}»`).join(', ')}</legend>
          <label class="svc-radio"><input type="radio" checked={!preview.retireLocalOnly} onChange={() => onChange({ retireLocalOnly: false })} />Conservarlas</label>
          <label class="svc-radio"><input type="radio" checked={preview.retireLocalOnly} onChange={() => onChange({ retireLocalOnly: true })} />Retirarlas</label>
          {preview.retireLocalOnly && preview.localOnly.some((w) => w.inUse) && (
            <label class="svc-field">Mover su gente a
              <select class="profile-input" value={preview.target} onChange={(e) => onChange({ target: e.currentTarget.value })}>
                {targets.map((t) => <option value={t.id}>{t.label}</option>)}
              </select>
            </label>
          )}
        </fieldset>
      )}
      <div class="svc-actions">
        <Button class="wb-btn-secondary wb-btn-sm" onClick={onCancel}>Cancelar</Button>
        <Button primary class="wb-btn-sm" onClick={onUse}>Usar este archivo</Button>
      </div>
    </div>
  );
}

export function SettingsService({ initial, code: initialCode = null } = {}) {
  const loaded = useServiceConfig() || initial;
  const [draft, setDraft] = useState(null);
  const [moves, setMoves] = useState({});
  const [retiring, setRetiring] = useState(null);
  const [preview, setPreview] = useState(null);
  // The checked admin code: memory only, never localStorage or a log. Sent with the save.
  const [adminCode, setAdminCode] = useState(initialCode);
  const [message, setMessage] = useState({ error: '', notice: '' });
  const [busy, setBusy] = useState(false);
  const lock = useRef({ asking: false, watch: null });
  // Nube on (no server flag yet) also means the service PIN: read locally, no network.
  const [nubeOn, setNubeOn] = useState(false);
  useEffect(() => {
    import('./cloud-sync/nube-sync-policy.mjs').then((m) => setNubeOn(m.isCloudSyncActive()), () => {});
  }, []);
  const ask = async () => {
    if (lock.current.asking) return;
    lock.current.asking = true;
    const res = await unlockService(askAdminCode);
    lock.current.asking = false;
    if (res.code) setAdminCode(res.code);
    else leaveServicePanel(lock.current.watch?.previous());
  };
  useEffect(() => {
    const watch = watchServicePanel(() => void ask(), () => {
      setAdminCode(relockService().code);
      setDraft(null); setMoves({}); setRetiring(null); setPreview(null); setMessage({ error: '', notice: '' });
    });
    lock.current.watch = watch;
    return watch.stop;
  }, []);
  if (!loaded) return <p class="settings-acc-hint">Abre R+ con tu contraseña para ver el servicio.</p>;
  if (!adminCode) {
    const server = !!loaded.adminPinServer || nubeOn;
    return <ServiceLock adminCodeSet={loaded.adminCodeSet} server={server} onAsk={() => void ask()} />;
  }

  const saved = loaded.config;
  const work = draft || saved;
  const counts = patientCountsByWard(getPatients());
  const rows = wardRows(work, saved, loaded.usage, counts);
  const lines = changeLines(saved, work, moves);
  const dirty = lines.length > 0;
  const edit = (fn) => { const next = clone(work); fn(next); setDraft(next); setMessage({ error: '', notice: '' }); };
  const ward = (cfg, id) => cfg.wards.find((w) => w.id === id);
  const targetsFor = (id) => rows.wards.concat(rows.rotations).filter((r) => r.id !== id);

  const retire = (row) => {
    if (!wardInUse(row.id, loaded.usage, counts)) return edit((c) => { ward(c, row.id).retired = true; });
    setRetiring({ id: row.id, target: targetsFor(row.id)[0]?.id || '' });
  };
  const confirmRetire = () => {
    edit((c) => { ward(c, retiring.id).retired = true; });
    setMoves({ ...moves, [retiring.id]: retiring.target });
    setRetiring(null);
  };
  const restore = (id) => {
    edit((c) => { ward(c, id).retired = false; });
    const rest = { ...moves };
    delete rest[id];
    setMoves(rest);
  };
  const discard = () => { setDraft(null); setMoves({}); setRetiring(null); setMessage({ error: '', notice: '' }); };

  const save = async () => {
    setBusy(true);
    // Main asks Nube first in server PIN mode (lib/admin-pin-server.mjs).
    const { nubePinAuth } = await import('./clinical-teams/shared.mjs');
    const res = await window.electronAPI.dbServiceConfigSave({ config: work, moves, adminCode, nube: await nubePinAuth() });
    setBusy(false);
    if (!res?.ok) return setMessage({ error: res?.error || 'No se pudo guardar.', notice: '' });
    const moved = movePatients(getPatients(), moves);
    if (moved) await persistClinicalState({ immediate: true });
    publishServiceConfig({ config: res.config, usage: res.usage, adminCodeSet: loaded.adminCodeSet, adminPinServer: loaded.adminPinServer });
    setDraft(null); setMoves({});
    const done = moved ? `Guardado. ${plural(moved, 'paciente cambió', 'pacientes cambiaron')} de sala.` : 'Guardado.';
    setMessage({ error: '', notice: `${done} Enviando a los servidores…` });
    const pushed = await pushServiceConfigToServers(res.config, undefined, adminCode);
    setMessage({
      error: pushed.problems.length ? `No se actualizó: ${pushed.problems.join(' · ')}` : '',
      notice: pushed.sent.length ? `${done} Enviado a: ${pushed.sent.join(', ')}.` : done,
    });
  };

  const exportFile = () => {
    const day = new Date().toISOString().slice(0, 10);
    download(`servicio-${slugifyWard(saved.serviceName || 'rplus')}-${day}.json`, serializeServiceFile(saved, new Date().toISOString()));
    setMessage({ error: '', notice: 'Archivo guardado. Sin pacientes, sin contraseñas, sin claves.' });
  };
  const pickFile = async (e) => {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    const parsed = parseServiceFile(await file.text());
    if (!parsed.ok) return setMessage({ error: parsed.error, notice: '' });
    const base = mergeServiceFile(work, parsed.file);
    const localOnly = base.localOnly.map((id) => ({ id, label: ward(work, id).label, inUse: wardInUse(id, loaded.usage, counts) }));
    const fileIds = new Set(parsed.file.wards.filter((w) => !w.retired).map((w) => w.id));
    const firstTarget = base.config.wards.find((w) => fileIds.has(w.id))?.id || '';
    setPreview({ name: file.name, file: parsed.file, localOnly, retireLocalOnly: false, target: firstTarget, lines: changeLines(work, base.config) });
  };
  const changePreview = (patch) => {
    const next = { ...preview, ...patch };
    next.lines = changeLines(work, mergeServiceFile(work, next.file, { retireLocalOnly: next.retireLocalOnly }).config);
    setPreview(next);
  };
  const useFile = () => {
    const merged = mergeServiceFile(work, preview.file, { retireLocalOnly: preview.retireLocalOnly });
    const extra = {};
    if (preview.retireLocalOnly) for (const w of preview.localOnly) if (w.inUse) extra[w.id] = preview.target;
    setDraft(merged.config);
    setMoves({ ...moves, ...extra });
    setPreview(null);
    setMessage({ error: '', notice: 'Revisa los cambios y guarda.' });
  };
  const importTargets = preview
    ? mergeServiceFile(work, preview.file).config.wards.filter((w) => !w.retired && !preview.localOnly.some((l) => l.id === w.id))
    : [];

  const rowProps = (row) => ({
    row,
    retiring: retiring?.id === row.id ? retiring : null,
    targets: targetsFor(row.id),
    onLabel: (v) => edit((c) => { ward(c, row.id).label = v; }),
    onKind: (kind) => edit((c) => { ward(c, row.id).kind = kind; }),
    onRetire: () => retire(row),
    onTarget: (target) => setRetiring({ ...retiring, target }),
    onCancel: () => setRetiring(null),
    onConfirm: confirmRetire,
  });

  return (
    <div class="svc">
      <div class="svc-head">
        <p class="settings-acc-hint">Cambia salas y nombres. Todo en una sola lista. Nada cambia hasta que guardes.</p>
        <label class="wb-btn wb-btn-secondary wb-btn-sm svc-file">Importar…
          <input type="file" accept=".json,application/json" onChange={pickFile} />
        </label>
        <Button class="wb-btn-secondary wb-btn-sm" onClick={exportFile}>Exportar ajustes</Button>
      </div>
      {preview && <ImportPreview preview={preview} targets={importTargets} onChange={changePreview} onCancel={() => setPreview(null)} onUse={useFile} />}

      <div class="settings-card-stack">
        <div class="settings-card">
          <div class="settings-card__copy">
            <label class="settings-card__title" for="svc-service-name">Nombre del servicio</label>
            <p class="settings-card__desc">Sale en el censo cuando tu perfil no tiene otro.</p>
          </div>
          <div class="settings-card__action">
            <input id="svc-service-name" class="profile-input" value={work.serviceName} maxLength={80} placeholder="Medicina Interna"
              onInput={(e) => { const v = e.currentTarget.value; edit((c) => { c.serviceName = v; }); }} />
          </div>
        </div>
      </div>

      <div class="settings-card-stack svc-table">
        <div class="svc-row svc-row--head" aria-hidden="true"><span>Sala</span><span>Guardia</span><span>Pacientes</span><span>Médicos y equipos</span><span /></div>
        {rows.wards.map((row) => <WardRow key={row.id} {...rowProps(row)} />)}
        <div class="svc-add"><Button class="wb-btn-ghost wb-btn-sm" onClick={() => edit((c) => Object.assign(c, addWard(c, { label: 'Sala nueva', kind: 'aparte' })))}>+ Agregar sala</Button></div>
      </div>

      <div class="settings-card-stack svc-table">
        <div class="svc-row svc-row--head svc-row--rot" aria-hidden="true"><span>Rotaciones fuera del servicio</span><span>Pacientes</span><span>Médicos y equipos</span><span /></div>
        {rows.rotations.map((row) => <WardRow key={row.id} rotation {...rowProps(row)} />)}
        <div class="svc-add"><Button class="wb-btn-ghost wb-btn-sm" onClick={() => edit((c) => Object.assign(c, addWard(c, { label: 'Rotación nueva', kind: 'rotacion' })))}>+ Agregar rotación</Button></div>
      </div>

      {rows.retired.length > 0 && (
        <details class="svc-retired">
          <summary>Retiradas ({rows.retired.length})</summary>
          {rows.retired.map((row) => (
            <div class="svc-retired__row">
              <span>{row.label}{moves[row.id] ? ` → ${ward(work, moves[row.id])?.label}` : ''}</span>
              <Button class="wb-btn-ghost wb-btn-sm" onClick={() => restore(row.id)}>Restaurar</Button>
            </div>
          ))}
        </details>
      )}

      {message.error && <p class="svc-error" role="alert">{message.error}</p>}
      {message.notice && <p class="settings-acc-hint" role="status">{message.notice}</p>}

      {dirty && (
        <div class="svc-bar" role="region" aria-label="Cambios sin guardar">
          <div class="svc-bar__copy">
            <p class="settings-card__title">{plural(lines.length, 'cambio sin guardar', 'cambios sin guardar')}</p>
            <ul class="svc-lines">{lines.map((l) => <li>{l}</li>)}</ul>
          </div>
          <div class="svc-actions">
            <Button class="wb-btn-secondary wb-btn-sm" onClick={discard}>Descartar</Button>
            <Button primary class="wb-btn-sm" onClick={save} disabled={busy}>{busy ? 'Guardando…' : 'Guardar cambios'}</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Draw into the empty #settings-service-body. Call before settings-dropdown.mjs builds the panels. */
export function mountSettingsService() {
  const host = document.getElementById('settings-service-body');
  if (host && !host.firstElementChild) render(<SettingsService />, host);
}
