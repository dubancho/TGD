import { describe, expect, it } from 'vitest';
import { cursorAdapter as cursor } from '../src/cursor/index.js';
import { ALLOW, DENY, payload, WARN } from './fixtures.js';

const parse = (name: string) => cursor.parse('pre-shell', payload('cursor', name), '/otro');

describe('adaptador de Cursor (F16)', () => {
  it('un comando es pre-shell, con la raíz del workspace', () => {
    expect(parse('before-shell')).toMatchObject({
      ide: 'cursor',
      kind: 'pre-shell',
      cwd: 'C:/proyecto',
      sessionId: '00000000-0000-0000-0000-000000000001',
      command: 'npm i lodahs',
    });
  });

  it('lectura, edición previa y edición hecha', () => {
    expect(parse('before-read')).toMatchObject({ kind: 'pre-read', filePath: '.env' });
    expect(parse('pre-write')).toMatchObject({
      kind: 'pre-edit',
      filePath: 'src/saludo.js',
      content: "export const saludo = 'hola';\n",
    });
    for (const name of ['after-edit', 'post-write']) {
      const event = parse(name);
      expect(event).toMatchObject({ kind: 'post-edit', filePath: 'src/saludo.js' });
      expect(event).not.toHaveProperty('content');
    }
  });

  it('entiende las rutas de Windows y elige el workspace del archivo', () => {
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

  it('un payload sin lo necesario lanza', () => {
    expect(() => cursor.parse('pre-shell', {}, '/p')).toThrow(/command/);
    expect(() => cursor.parse('pre-read', {}, '/p')).toThrow(/file_path/);
  });

  it('antes de actuar responde permission, también al permitir', () => {
    expect(JSON.parse(cursor.render(DENY, parse('before-shell')).stdout)).toEqual({
      permission: 'deny',
      user_message: DENY.agentMessage,
      agent_message: DENY.agentMessage,
    });
    expect(JSON.parse(cursor.render(ALLOW, parse('before-shell')).stdout)).toEqual({
      permission: 'allow',
    });
  });

  it('beforeReadFile no lleva agent_message', () => {
    expect(JSON.parse(cursor.render(DENY, parse('before-read')).stdout)).toEqual({
      permission: 'deny',
      user_message: DENY.agentMessage,
    });
  });

  it('después de editar, el motivo vuelve como contexto', () => {
    expect(JSON.parse(cursor.render(DENY, parse('post-write')).stdout)).toEqual({
      additional_context: DENY.agentMessage,
    });
    const after = cursor.render(WARN, parse('after-edit'));
    expect(after).toMatchObject({ stdout: '{}', exitCode: 0 });
    expect(after.stderr).toContain(WARN.agentMessage);
  });
});
