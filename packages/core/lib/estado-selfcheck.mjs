/**
 * «Estado de R+», main-process half: fill each .docx template with a made-up
 * patient, and ask SQLite whether the clinical database is damaged.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);
const { checkTemplate, resolveTemplatePath } = require('./doc-generators/shared.js');
const { generateNoteBuffer } = require('./doc-generators/note.js');
const { generateIndicacionesBuffer } = require('./doc-generators/indicaciones.js');
const { generateListadoBuffer } = require('./doc-generators/listado.js');

const patient = { nombre: 'PACIENTE DE PRUEBA', registro: '0000000-0', edad: '50', sexo: 'F' };

const DOCUMENTS = [
  ['nota', 'template.docx', (template) => generateNoteBuffer({ patient, note: {}, template })],
  ['indicaciones', 'template_indicaciones.docx', (template) => generateIndicacionesBuffer({ patient, indicaciones: {}, template })],
  ['listado', 'template_listado.docx', (template) => generateListadoBuffer({ patient, listado: {}, medicos: {}, template })],
];

const readShipped = (file) => fs.promises.readFile(resolveTemplatePath(file));

/** @returns {Promise<{ generator: string, problems: string[], error: string | null }[]>} */
export async function checkDocuments({ readTemplate = readShipped } = {}) {
  const out = [];
  for (const [generator, file, fill] of DOCUMENTS) {
    const result = { generator, problems: [], error: null };
    try {
      const template = await readTemplate(file);
      result.problems = (await checkTemplate(template, generator)).map((p) => p.message);
      await fill(template);
    } catch (err) {
      result.error = String(err?.message || err);
    }
    out.push(result);
  }
  return out;
}

/** `damaged` is null when the database is not open, so nothing was checked. */
export function checkDatabase(dbManager) {
  const state = dbManager?.getState?.() || null;
  if (state !== 'unlocked') return { state, damaged: null };
  try {
    const rows = dbManager.getDb().pragma('quick_check');
    return { state, damaged: !(rows.length === 1 && rows[0].quick_check === 'ok') };
  } catch {
    return { state, damaged: true };
  }
}

export async function runSelfCheck(dbManager) {
  return { documents: await checkDocuments(), db: checkDatabase(dbManager) };
}
