import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Folder with the TGD templates `vigia init` copies. */
export const TGD_TEMPLATES_DIR = fileURLToPath(new URL('../tgd/', import.meta.url));

/** Folder with what `vigia init` copies for each IDE. */
export const IDE_TEMPLATES_DIR = fileURLToPath(new URL('../ide/', import.meta.url));

export interface TemplateFile {
  /** Path inside the target project. */
  path: string;
  content: string;
}

/** Without `alwaysApply`, Cursor only loads the rule when it considers it relevant. */
const CURSOR_FRONTMATTER = `---
description: Vigía (TGD) rules
alwaysApply: true
---

`;

/**
 * Instructions for each IDE (F20), generated from a single source (`ide/instructions.md`)
 * so they don't drift apart.
 */
export function ideInstructions(): TemplateFile[] {
  const common = readFileSync(`${IDE_TEMPLATES_DIR}instructions.md`, 'utf8');
  return [
    { path: '.github/copilot-instructions.md', content: common },
    { path: '.cursor/rules/vigia.mdc', content: `${CURSOR_FRONTMATTER}${common}` },
    { path: 'CLAUDE.md', content: common },
  ];
}
