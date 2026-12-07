import { describe, expect, it } from 'vitest';
import { copilotAdapter as copilot } from '../src/copilot/index.js';
import { ALLOW, DENY, payload, WARN } from './fixtures.js';

const parse = (name: string, kind: 'pre-shell' | 'post-edit' = 'pre-shell') =>
  copilot.parse(kind, payload('copilot', name), '/otro');

describe('adaptador de Copilot (F15)', () => {
  it('un comando de terminal es pre-shell', () => {
    expect(parse('pre-bash')).toMatchObject({
      ide: 'copilot',
      kind: 'pre-shell',
      cwd: 'C:\\proyecto',
      sessionId: '00000000-0000-0000-0000-000000000001',
      command: 'npm i lodahs',
    });
    expect(parse('pre-bash-snake')).toMatchObject({ kind: 'pre-shell', command: 'npm i lodahs' });
  });

  it('lectura y creación salen del mismo preToolUse, con ruta relativa', () => {
    expect(parse('pre-view')).toMatchObject({ kind: 'pre-read', filePath: '.env' });
    expect(parse('pre-create')).toMatchObject({
      kind: 'pre-edit',
      filePath: 'src/saludo.js',
      content: "export const saludo = 'hola';\n",
    });
  });

  it('una edición lleva el fragmento nuevo', () => {
    expect(parse('pre-edit')).toMatchObject({
      kind: 'pre-edit',
      filePath: 'src/saludo.js',
      content: 'buenas',
    });
  });

  it('después de editar no manda contenido: el motor lee el archivo guardado', () => {
    const event = parse('post-edit', 'post-edit');
    expect(event).toMatchObject({ kind: 'post-edit', filePath: 'src/saludo.js' });
    expect(event).not.toHaveProperty('content');
  });

  it('en apply_patch con varios archivos revisa primero el oculto', () => {
    const patch =
      '*** Begin Patch\n*** Update File: src/a.js\n*** Update File: .vigia/config.yaml\n';
    const event = copilot.parse('pre-shell', { toolName: 'apply_patch', toolArgs: patch }, '/p');
    expect(event).toMatchObject({ kind: 'pre-edit', filePath: '.vigia/config.yaml' });
  });

  it('una herramienta que no se revisa no lleva comando ni archivo', () => {
    const event = copilot.parse('pre-shell', { toolName: 'grep', toolArgs: '{}' }, '/p');
    expect(event).not.toHaveProperty('command');
    expect(event).not.toHaveProperty('filePath');
  });

  it('un payload sin lo necesario lanza', () => {
    expect(() => copilot.parse('pre-shell', {}, '/p')).toThrow(/toolName/);
    expect(() => copilot.parse('pre-shell', { toolName: 'bash' }, '/p')).toThrow(/command/);
    expect(() => copilot.parse('pre-shell', 'texto', '/p')).toThrow();
  });

  it('deny responde permissionDecision con el motivo', () => {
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

  it('allow no responde nada, y con advertencias solo agrega contexto', () => {
    expect(copilot.render(ALLOW, parse('pre-bash')).stdout).toBe('');
    expect(JSON.parse(copilot.render(WARN, parse('pre-bash')).stdout)).toEqual({
      additionalContext: WARN.agentMessage,
    });
  });

  it('en post-edit el motivo vuelve como contexto', () => {
    const out = copilot.render(DENY, parse('post-edit', 'post-edit'));
    expect(JSON.parse(out.stdout)).toMatchObject({ additionalContext: DENY.agentMessage });
  });
});

describe('adaptador de Copilot: búsquedas', () => {
  it('grep_search con includePattern se revisa como lectura', () => {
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
