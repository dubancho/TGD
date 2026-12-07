import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ideInstructions, TGD_TEMPLATES_DIR } from '../src/index.js';

describe('instrucciones por IDE (F20)', () => {
  const files = ideInstructions();

  it('genera el archivo que carga cada IDE', () => {
    expect(files.map((f) => f.path)).toEqual([
      '.github/copilot-instructions.md',
      '.cursor/rules/vigia.mdc',
      'CLAUDE.md',
    ]);
  });

  it('todos comparten el contenido; Cursor además lo aplica siempre', () => {
    const [copilot, cursor, claude] = files.map((f) => f.content);
    expect(claude).toBe(copilot);
    expect(cursor).toMatch(/^---\n[\s\S]*alwaysApply: true\n---/);
    expect(cursor?.endsWith(copilot ?? '-')).toBe(true);
  });

  it('dice lo esencial', () => {
    const text = files[0]?.content.replace(/\s+/g, ' ');
    for (const phrase of ['plan.md', 'aplica la alternativa que propone', 'specs/_templates/'])
      expect(text).toContain(phrase);
  });

  it('las plantillas que menciona existen', () => {
    for (const name of ['spec.md', 'plan.md', 'constitution.md'])
      expect(existsSync(`${TGD_TEMPLATES_DIR}${name}`)).toBe(true);
  });
});
