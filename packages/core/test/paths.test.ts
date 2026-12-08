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

describe('pathsCheck: edit', () => {
  it('editing .vigia/config.yaml is blocked (CA6)', async () => {
    const d = await engine.evaluate(event('pre-edit', '.vigia/config.yaml'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({ ruleId: 'path/protected-edit', severity: 'high' });
    expect(d.agentMessage).toContain('ask the user');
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
  ])('editing %s → deny', async (path) => {
    expect(await action('pre-edit', path)).toBe('deny');
  });

  it.each([
    'src/app.ts',
    'README.md',
    '.github/ISSUE_TEMPLATE/bug.md',
    '.claude/commands/review.md',
    'docs/.vigia.md',
    '.env',
  ])('editing %s → allow', async (path) => {
    expect(await action('pre-edit', path)).toBe('allow');
  });

  it.each([
    ['path with ..', 'src/../.vigia/config.yaml'],
    ['path with ./', './.npmrc'],
    ['absolute path inside the project', '/repo/.github/workflows/ci.yml'],
    ['uppercase', '.VIGIA/config.yaml'],
    ['Windows separator', '.github\\workflows\\ci.yml'],
  ])("can't be bypassed with %s", async (_, path) => {
    expect(await action('pre-edit', path)).toBe('deny');
  });
});

describe('pathsCheck: read', () => {
  it.each([
    '.env',
    '.env.local',
    'apps/web/.env.production',
    'certs/server.pem',
    '/home/u/.ssh/id_rsa',
    '/home/u/.ssh/id_ed25519',
    '.vigia/config.yaml',
  ])('reading %s → deny', async (path) => {
    expect(await action('pre-read', path)).toBe('deny');
  });

  it.each(['.env.example', 'apps/web/.env.sample', 'src/env.ts', 'package.json', '.npmrc'])(
    'reading %s → allow',
    async (path) => {
      expect(await action('pre-read', path)).toBe('allow');
    },
  );

  it('respects the extra paths from the configuration', async () => {
    const config = { ...DEFAULT_CONFIG, protectedPaths: ['secrets/**'] };
    const d = await engine.evaluate(event('pre-read', 'secrets/db.json'), {
      config,
      cache: new MemoryCache(),
    });
    expect(d.findings.map((f) => f.ruleId)).toEqual(['path/protected-read']);
  });

  it('without a path there are no findings', async () => {
    expect(
      await pathsCheck.run({ ...event('pre-edit', ''), filePath: undefined } as never, ctx()),
    ).toEqual([]);
  });
});

describe('helpers', () => {
  it.each([
    ['.env', '.env', true],
    ['.env', 'apps/web/.env', true],
    ['.env.*', '.env.local', true],
    ['.env.*', '.envrc', false],
    ['.vigia/**', '.vigia/log/2026.jsonl', true],
    ['.vigia/**', 'apps/.vigia/config.yaml', false],
    ['**/*.pem', 'a/b/c.pem', true],
    ['.cursor/hooks.json', '.cursor/hooks-json', false],
  ])('globToRegExp(%s) on %s = %s', (glob, path, expected) => {
    expect(globToRegExp(glob).test(path)).toBe(expected);
  });

  it('normalizePath', () => {
    expect(normalizePath('/repo/src/../.npmrc', '/repo')).toBe('.npmrc');
    expect(normalizePath('./a\\b.ts', '/repo')).toBe('a/b.ts');
  });
});
