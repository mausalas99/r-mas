export const CURRICULUM_VERSION = 21;

/** Ward screens (ward-nav.mjs) exist only in an app whose layout has them: R+ yes, Neumo no. */
const WARD = typeof document === 'undefined' || !!document.getElementById('ward-nav');
const ward = (...ids) => (WARD ? ids : []);

export const SALA_CHAPTERS = [
  {
    id: 'ch-map',
    title: 'Cómo está armada R+',
    stepIds: [
      'map_tabs',
      'map_sidebar',
      'map_add_patient',
      'map_incomplete',
      'servicio_default',
    ],
  },
  {
    id: 'ch-patient-lab',
    title: 'Laboratorio',
    stepIds: [
      'map_lab_teaser',
      'lab_parse',
      'lab_view',
      'sala_tend',
      'sala_tend_chart',
    ],
  },
  {
    id: 'ch-chart',
    title: 'Paciente · Clínico',
    stepIds: [
      'sala_expediente_tabs',
      ...ward('sala_resumen_mas'),
      'estado_actual',
      'estado_actual_registro',
      'estado_actual_review',
      'eventualidades',
    ],
  },
  {
    id: 'ch-salida',
    title: 'Medicamentos y salida',
    stepIds: ['sala_med', 'listado_problemas', 'sala_vpo'],
  },
  {
    id: 'ch-agenda',
    title: WARD ? 'Toda la sala' : 'Agenda',
    stepIds: ['sala_agenda', ...ward('sala_pedidos', 'sala_infecciones', 'sala_servicio')],
  },
  {
    id: 'ch-team',
    title: 'Equipo',
    stepIds: ['livesync_desktop', 'livesync_mobile', 'wrap'],
  },
];

/** Interconsulta: mapa de la app primero (tablero de equipos, no barra
 * lateral — ver 8.2.2 board redesign); laboratorio incluye tendencias. */
export const IC_CHAPTERS = [
  {
    id: 'ch-ic-map',
    title: 'Cómo está armada R+',
    stepIds: [
      'map_tabs',
      'ic_board_map',
      'ic_board_drilldown',
      'ic_board_actions',
    ],
  },
  {
    id: 'ch-ic-lab',
    title: 'Laboratorio',
    stepIds: [
      'map_lab_teaser',
      'lab_parse',
      'lab_view',
      'sala_tend',
      'sala_tend_chart',
    ],
  },
  {
    id: 'ch-ic-chart',
    title: 'Paciente y clínico',
    stepIds: [
      'ic_expediente_tabs',
      'ic_consult_band',
      'sala_med',
      'ic_nota',
      'ic_indica',
    ],
  },
  {
    id: 'ch-ic-settings',
    title: 'Ajustes y perfil',
    stepIds: ['ic_exports', 'profile'],
  },
  {
    id: 'ch-ic-team',
    title: 'Equipo',
    stepIds: ['livesync_desktop', 'livesync_mobile', 'wrap'],
  },
];

export const GUARDIA_V7_CHAPTERS = [
  {
    id: 'ch-guardia-modo',
    title: 'Modo Guardia',
    stepIds: [
      'gv7_guardia_chip',
      'gv7_guardia_tab',
      'gv7_guardia_scope',
      'gv7_guardia_toggle',
      'gv7_guardia_exit',
    ],
  },
  {
    id: 'ch-guardia-censo',
    title: 'Censo y alcance',
    stepIds: ['gv7_censo_r1', 'gv7_censo_r4', 'gv7_censo_sync'],
  },
  {
    id: 'ch-guardia-nube',
    title: 'Nube y equipos',
    stepIds: [
      'gv7_lan_wifi',
      'gv7_lan_directorio',
      'gv7_lan_rotacion',
      'gv7_rotacion_rejoin',
      'gv7_inherit_patients',
    ],
  },
  {
    id: 'ch-guardia-movil',
    title: 'iPad y móvil',
    stepIds: ['gv7_mobile_link', 'gv7_mobile_scope', 'gv7_mobile_vs_sala'],
  },
];

export const QUICK_ROUTE_CHAPTERS = [
  {
    id: 'ch-quick-route',
    title: 'Ruta rápida',
    stepIds: [
      'map_tabs',
      'map_add_patient',
      'lab_parse',
      'gv7_guardia_chip',
      'gv7_lan_wifi',
      'quick_wrap',
    ],
  },
];

export const QUICK_ROUTE_HUB_MODULE = {
  id: 'ch-quick-route',
  label: 'Ruta rápida · mapa, alta y turno',
  chapterId: 'ch-quick-route',
  branch: 'quick-route',
  stepCount: QUICK_ROUTE_CHAPTERS[0].stepIds.length,
};

export const GUARDIA_V7_HUB_MODULES = GUARDIA_V7_CHAPTERS.map((ch) => ({
  id: ch.id,
  label: ch.title,
  chapterId: ch.id,
  branch: 'guardia-v7',
  stepCount: ch.stepIds.length,
}));

export const SALA_HUB_MODULES = [
  { id: 'mod-ch1', chapterId: 'ch-map', label: 'Cómo está armada R+', branch: 'sala' },
  { id: 'mod-ch2', chapterId: 'ch-patient-lab', label: 'Laboratorio (Labs · Tendencias · Cultivos)', branch: 'sala' },
  { id: 'mod-ch3', chapterId: 'ch-chart', label: 'Paciente · Clínico', branch: 'sala' },
  { id: 'mod-ch4', chapterId: 'ch-salida', label: 'Medicamentos y salida', branch: 'sala' },
  { id: 'mod-ch5', chapterId: 'ch-agenda', label: WARD ? 'Toda la sala (Agenda · Pedidos · Infecciones · Servicio)' : 'Agenda del turno', branch: 'sala' },
  { id: 'mod-ch6', chapterId: 'ch-team', label: 'Equipo (Nube + móvil)', branch: 'sala' },
];

export const IC_HUB_MODULES = IC_CHAPTERS.map((ch) => ({
  id: ch.id,
  label: ch.title,
  chapterId: ch.id,
  branch: 'interconsulta',
  stepCount: ch.stepIds.length,
}));

function chaptersForBranch(branch) {
  if (branch === 'interconsulta') return IC_CHAPTERS;
  if (branch === 'guardia-v7') return GUARDIA_V7_CHAPTERS;
  if (branch === 'quick-route') return QUICK_ROUTE_CHAPTERS;
  return SALA_CHAPTERS;
}

export function getSalaTourSteps() {
  return SALA_CHAPTERS.flatMap((c) => c.stepIds.slice());
}

export function getInterconsultaTourSteps() {
  return IC_CHAPTERS.flatMap((c) => c.stepIds.slice());
}

export function getGuardiaV7TourSteps() {
  return GUARDIA_V7_CHAPTERS.flatMap((c) => c.stepIds.slice());
}

export function getQuickRouteTourSteps() {
  return QUICK_ROUTE_CHAPTERS.flatMap((c) => c.stepIds.slice());
}

export function getChapterForStep(stepId, branch) {
  const chapters = chaptersForBranch(branch);
  for (const ch of chapters) {
    if (ch.stepIds.includes(stepId)) return ch;
  }
  return { id: 'unknown', title: '' };
}

export function getChapterProgressLabel(stepId, branch) {
  if (branch === 'quick-route') {
    const steps = getQuickRouteTourSteps();
    const idx = steps.indexOf(stepId);
    const ch = QUICK_ROUTE_CHAPTERS[0];
    return {
      chapterTitle: ch?.title || 'Ruta rápida',
      stepInChapter: idx >= 0 ? idx + 1 : 1,
      chapterSteps: steps.length,
      chapterIndex: 1,
      chapterCount: 1,
      isCompanion: false,
    };
  }

  const ch = getChapterForStep(stepId, branch);
  const chapters = chaptersForBranch(branch);
  const chapter = chapters.find((c) => c.id === ch.id);
  if (!chapter) {
    const linear =
      branch === 'guardia-v7'
        ? getGuardiaV7TourSteps()
        : branch === 'interconsulta'
          ? getInterconsultaTourSteps()
          : getSalaTourSteps();
    const linearIdx = linear.indexOf(stepId);
    return {
      chapterTitle: ch.title || '',
      stepInChapter: linearIdx >= 0 ? linearIdx + 1 : 1,
      chapterSteps: linear.length,
      chapterIndex: 1,
      chapterCount: chapters.length,
      isCompanion: false,
    };
  }
  const stepInChapter = chapter.stepIds.indexOf(stepId) + 1;
  return {
    chapterTitle: chapter.title,
    stepInChapter,
    chapterSteps: chapter.stepIds.length,
    chapterIndex: chapters.findIndex((c) => c.id === chapter.id) + 1,
    chapterCount: chapters.length,
    isCompanion: false,
  };
}

export function getFirstStepIdForChapter(chapterId, branch) {
  const ch = getChapterById(chapterId, branch);
  return ch && ch.stepIds.length ? ch.stepIds[0] : null;
}

export function getChapterById(chapterId, branch) {
  return chaptersForBranch(branch).find((c) => c.id === chapterId) || null;
}

export function getTourStepsForChapter(chapterId, branch) {
  const ch = getChapterById(chapterId, branch);
  return ch ? ch.stepIds.slice() : [];
}

export function isValidStepForBranch(stepId, branch, _mode) {
  if (branch === 'guardia-v7') return getGuardiaV7TourSteps().includes(stepId);
  if (branch === 'quick-route') return getQuickRouteTourSteps().includes(stepId);
  const steps = branch === 'interconsulta' ? getInterconsultaTourSteps() : getSalaTourSteps();
  return steps.includes(stepId);
}

const LEGACY_STEP_ID_MAP = new Map([
  ['estado_actual_snapshot', 'estado_actual_review'],
  ['estado_actual_charts', 'estado_actual_review'],
  ['estado_actual_historial', 'estado_actual_review'],
  ['sala_soap', 'sala_med'],
  ['historia_clinica', 'estado_actual'],
  ['gv7_lan_pin', 'gv7_lan_directorio'],
  // Modo Guardia lost its top bar (mode title, trust-strip chips, "Entregar
  // guardia") in the 8.3.x cleanup — Guardia is monitor-only now. Send saved
  // progress pointers at the retired trust-strip step or anywhere in the
  // retired entrega/handoff chapter to the nearest step that still exists.
  ['gv7_trust_strip', 'gv7_guardia_toggle'],
  ['gv7_entrega_phase', 'gv7_lan_wifi'],
  ['gv7_entrega_patient', 'gv7_lan_wifi'],
  ['gv7_entrega_roster', 'gv7_lan_wifi'],
  ['gv7_entrega_pendientes', 'gv7_lan_wifi'],
  ['gv7_fin_turno', 'gv7_lan_wifi'],
]);

// Interconsulta lost its sidebar to the 8.2.2 team-board redesign — a saved
// progress pointer at the old sidebar/alta steps resumes at the new
// board-intro step instead of failing validation and restarting.
const INTERCONSULTA_RETIRED_STEP_IDS = new Set(['map_sidebar', 'map_add_patient', 'map_incomplete']);

/** Maps legacy tour step ids after curriculum merges. */
export function migrateTourStepId(stepId, branch) {
  if (branch === 'interconsulta' && INTERCONSULTA_RETIRED_STEP_IDS.has(stepId)) return 'ic_board_map';
  return LEGACY_STEP_ID_MAP.get(stepId) || stepId;
}
