/** Go to the Laboratorio area of a patient, on one of its parts: 'cult' (Cultivos) or 'labs'. Closes the ward page. */
import { showToast } from '../../ui-toast.mjs';

export async function goLab(patientId, part) {
  try {
    const { selectPatient } = await import('../patients-select.mjs');
    const { switchAppTab } = await import('../app-tabs.mjs');
    const { switchInnerTab } = await import('../expediente-navigation.mjs');
    selectPatient(patientId);
    document.dispatchEvent(new Event('rpc:patient-open')); // the ward pages close themselves on this
    switchAppTab('lab');
    switchInnerTab(part);
  } catch (err) {
    console.error('[ward] go lab', err);
    showToast('No se pudo abrir Laboratorio.', 'error');
  }
}
