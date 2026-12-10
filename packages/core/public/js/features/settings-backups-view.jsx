/**
 * Ajustes → «Respaldos» section body. Preact (Phase 3): same DOM, ids, classes and data-* hooks the static
 * partial had. UI only: every action stays in its owner, wired by `data-onclick` / `data-onchange`.
 * Every control is UNCONTROLLED and drawn once at boot; other modules fill the status text/icon
 * (`syncSettingsStatusCards`), un-hide `#settings-preimport-restore-wrap` and fill `#settings-daily-copies`,
 * set the auto-backup selects and enable `#btn-undo-op`. Layout: board A04A (one full backup, then parts).
 * settings-dropdown.mjs still turns the <details> into a panel.
 */
import { render } from 'preact';
import { Button } from '../ui-kit/kit.jsx';

const HINT = 'settings-card__desc settings-acc-hint settings-acc-hint--tight';

function Card({ title, desc, children }) {
  return (
    <div class="settings-card">
      <div class="settings-card__copy">
        <p class="settings-card__title">{title}</p>
        {desc && <p class={HINT}>{desc}</p>}
      </div>
      <div class="settings-card__action">{children}</div>
    </div>
  );
}

const Act = ({ fn, label = 'Exportar…', ...rest }) => (
  <Button class="wb-btn-secondary wb-btn-sm" data-onclick={fn} {...rest}>{label}</Button>
);

const Stack = ({ children }) => <div class="settings-card-stack">{children}</div>;
const Label = ({ children }) => <p class="settings-section-label">{children}</p>;

export function SettingsBackups() {
  return (
    <>
      <div class="settings-status-card" data-settings-backup-status="">
        <span class="settings-status-icon" data-state="ok" aria-hidden="true"></span>
        <div class="settings-status-text">
          <p class="settings-status-title" data-settings-backup-title="">Respaldos</p>
          <p class="settings-status-sub" data-settings-backup-sub=""></p>
        </div>
        <Button primary class="wb-btn-sm" data-onclick="runAutoBackupNow">Respaldar ahora</Button>
      </div>
      <div id="settings-preimport-restore-wrap" class="settings-preimport-box" style="display:none;">
        <p class="settings-preimport-label">Copia automática antes de importar todo</p>
        <p class="settings-preimport-meta" id="settings-preimport-meta">—</p>
        <Button class="wb-btn-secondary wb-btn-sm" data-onclick="restorePreimportBackupPrompt">Restaurar esa copia…</Button>
      </div>
      <p class="settings-section-label" id="settings-daily-copies-label" style="display:none;">Copias diarias dentro de R+</p>
      <div class="settings-card-stack" id="settings-daily-copies" style="display:none;"></div>
      <Label>Todo R+</Label>
      <Stack>
        <Card title="Respaldo completo" desc="Un archivo con pacientes, notas, indicaciones, labs, Manejo y Agenda. Este mismo archivo se restaura aquí.">
          <Act fn="exportDataBackup" label="Guardar…" aria-label="Guardar respaldo completo" />
          <Act fn="triggerImportBackup" label="Restaurar…" aria-label="Restaurar respaldo completo" />
        </Card>
      </Stack>
      <Label>Parte</Label>
      <Stack>
        <Card title="Un paciente" desc="El paciente abierto.">
          <Act fn="exportActivePatientBackup" label="Guardar…" aria-label="Guardar un paciente" />
          <Act fn="triggerImportActivePatientBackup" label="Restaurar…" aria-label="Restaurar un paciente" />
        </Card>
        <Card title="Por rango o varios" desc="Por fechas, o eliges del censo.">
          <Act fn="exportRangeBackupPrompt" label="Rango…" aria-label="Guardar por rango" />
          <Act fn="closeSettingsDropdown" data-onclick-2="openExportPatientsModal" label="Elegir…" aria-label="Elegir pacientes para guardar" />
          <Act fn="triggerImportRangeBackup" label="Restaurar…" aria-label="Restaurar por rango o varios" />
        </Card>
        <Card title="Excel para análisis" desc="Una hoja por tipo de dato. No se restaura."><Act fn="exportPatientDataXlsx" aria-label="Exportar Excel para análisis" /></Card>
      </Stack>
      <Label>Auto-respaldo</Label>
      <Stack>
        <Card title="Frecuencia">
          <select id="auto-backup-frequency" class="settings-acc-select settings-acc-select--compact" data-onchange="updateAutoBackupSettingsFromUi" aria-label="Frecuencia">
            <option value="off">Desactivado</option>
            <option value="daily">Diario</option>
            <option value="weekly">Semanal</option>
          </select>
        </Card>
        <Card title="Retención">
          <select id="auto-backup-retention" class="settings-acc-select settings-acc-select--compact" data-onchange="updateAutoBackupSettingsFromUi" aria-label="Retención">
            <option value="3">3 archivos</option>
            <option value="7">7 archivos</option>
            <option value="14">14 archivos</option>
          </select>
        </Card>
        <Card title="Deshacer última operación" desc="Guarda una copia de lo anterior solo mientras R+ está abierto. Al cerrar R+, la copia se pierde.">
          <Button class="wb-btn-secondary wb-btn-sm" id="btn-undo-op" data-onclick="undoLastOperation" disabled title="Revierte la última operación destructiva (eliminar paciente o importar).">Deshacer</Button>
        </Card>
      </Stack>
      <details class="settings-tools">
        <summary>
          <span class="settings-card__title">Herramientas</span>
          <span class="settings-acc-hint settings-acc-hint--tight">Duplicados de labs, recuperar censo, registro de cambios, archivo para otro equipo, catálogo</span>
        </summary>
        <Stack>
          <Card title="Duplicados en historial de labs" desc="Busca entradas repetidas en todos los pacientes y conserva la más antigua.">
            <Act fn="openLabHistoryDedupeReview" data-onclick-args='["all"]' label="Revisar…" aria-label="Revisar duplicados de labs" />
          </Card>
          <Card title="Recuperar censo desde base" desc="Lee pacientes guardados aunque la lista esté vacía."><Act fn="exportRecoverCensusRangeJson" aria-label="Exportar censo recuperado" /></Card>
          <Card title="Registro de cambios"><Act fn="exportAuditLog" label="Exportar" aria-label="Exportar registro de cambios" /></Card>
          <Card title="Archivo para otro equipo" desc="Archivo de texto para pasar datos a otro equipo, con contraseña opcional.">
            <Act fn="exportSyncBundlePrompt" aria-label="Exportar archivo para otro equipo" /> <Act fn="triggerImportSyncBundle" label="Importar…" aria-label="Importar archivo de otro equipo" />
          </Card>
          <Card title="Catálogo de medicamentos" desc="Acentos y palabras clave de SOAP y del perfil farmacoterapéutico. Sin datos de pacientes.">
            <Act fn="exportMedCatalogBundle" aria-label="Exportar catálogo de medicamentos" /> <Act fn="triggerImportMedCatalog" label="Importar…" aria-label="Importar catálogo de medicamentos" />
          </Card>
        </Stack>
      </details>
    </>
  );
}

/** Draw the section into the empty #settings-backups-body. Call before settings-dropdown.mjs builds the panels. */
export function mountSettingsBackups() {
  const host = document.getElementById('settings-backups-body');
  if (host && !host.firstElementChild) render(<SettingsBackups />, host);
}
