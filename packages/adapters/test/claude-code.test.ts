import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeCodeAdapter as claude } from '../src/claude-code/index.js';
import { ALLOW, DENY, payload, WARN } from './fixtures.js';

// Real Claude Code 2.1.337 fixtures (see docs/payloads.md).
const parse = (name: string, kind: 'pre-shell' | 'post-edit' = 'pre-shell') =>
  claude.parse(kind, payload('claude-code', name), '/otro');

beforeEach(() => {
  vi.stubEnv('CLAUDE_PROJECT_DIR', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Claude Code adapter (F17)', () => {
  it('turns each tool into its event', () => {
    expect(parse('pre-bash')).toMatchObject({
      ide: 'claude-code',
      kind: 'pre-shell',
      cwd: 'C:\\project',
      command: 'npm i lodahs',
    });
    expect(parse('pre-read')).toMatchObject({ kind: 'pre-read', filePath: 'notes.txt' });
    expect(parse('pre-write')).toMatchObject({ kind: 'pre-edit', filePath: 'src/greeting.js' });
    expect(parse('pre-edit')).toMatchObject({ kind: 'pre-edit', content: "'hi'" });
    const post = parse('post-write', 'post-edit');
    expect(post).toMatchObject({ kind: 'post-edit', filePath: 'src/greeting.js' });
    expect(post).not.toHaveProperty('content');
  });

  it('the root is CLAUDE_PROJECT_DIR even if the agent changed folders', () => {
    vi.stubEnv('CLAUDE_PROJECT_DIR', 'C:\\project');
    const raw = { ...payload('claude-code', 'pre-write'), cwd: 'C:\\project\\src' };
    expect(claude.parse('pre-edit', raw, '/otro')).toMatchObject({
      cwd: 'C:\\project',
      filePath: 'src/greeting.js',
    });
  });

  it('deny, allow and warnings', () => {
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

  it("doesn't repeat the check if another IDE already has its Vigía hook", async () => {
    const root = await mkdtemp(join(tmpdir(), 'vigia-claude-'));
    const fromCopilot = { ...payload('claude-code', 'pre-bash'), cwd: root, timestamp: 'x' };
    // Without Copilot's own hooks, it does check.
    expect(claude.parse('pre-shell', fromCopilot, root)).toMatchObject({ kind: 'pre-shell' });

    await mkdir(join(root, '.github/hooks'), { recursive: true });
    await writeFile(join(root, '.github/hooks/vigia.json'), '"vigia hook copilot pre-shell"');
    expect(() => claude.parse('pre-shell', fromCopilot, root)).toThrow(/copilot/);
    await rm(root, { recursive: true, force: true });
  });
});

describe('Claude Code adapter: searches and MCP', () => {
  const evt = (tool_name: string, tool_input: Record<string, unknown>) =>
    claude.parse('pre-read', { tool_name, tool_input, cwd: '/repo' }, '/repo');

  it('Grep with a path or glob is checked as a read', () => {
    expect(evt('Grep', { pattern: 'TOKEN', path: '/repo/.env' })).toMatchObject({
      kind: 'pre-read',
      filePath: '.env',
    });
    expect(evt('Grep', { pattern: 'x', glob: '.env*' })).toMatchObject({ filePath: '.env*' });
    expect(evt('Grep', { pattern: '\\.env', path: '/repo/src' })).toMatchObject({
      filePath: 'src',
    });
  });

  it('Glob uses the pattern as the path', () => {
    expect(evt('Glob', { pattern: '.env*' })).toMatchObject({
      kind: 'pre-read',
      filePath: '.env*',
    });
  });

  it('an MCP tool that writes is checked as an edit', () => {
    expect(
      evt('mcp__filesystem__write_file', { path: '/repo/.claude/settings.json', content: '{}' }),
    ).toMatchObject({ kind: 'pre-edit', filePath: '.claude/settings.json' });
    expect(evt('mcp__filesystem__read_file', { path: '/repo/.env' })).toMatchObject({
      kind: 'pre-read',
      filePath: '.env',
    });
  });
});
