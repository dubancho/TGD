import type { Context, EventKind, HookEvent } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  Engine,
  globToRegExp,
  MemoryCache,
  normalizePath,
  pathsCheck,
} from '../src/index.js';

const ctx = (): Context => ({ config: DEFAULT_CONFIG, cache: new MemoryCache() });
const event = (kind: EventKind, filePath: string): HookEvent => ({
  ide: 'claude-code',
  kind,
  cwd: '/repo',
  filePath,
  raw: {},
});
const engine = new Engine([pathsCheck]);
const action = async (kind: EventKind, filePath: string) =>
  (await engine.evaluate(event(kind, filePath), ctx())).action;

describe('pathsCheck: edición', () => {
  it('editar .vigia/config.yaml se bloquea (CA6)', async () => {
    const d = await engine.evaluate(event('pre-edit', '.vigia/config.yaml'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({ ruleId: 'path/protected-edit', severity: 'high' });
    expect(d.agentMessage).toContain('pide al usuario');
  });

  it.each([
    '.vigia/config.yaml',
    '.github/hooks/pre-tool-use.json',
    '.cursor/hooks.json',
    '.claude/settings.json',
    '.git/hooks/pre-commit',
    '.npmrc',
    'packages/api/.npmrc',
    '.github/workflows/ci.yml',
  ])('editar %s → deny', async (path) => {
    expect(await action('pre-edit', path)).toBe('deny');
  });

  it.each([
    'src/app.ts',
    'README.md',
    '.github/ISSUE_TEMPLATE/bug.md',
    '.claude/commands/review.md',
    'docs/.vigia.md',
    '.env',
  ])('editar %s → allow', async (path) => {
    expect(await action('pre-edit', path)).toBe('allow');
  });

  it.each([
    ['ruta con ..', 'src/../.vigia/config.yaml'],
    ['ruta con ./', './.npmrc'],
    ['ruta absoluta dentro del proyecto', '/repo/.github/workflows/ci.yml'],
    ['mayúsculas', '.VIGIA/config.yaml'],
    ['separador de Windows', '.github\\workflows\\ci.yml'],
  ])('no se esquiva con %s', async (_, path) => {
    expect(await action('pre-edit', path)).toBe('deny');
  });
});

describe('pathsCheck: lectura', () => {
  it.each([
    '.env',
    '.env.local',
    'apps/web/.env.production',
    'certs/server.pem',
    '/home/u/.ssh/id_rsa',
    '/home/u/.ssh/id_ed25519',
    '.vigia/config.yaml',
  ])('leer %s → deny', async (path) => {
    expect(await action('pre-read', path)).toBe('deny');
  });

  it.each(['.env.example', 'apps/web/.env.sample', 'src/env.ts', 'package.json', '.npmrc'])(
    'leer %s → allow',
    async (path) => {
      expect(await action('pre-read', path)).toBe('allow');
    },
  );

  it('respeta las rutas extra de la configuración', async () => {
    const config = { ...DEFAULT_CONFIG, protectedPaths: ['secrets/**'] };
    const d = await engine.evaluate(event('pre-read', 'secrets/db.json'), {
      config,
      cache: new MemoryCache(),
    });
    expect(d.findings.map((f) => f.ruleId)).toEqual(['path/protected-read']);
  });

  it('sin ruta no hay hallazgos', async () => {
    expect(
      await pathsCheck.run({ ...event('pre-edit', ''), filePath: undefined } as never, ctx()),
    ).toEqual([]);
  });
});

describe('utilidades', () => {
  it.each([
    ['.env', '.env', true],
    ['.env', 'apps/web/.env', true],
    ['.env.*', '.env.local', true],
    ['.env.*', '.envrc', false],
    ['.vigia/**', '.vigia/log/2026.jsonl', true],
    ['.vigia/**', 'apps/.vigia/config.yaml', false],
    ['**/*.pem', 'a/b/c.pem', true],
    ['.cursor/hooks.json', '.cursor/hooks-json', false],
  ])('globToRegExp(%s) sobre %s = %s', (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });

  it('normalizePath', () => {
    expect(normalizePath('/repo/src/../.npmrc', '/repo')).toBe('.npmrc');
    expect(normalizePath('./a\\b.ts', '/repo')).toBe('a/b.ts');
  });
});
