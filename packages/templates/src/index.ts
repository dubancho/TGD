import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Carpeta con las plantillas de TGD que copia `vigia init`. */
export const TGD_TEMPLATES_DIR = fileURLToPath(new URL('../tgd/', import.meta.url));

/** Carpeta con lo que `vigia init` copia para cada IDE. */
export const IDE_TEMPLATES_DIR = fileURLToPath(new URL('../ide/', import.meta.url));

export interface TemplateFile {
  /** Ruta dentro del proyecto de destino. */
  path: string;
  content: string;
}

/** Sin `alwaysApply`, Cursor solo carga la regla cuando la considera relevante. */
const CURSOR_FRONTMATTER = `---
description: Reglas de Vigía (TGD)
alwaysApply: true
---

`;

/**
 * Instrucciones de cada IDE (F20), generadas desde una sola fuente (`ide/instrucciones.md`)
 * para que no se desalineen.
 */
export function ideInstructions(): TemplateFile[] {
  const common = readFileSync(`${IDE_TEMPLATES_DIR}instrucciones.md`, 'utf8');
  return [
    { path: '.github/copilot-instructions.md', content: common },
    { path: '.cursor/rules/vigia.mdc', content: `${CURSOR_FRONTMATTER}${common}` },
    { path: 'CLAUDE.md', content: common },
  ];
}
