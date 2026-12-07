import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeCodeAdapter as claude } from '../src/claude-code/index.js';
import { ALLOW, DENY, payload, WARN } from './fixtures.js';

// Fixtures reales de Claude Code 2.1.337 (ver docs/payloads.md).
const parse = (name: string, kind: 'pre-shell' | 'post-edit' = 'pre-shell') =>
  claude.parse(kind, payload('claude-code', name), '/otro');

beforeEach(() => {
  vi.stubEnv('CLAUDE_PROJECT_DIR', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('adaptador de Claude Code (F17)', () => {
  it('convierte cada herramienta en su evento', () => {
    expect(parse('pre-bash')).toMatchObject({
      ide: 'claude-code',
      kind: 'pre-shell',
      cwd: 'C:\\proyecto',
      command: 'npm i lodahs',
    });
    expect(parse('pre-read')).toMatchObject({ kind: 'pre-read', filePath: 'nota.txt' });
    expect(parse('pre-write')).toMatchObject({ kind: 'pre-edit', filePath: 'src/saludo.js' });
    expect(parse('pre-edit')).toMatchObject({ kind: 'pre-edit', content: "'buenas'" });
    const post = parse('post-write', 'post-edit');
    expect(post).toMatchObject({ kind: 'post-edit', filePath: 'src/saludo.js' });
    expect(post).not.toHaveProperty('content');
  });

  it('la raíz es CLAUDE_PROJECT_DIR aunque el agente haya cambiado de carpeta', () => {
    vi.stubEnv('CLAUDE_PROJECT_DIR', 'C:\\proyecto');
    const raw = { ...payload('claude-code', 'pre-write'), cwd: 'C:\\proyecto\\src' };
    expect(claude.parse('pre-edit', raw, '/otro')).toMatchObject({
      cwd: 'C:\\proyecto',
      filePath: 'src/saludo.js',
    });
  });

  it('deny, allow y advertencias', () => {
    expect(JSON.parse(claude.render(DENY, parse('pre-bash')).stdout)).toEqual({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: DENY.agentMessage,
      },
    });
    expect(claude.render(ALLOW, parse('pre-bash')).stdout).toBe('');
    expect(claude.render(WARN, parse('pre-bash')).stdout).not.toContain('permissionDecision');
    expect(JSON.parse(claude.render(DENY, parse('post-write', 'post-edit')).stdout)).toEqual({
      decision: 'block',
      reason: DENY.agentMessage,
    });
  });

  it('no repite la revisión si otro IDE ya tiene su hook de Vigía', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vigia-claude-'));
    const fromCopilot = { ...payload('claude-code', 'pre-bash'), cwd: root, timestamp: 'x' };
    // Sin hooks propios de Copilot, sí revisa.
    expect(claude.parse('pre-shell', fromCopilot, root)).toMatchObject({ kind: 'pre-shell' });

    await mkdir(join(root, '.github/hooks'), { recursive: true });
    await writeFile(join(root, '.github/hooks/vigia.json'), '"vigia hook copilot pre-shell"');
    expect(() => claude.parse('pre-shell', fromCopilot, root)).toThrow(/copilot/);
    await rm(root, { recursive: true, force: true });
  });
});

describe('adaptador de Claude Code: búsquedas y MCP', () => {
  const evt = (tool_name: string, tool_input: Record<string, unknown>) =>
    claude.parse('pre-read', { tool_name, tool_input, cwd: '/repo' }, '/repo');

  it('Grep con ruta o glob se revisa como lectura', () => {
    expect(evt('Grep', { pattern: 'TOKEN', path: '/repo/.env' })).toMatchObject({
      kind: 'pre-read',
      filePath: '.env',
    });
    expect(evt('Grep', { pattern: 'x', glob: '.env*' })).toMatchObject({ filePath: '.env*' });
    expect(evt('Grep', { pattern: '\\.env', path: '/repo/src' })).toMatchObject({
      filePath: 'src',
    });
  });

  it('Glob usa el patrón como ruta', () => {
    expect(evt('Glob', { pattern: '.env*' })).toMatchObject({
      kind: 'pre-read',
      filePath: '.env*',
    });
  });

  it('una herramienta MCP que escribe se revisa como edición', () => {
    expect(
      evt('mcp__filesystem__write_file', { path: '/repo/.claude/settings.json', content: '{}' }),
    ).toMatchObject({ kind: 'pre-edit', filePath: '.claude/settings.json' });
    expect(evt('mcp__filesystem__read_file', { path: '/repo/.env' })).toMatchObject({
      kind: 'pre-read',
      filePath: '.env',
    });
  });
});
