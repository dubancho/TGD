import { describe, expect, it } from 'vitest';
import { cursorAdapter as cursor } from '../src/cursor/index.js';
import { ALLOW, DENY, payload, WARN } from './fixtures.js';

const parse = (name: string) => cursor.parse('pre-shell', payload('cursor', name), '/otro');

describe('Cursor adapter (F16)', () => {
  it('a command is pre-shell, with the workspace root', () => {
    expect(parse('before-shell')).toMatchObject({
      ide: 'cursor',
      kind: 'pre-shell',
      cwd: 'C:/project',
      sessionId: '00000000-0000-0000-0000-000000000001',
      command: 'npm i lodahs',
    });
  });

  it('read, before edit and after edit', () => {
    expect(parse('before-read')).toMatchObject({ kind: 'pre-read', filePath: '.env' });
    expect(parse('pre-write')).toMatchObject({
      kind: 'pre-edit',
      filePath: 'src/greeting.js',
      content: "export const greeting = 'hello';\n",
    });
    for (const name of ['after-edit', 'post-write']) {
      const event = parse(name);
      expect(event).toMatchObject({ kind: 'post-edit', filePath: 'src/greeting.js' });
      expect(event).not.toHaveProperty('content');
    }
  });

  it("understands Windows paths and picks the file's workspace", () => {
    const event = cursor.parse(
      'pre-read',
      {
        hook_event_name: 'beforeReadFile',
        workspace_roots: ['/c:/uno', '/c:/Dos'],
        file_path: 'C:\\dos\\.env',
      },
      '/otro',
    );
    expect(event).toMatchObject({ cwd: 'c:/Dos', filePath: '.env' });
  });

  it("a payload missing what's needed throws", () => {
    expect(() => cursor.parse('pre-shell', {}, '/p')).toThrow(/command/);
    expect(() => cursor.parse('pre-read', {}, '/p')).toThrow(/file_path/);
  });

  it('before acting it answers permission, also when allowing', () => {
    expect(JSON.parse(cursor.render(DENY, parse('before-shell')).stdout)).toEqual({
      permission: 'deny',
      user_message: DENY.agentMessage,
      agent_message: DENY.agentMessage,
    });
    expect(JSON.parse(cursor.render(ALLOW, parse('before-shell')).stdout)).toEqual({
      permission: 'allow',
    });
  });

  it('beforeReadFile carries no agent_message', () => {
    expect(JSON.parse(cursor.render(DENY, parse('before-read')).stdout)).toEqual({
      permission: 'deny',
      user_message: DENY.agentMessage,
    });
  });

  it('after an edit, the reason comes back as context', () => {
    expect(JSON.parse(cursor.render(DENY, parse('post-write')).stdout)).toEqual({
      additional_context: DENY.agentMessage,
    });
    const after = cursor.render(WARN, parse('after-edit'));
    expect(after).toMatchObject({ stdout: '{}', exitCode: 0 });
    expect(after.stderr).toContain(WARN.agentMessage);
  });
});
