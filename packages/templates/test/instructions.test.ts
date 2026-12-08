import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ideInstructions, TGD_TEMPLATES_DIR } from '../src/index.js';

describe('instructions per IDE (F20)', () => {
  const files = ideInstructions();

  it('generates the file each IDE loads', () => {
    expect(files.map((f) => f.path)).toEqual([
      '.github/copilot-instructions.md',
      '.cursor/rules/vigia.mdc',
      'CLAUDE.md',
    ]);
  });

  it('all share the content; Cursor also always applies it', () => {
    const [copilot, cursor, claude] = files.map((f) => f.content);
    expect(claude).toBe(copilot);
    expect(cursor).toMatch(/^---\n[\s\S]*alwaysApply: true\n---/);
    expect(cursor?.endsWith(copilot ?? '-')).toBe(true);
  });

  it('says what matters', () => {
    const text = files[0]?.content.replace(/\s+/g, ' ');
    for (const phrase of ['plan.md', 'apply the alternative it suggests', 'specs/_templates/'])
      expect(text).toContain(phrase);
  });

  it('the templates it mentions exist', () => {
    for (const name of ['spec.md', 'plan.md', 'constitution.md'])
      expect(existsSync(`${TGD_TEMPLATES_DIR}${name}`)).toBe(true);
  });
});
