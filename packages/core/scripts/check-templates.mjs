#!/usr/bin/env node
/**
 * Check the Word templates before a document is made from them.
 *
 *   npm run check:templates                          shipped templates
 *   npm run check:templates -- mi-nota.docx nota     one template: nota | indicaciones | listado
 *
 * Prints each problem in plain Spanish. Exit code 1 when a template has a problem.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkTemplate, resolveTemplatePath } = require('../lib/doc-generators/shared.js');

const SHIPPED = [
  ['template.docx', 'nota'],
  ['template_indicaciones.docx', 'indicaciones'],
  ['template_listado.docx', 'listado'],
];

const args = process.argv.slice(2);
if (args.length === 1 || args.length > 2) {
  console.error('Uso: npm run check:templates -- <archivo.docx> <nota|indicaciones|listado>');
  process.exit(2);
}
const jobs = args.length ? [[args[0], args[1], args[0]]] : SHIPPED.map(([f, g]) => [f, g, resolveTemplatePath(f)]);

let bad = 0;
for (const [label, generator, file] of jobs) {
  let problems;
  try {
    problems = await checkTemplate(fs.readFileSync(file), generator);
  } catch (err) {
    problems = [{ message: err.code === 'ENOENT' ? `No se encontró el archivo ${file}.` : err.message }];
  }
  if (!problems.length) {
    console.log(`OK  ${label} (${generator})`);
    continue;
  }
  bad += 1;
  console.log(`MAL ${label} (${generator}): ${problems.length} problema(s)`);
  for (const p of problems) console.log(`  - ${p.message}`);
}
process.exit(bad ? 1 : 0);
