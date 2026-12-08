import { describe, expect, it } from 'vitest';
import { copilotAdapter as copilot } from '../src/copilot/index.js';
import { ALLOW, DENY, payload, WARN } from './fixtures.js';

const parse = (name: string, kind: 'pre-shell' | 'post-edit' = 'pre-shell') =>
  copilot.parse(kind, payload('copilot', name), '/otro');

describe('Copilot adapter (F15)', () => {
  it('a terminal command is pre-shell', () => {
    expect(parse('pre-bash')).toMatchObject({
      ide: 'copilot',
      kind: 'pre-shell',
      cwd: 'C:\\project',
      sessionId: '00000000-0000-0000-0000-000000000001',
      command: 'npm i lodahs',
    });
    expect(parse('pre-bash-snake')).toMatchObject({ kind: 'pre-shell', command: 'npm i lodahs' });
  });

  it('read and create come from the same preToolUse, with a relative path', () => {
    expect(parse('pre-view')).toMatchObject({ kind: 'pre-read', filePath: '.env' });
    expect(parse('pre-create')).toMatchObject({
      kind: 'pre-edit',
      filePath: 'src/greeting.js',
      content: "export const greeting = 'hello';\n",
    });
  });

  it('an edit carries the new fragment', () => {
    expect(parse('pre-edit')).toMatchObject({
      kind: 'pre-edit',
      filePath: 'src/greeting.js',
      content: 'hi',
    });
  });

  it('after an edit it sends no content: the engine reads the saved file', () => {
    const event = parse('post-edit', 'post-edit');
    expect(event).toMatchObject({ kind: 'post-edit', filePath: 'src/greeting.js' });
    expect(event).not.toHaveProperty('content');
  });

  it('in an apply_patch with several files it checks the hidden one first', () => {
    const patch =
      '*** Begin Patch\n*** Update File: src/a.js\n*** Update File: .vigia/config.yaml\n';
    const event = copilot.parse('pre-shell', { toolName: 'apply_patch', toolArgs: patch }, '/p');
    expect(event).toMatchObject({ kind: 'pre-edit', filePath: '.vigia/config.yaml' });
  });

  it("a tool that isn't checked carries no command or file", () => {
    const event = copilot.parse('pre-shell', { toolName: 'grep', toolArgs: '{}' }, '/p');
    expect(event).not.toHaveProperty('command');
    expect(event).not.toHaveProperty('filePath');
  });

  it("a payload missing what's needed throws", () => {
    expect(() => copilot.parse('pre-shell', {}, '/p')).toThrow(/toolName/);
    expect(() => copilot.parse('pre-shell', { toolName: 'bash' }, '/p')).toThrow(/command/);
    expect(() => copilot.parse('pre-shell', 'text', '/p')).toThrow();
  });

  it('deny answers permissionDecision with the reason', () => {
    const out = copilot.render(DENY, parse('pre-bash'));
    expect(out.exitCode).toBe(0);
    expect(JSON.parse(out.stdout)).toEqual({
      permissionDecision: 'deny',
      permissionDecisionReason: DENY.agentMessage,
    });
    expect(JSON.parse(copilot.render(DENY, parse('pre-bash-snake')).stdout)).toHaveProperty(
      'hookSpecificOutput.permissionDecision',
      'deny',
    );
  });

  it('allow answers nothing, and with warnings it only adds context', () => {
    expect(copilot.render(ALLOW, parse('pre-bash')).stdout).toBe('');
    expect(JSON.parse(copilot.render(WARN, parse('pre-bash')).stdout)).toEqual({
      additionalContext: WARN.agentMessage,
    });
  });

  it('on post-edit the reason comes back as context', () => {
    const out = copilot.render(DENY, parse('post-edit', 'post-edit'));
    expect(JSON.parse(out.stdout)).toMatchObject({ additionalContext: DENY.agentMessage });
  });
});

describe('Copilot adapter: searches', () => {
  it('grep_search with includePattern is checked as a read', () => {
    const e = copilot.parse(
      'pre-shell',
      {
        toolName: 'grep_search',
        toolArgs: { query: 'TOKEN', includePattern: '.env' },
        cwd: '/repo',
      },
      '/repo',
    );
    expect(e).toMatchObject({ kind: 'pre-read', filePath: '.env' });
  });
});
