import type { HookEvent, InstallParser } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  Engine,
  MemoryCache,
  osaDistance,
  POPULAR_NPM,
  TyposquatIndex,
  typosquatCheck,
} from '../src/index.js';

const parser: InstallParser = {
  parse: (cmd) =>
    cmd.startsWith('inst ')
      ? cmd
          .slice(5)
          .split(' ')
          .map((name) => ({ ecosystem: 'npm' as const, name }))
      : null,
};
const index = new TyposquatIndex(POPULAR_NPM);

describe('TyposquatIndex', () => {
  it.each([
    ['lodahs', 'lodash'],
    ['loadsh', 'lodash'],
    ['expresss', 'express'],
    ['axois', 'axios'],
    ['dotnev', 'dotenv'],
    ['crossenv', 'cross-env'],
    ['cross_env', 'cross-env'],
    ['electorn', 'electron'],
    ['typescirpt', 'typescript'],
    ['chalkk', 'chalk'],
    ['types-node', '@types/node'],
    ['webpack-dev-servr', 'webpack-dev-server'],
  ])('%s → sugiere %s', (typo, expected) => {
    const popular = POPULAR_NPM.includes(expected);
    expect(popular, `${expected} debe estar en la lista`).toBe(true);
    expect(index.match(typo)?.target).toBe(expected);
  });

  it('0 falsos positivos en los 1.000 paquetes más populares', () => {
    const flagged = POPULAR_NPM.slice(0, 1000).filter((name) => index.match(name));
    expect(flagged).toEqual([]);
  });

  it('no compara nombres cortos (≤4), donde casi todo está a 1 letra de algo', () => {
    expect(index.match('mss')).toBeUndefined();
    expect(index.match('rect')).toBeUndefined();
  });

  it('nombres lejanos no coinciden', () => {
    expect(index.match('vigia-demo-paquete-interno')).toBeUndefined();
  });
});

describe('typosquatCheck', () => {
  const engine = new Engine([typosquatCheck({ parsers: [parser] })]);
  const ctx = { config: DEFAULT_CONFIG, cache: new MemoryCache() };
  const shell = (command: string): HookEvent => ({
    ide: 'cursor',
    kind: 'pre-shell',
    cwd: '/p',
    command,
    raw: {},
  });

  it('bloquea y sugiere el paquete correcto', async () => {
    const d = await engine.evaluate(shell('inst lodahs'), ctx);
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({
      ruleId: 'typosquat/near-popular',
      severity: 'high',
      subject: 'lodahs',
    });
    expect(d.agentMessage).toContain('instala lodash');
  });

  it('el paquete correcto pasa', async () => {
    expect((await engine.evaluate(shell('inst lodash react express'), ctx)).action).toBe('allow');
  });
});

describe('osaDistance', () => {
  it('cuenta una transposición como 1', () => {
    expect(osaDistance('lodahs', 'lodash')).toBe(1);
    expect(osaDistance('abc', 'abc')).toBe(0);
    expect(osaDistance('kitten', 'sitting')).toBe(3);
  });
});
