/**
 * «Estado de R+»: fixed rules that turn what R+ knows into one row per check.
 * Pure. state: 'ok' | 'warn' (will fail soon) | 'bad' (fails now).
 */
const DAY = 24 * 3600000;
const NAMES = { nota: 'la nota', indicaciones: 'las indicaciones', listado: 'el listado' };

const row = (id, title, state, line, actionId, label) => ({
  id, title, state, line, action: actionId ? { id: actionId, label } : null,
});

function when(ms) {
  return new Date(ms).toLocaleString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
}

/** Time of the newest daily copy file that is not empty (list is newest first); 0 when none. */
export function newestCopyAt(copies) {
  const copy = (copies || []).find((c) => c && c.size > 0);
  return copy ? Date.parse(copy.createdAt) || 0 : 0;
}

function backup({ now, lastBackupAt, patientCount }) {
  const make = (state, line) => row('backup', 'Último respaldo', state, line, 'backup', 'Respaldar ahora');
  if (!lastBackupAt) return make(patientCount ? 'bad' : 'warn', 'Nunca se ha guardado un respaldo en este equipo.');
  const days = Math.floor((now - lastBackupAt) / DAY);
  if (days > 14) return make('bad', `No hay respaldo desde hace ${days} días.`);
  if (days > 7) return make('warn', `El último respaldo tiene ${days} días. Debe ser de 7 o menos.`);
  return make('ok', `${when(lastBackupAt)}.`);
}

function auto({ auto: cfg }) {
  if (cfg.frequency === 'off') {
    return row('auto', 'Respaldo automático', 'warn', 'Está apagado. R+ no guarda copias solo.', 'enable-auto', 'Activar diario');
  }
  const every = cfg.frequency === 'daily' ? 'Diario' : 'Semanal';
  return row('auto', 'Respaldo automático', 'ok', `${every}. Las copias se guardan dentro de R+.`, 'open-backups', 'Ver respaldos');
}

function documents({ system }) {
  const failed = system.documents.filter((d) => d.error).map((d) => NAMES[d.generator]);
  const state = failed.length ? 'bad' : 'ok';
  const line = failed.length
    ? `No se puede crear: ${failed.join(', ')}.`
    : 'La nota, las indicaciones y el listado se llenan bien con un paciente inventado.';
  return row('documents', 'Prueba de documentos', state, line, failed.length ? 'copy' : 'recheck', failed.length ? 'Copiar resumen' : 'Probar otra vez');
}

function templates({ system }) {
  const problems = system.documents.flatMap((d) => d.problems);
  if (!problems.length) return row('templates', 'Plantillas', 'ok', 'No falta ninguna etiqueta.');
  const more = problems.length > 2 ? ` Y ${problems.length - 2} más.` : '';
  return row('templates', 'Plantillas', 'bad', problems.slice(0, 2).join(' ') + more, 'copy', 'Copiar resumen');
}

function sync({ now, nube }) {
  const make = (state, line, label) => row('sync', 'Sincronización con Nube', state, line, label && 'open-nube', label);
  if (!nube.active) return make('ok', 'Nube apagada. Los datos están solo en este equipo.');
  if (!nube.hasToken) return make('bad', 'La sesión de Nube se cerró. Los cambios no se envían.', 'Volver a entrar');
  const sent = nube.lastPushAt ? Date.parse(nube.lastPushAt) : 0;
  const queued = `${nube.pending} ${nube.pending === 1 ? 'cambio' : 'cambios'} sin enviar`;
  if (nube.status === 'error') return make('bad', `Nube marca un error. Hay ${queued}.`, 'Abrir Nube');
  if (nube.pending > 0 && now - sent > DAY) {
    return make('bad', `No envía ${sent ? `desde el ${when(sent)}` : 'nada todavía'}. Hay ${queued}.`, 'Abrir Nube');
  }
  if (nube.pending > 0 && nube.status !== 'syncing') return make('warn', `Hay ${queued}.`, 'Abrir Nube');
  return make('ok', sent ? `Último envío: ${when(sent)}.` : 'Conectada. Nada pendiente.', 'Abrir Nube');
}

function database({ system }) {
  const { state, damaged } = system.db;
  if (damaged) return row('database', 'Base de datos', 'bad', 'La base de datos tiene daños. Guarda una copia hoy y pide ayuda.', 'export-db', 'Guardar copia');
  if (damaged === null) {
    return row('database', 'Base de datos', 'warn', state === 'locked' ? 'Está bloqueada y no se pudo revisar.' : 'No está abierta y no se pudo revisar.', 'recheck', 'Revisar ahora');
  }
  return row('database', 'Base de datos', 'ok', 'Abierta, cifrada y sin daños.', 'recheck', 'Revisar ahora');
}

function version({ system }) {
  const make = (state, line, id, label) => row('version', 'Versión de R+', state, line, id, label);
  const v = system.version;
  if (system.signature === 'rejected') {
    return make('warn', `${v}. Se rechazó una actualización: su firma no es válida. R+ usa la versión anterior.`, 'open-app', 'Ver actualización');
  }
  if (system.updateError) return make('warn', `${v}. No se pudo buscar o bajar la actualización.`, 'open-app', 'Ver actualización');
  if (system.updateReady) return make('ok', `${v}. La ${system.updateReady} se instala al cerrar R+.`, 'open-app', 'Ver actualización');
  const signed = system.signature === 'ok' ? 'firma correcta' : 'copia de desarrollo, sin firma';
  return make('ok', `${v}, ${signed}.`, 'open-app', 'Ver actualización');
}

/** Without the desktop self-check (`system`) those rows are left out, never shown green. */
export function buildChecks(input) {
  const rows = [backup(input), auto(input)];
  if (input.system) rows.push(documents(input), templates(input));
  rows.push(sync(input));
  if (input.system) {
    if (input.dbMode) rows.push(database(input));
    rows.push(version(input));
  } else {
    rows.push(row('self', 'Revisión interna', 'warn', 'No se pudieron revisar documentos, base ni versión.', 'recheck', 'Probar otra vez'));
  }
  return rows;
}

export function summarize(rows) {
  const bad = rows.filter((r) => r.state === 'bad').length;
  const warn = rows.filter((r) => r.state === 'warn').length;
  return { level: bad ? 'bad' : warn ? 'warn' : 'ok', bad, warn };
}

/** The quiet signs: warnings get a dot on the gear, failures get the pill. */
export function signFor({ bad, warn }) {
  if (!bad) return { dot: warn > 0, pill: '' };
  return { dot: false, pill: `R+: ${bad} ${bad === 1 ? 'cosa' : 'cosas'} que arreglar` };
}

const WORDS = { ok: 'BIEN', warn: 'REVISAR', bad: 'FALLA' };

/** Text for whoever looks after R+. Check results only, no patient data. */
export function summaryText(rows, appVersion) {
  return [`Estado de R+ ${appVersion || ''}`.trim(), ...rows.map((r) => `[${WORDS[r.state]}] ${r.title}: ${r.line}`)].join('\n');
}
