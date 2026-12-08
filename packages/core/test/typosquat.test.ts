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
  ])('%s → suggests %s', (typo, expected) => {
    const popular = POPULAR_NPM.includes(expected);
    expect(popular, `${expected} must be in the list`).toBe(true);
    expect(index.match(typo)?.target).toBe(expected);
  });

  it('0 false positives in the 1,000 most popular packages', () => {
    const flagged = POPULAR_NPM.slice(0, 1000).filter((name) => index.match(name));
    expect(flagged).toEqual([]);
  });

  it("doesn't compare short names (≤4), where almost everything is 1 letter away from something", () => {
    expect(index.match('mss')).toBeUndefined();
    expect(index.match('rect')).toBeUndefined();
  });

  it("distant names don't match", () => {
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

  it('blocks and suggests the right package', async () => {
    const d = await engine.evaluate(shell('inst lodahs'), ctx);
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({
      ruleId: 'typosquat/near-popular',
      severity: 'high',
      subject: 'lodahs',
    });
    expect(d.agentMessage).toContain('install lodash');
  });

  it('the right package passes', async () => {
    expect((await engine.evaluate(shell('inst lodash react express'), ctx)).action).toBe('allow');
  });
});

describe('osaDistance', () => {
  it('counts a transposition as 1', () => {
    expect(osaDistance('lodahs', 'lodash')).toBe(1);
    expect(osaDistance('abc', 'abc')).toBe(0);
    expect(osaDistance('kitten', 'sitting')).toBe(3);
  });
});
