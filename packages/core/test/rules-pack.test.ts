import type { HookEvent, InstallParser, RulesPack } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  MemoryCache,
  newerPack,
  parseRulesPack,
  rulesPackCheck,
} from '../src/index.js';

const base = {
  schema: 1,
  version: '1.0.0',
  cutDate: '2026-12-10',
  commands: [],
  code: [],
  packages: [],
};
const rule = { id: 'intel/x', pattern: 'evil', severity: 'high', message: 'Evil.' };

const npmParser: InstallParser = {
  parse: (command) => {
    const m = /^npm i(?:nstall)? (\S+?)(?:@(\S+))?$/.exec(command);
    return m ? [{ ecosystem: 'npm', name: m[1] ?? '', ...(m[2] ? { version: m[2] } : {}) }] : null;
  },
};

const ctx = { config: DEFAULT_CONFIG, cache: new MemoryCache() };
const shell = (command: string): HookEvent => ({
  ide: 'claude-code',
  kind: 'pre-shell',
  cwd: '/r',
  command,
  raw: {},
});
const edit = (filePath: string, content: string): HookEvent => ({
  ide: 'claude-code',
  kind: 'pre-edit',
  cwd: '/r',
  filePath,
  content,
  raw: {},
});

describe('parseRulesPack', () => {
  it('accepts a valid pack', () => {
    const { pack, errors } = parseRulesPack({ ...base, commands: [rule] });
    expect(errors).toEqual([]);
    expect(pack?.commands[0]?.id).toBe('intel/x');
  });

  it.each([
    ['not an object', 'x'],
    ['newer schema', { ...base, schema: 2 }],
    ['bad version', { ...base, version: 'latest' }],
    ['bad date', { ...base, cutDate: 'yesterday' }],
    ['id outside intel/', { ...base, commands: [{ ...rule, id: 'path/protected-read' }] }],
    ['repeated id', { ...base, commands: [rule], code: [rule] }],
    ['invalid regex', { ...base, commands: [{ ...rule, pattern: '(' }] }],
    ['nested quantifier', { ...base, commands: [{ ...rule, pattern: '(a+)+$' }] }],
    ['backreference', { ...base, commands: [{ ...rule, pattern: '(a)\\1' }] }],
    ['global flag', { ...base, commands: [{ ...rule, flags: 'g' }] }],
    ['unknown severity', { ...base, commands: [{ ...rule, severity: 'allow' }] }],
    [
      'control characters in the message',
      { ...base, commands: [{ ...rule, message: 'a\u0007b' }] },
    ],
    ['huge message', { ...base, commands: [{ ...rule, message: 'x'.repeat(501) }] }],
    ['bad extension', { ...base, code: [{ ...rule, fileExtensions: ['ts'] }] }],
    [
      'bad package name',
      { ...base, packages: [{ ecosystem: 'npm', name: 'a b', severity: 'high', reason: 'r' }] },
    ],
    [
      'unknown ecosystem',
      { ...base, packages: [{ ecosystem: 'cargo', name: 'a', severity: 'high', reason: 'r' }] },
    ],
  ])('rejects the whole pack: %s', (_why, value) => {
    const { pack, errors } = parseRulesPack(value);
    expect(pack).toBeUndefined();
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('newerPack', () => {
  const a = { ...base, cutDate: '2026-12-01' } as RulesPack;
  const b = { ...base, cutDate: '2026-12-10' } as RulesPack;
  it('prefers the later cut date, then the higher version', () => {
    expect(newerPack(a, b)).toBe(b);
    expect(newerPack(b, a)).toBe(b);
    const c = { ...b, version: '1.0.10' } as RulesPack;
    expect(newerPack(b, c)).toBe(c);
    expect(newerPack(undefined, a)).toBe(a);
  });
});

describe('rulesPackCheck', () => {
  const pack = parseRulesPack({
    ...base,
    commands: [{ ...rule, id: 'intel/cmd', pattern: 'rm\\s+-rf\\s+/tmp/x' }],
    code: [
      { ...rule, id: 'intel/any', pattern: 'BAD_TOKEN', severity: 'medium' },
      { ...rule, id: 'intel/ts-only', pattern: 'unsafeThing\\(', fileExtensions: ['.ts'] },
    ],
    packages: [
      {
        ecosystem: 'npm',
        name: 'evil-pkg',
        severity: 'critical',
        reason: 'Malware.',
        reference: 'MAL-2026-1',
      },
      {
        ecosystem: 'npm',
        name: 'hijacked',
        versions: ['1.2.3'],
        severity: 'high',
        reason: 'Hijacked release.',
      },
    ],
  }).pack as RulesPack;
  const check = rulesPackCheck(pack, [npmParser]);
  const ids = async (e: HookEvent) => (await check.run(e, ctx)).map((f) => f.ruleId);

  it('matches commands, also after removing quotes', async () => {
    expect(await ids(shell('rm -rf /tmp/x'))).toEqual(['intel/cmd']);
    expect(await ids(shell('r""m -rf /tmp/x'))).toEqual(['intel/cmd']);
    expect(await ids(shell('ls /tmp/x'))).toEqual([]);
  });

  it('blocks listed packages, every version or only the listed ones', async () => {
    expect(await ids(shell('npm install evil-pkg'))).toEqual(['intel/blocked-package']);
    expect(await ids(shell('npm i Evil-Pkg@2.0.0'))).toEqual(['intel/blocked-package']);
    expect(await ids(shell('npm i hijacked@1.2.3'))).toEqual(['intel/blocked-package']);
    expect(await ids(shell('npm i hijacked@1.2.4'))).toEqual([]);
    expect(await ids(shell('npm i lodash'))).toEqual([]);
  });

  it('matches code by extension and reports the line', async () => {
    const findings = await check.run(edit('src/a.ts', 'ok\nunsafeThing(1)\n'), ctx);
    expect(findings.map((f) => [f.ruleId, f.location?.line])).toEqual([['intel/ts-only', 2]]);
    expect(await ids(edit('src/a.py', 'unsafeThing(1)'))).toEqual([]);
    expect(await ids(edit('notes.md', 'BAD_TOKEN'))).toEqual(['intel/any']);
  });
});
