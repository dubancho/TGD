import type {
  Context,
  HookEvent,
  InstallParser,
  PackageInfo,
  PackageRegistry,
  VigiaConfig,
} from '@vigia/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CONFIG,
  Engine,
  MemoryCache,
  NpmRegistry,
  packageCheck,
  resolveVersion,
  toPackageInfo,
} from '../src/index.js';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

/** Minimal parser so it doesn't depend on packs/js: `inst name[@version] ...`. */
const parser: InstallParser = {
  parse: (cmd) => {
    const [verb, ...specs] = cmd.split(' ');
    if (verb !== 'inst') return null;
    return specs.map((s) => {
      const at = s.indexOf('@', 1);
      return at === -1
        ? { ecosystem: 'npm' as const, name: s }
        : { ecosystem: 'npm' as const, name: s.slice(0, at), version: s.slice(at + 1) };
    });
  },
};

const db: Record<string, PackageInfo> = {
  lodash: {
    ecosystem: 'npm',
    name: 'lodash',
    exists: true,
    latest: '4.17.21',
    versions: {
      '4.17.20': { version: '4.17.20', publishedAt: hoursAgo(50_000), hasInstallScripts: false },
      '4.17.21': { version: '4.17.21', publishedAt: hoursAgo(40_000), hasInstallScripts: false },
    },
  },
  freshpkg: {
    ecosystem: 'npm',
    name: 'freshpkg',
    exists: true,
    latest: '2.0.0',
    versions: {
      '1.9.0': { version: '1.9.0', publishedAt: hoursAgo(500), hasInstallScripts: false },
      '2.0.0': { version: '2.0.0', publishedAt: hoursAgo(3), hasInstallScripts: false },
    },
  },
  esbuild: {
    ecosystem: 'npm',
    name: 'esbuild',
    exists: true,
    latest: '0.28.2',
    versions: {
      '0.28.2': { version: '0.28.2', publishedAt: hoursAgo(2000), hasInstallScripts: true },
    },
  },
};

const registry: PackageRegistry & { calls: number } = {
  calls: 0,
  async lookup(ecosystem, name) {
    this.calls++;
    return db[name] ?? { ecosystem, name, exists: false, versions: {} };
  },
};

const ctx = (packages: Partial<VigiaConfig['packages']> = {}): Context => ({
  config: { ...DEFAULT_CONFIG, packages: { ...DEFAULT_CONFIG.packages, ...packages } },
  cache: new MemoryCache(),
});
const shell = (command: string): HookEvent => ({
  ide: 'copilot',
  kind: 'pre-shell',
  cwd: '/p',
  command,
  raw: {},
});
const engine = new Engine([packageCheck({ registry, parsers: [parser], now: () => NOW })]);

describe('packageCheck', () => {
  it('nonexistent package = critical and deny', async () => {
    const d = await engine.evaluate(shell('inst react-super-forms-pro'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({
      ruleId: 'pkg/not-found',
      severity: 'critical',
      subject: 'react-super-forms-pro',
    });
  });

  it('version under 48 h old = high, with a mature alternative', async () => {
    const d = await engine.evaluate(shell('inst freshpkg'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({ ruleId: 'pkg/too-new', severity: 'high' });
    expect(d.findings[0]?.fix).toContain('freshpkg@1.9.0');
  });

  it('respects minReleaseAgeHours from the configuration', async () => {
    const d = await engine.evaluate(shell('inst freshpkg'), ctx({ minReleaseAgeHours: 2 }));
    expect(d.action).toBe('allow');
  });

  it('postinstall = medium by default, high with deny, nothing with off', async () => {
    const warn = await engine.evaluate(shell('inst esbuild'), ctx());
    expect(warn.action).toBe('allow');
    expect(warn.findings[0]).toMatchObject({ ruleId: 'pkg/install-scripts', severity: 'medium' });
    expect(
      (await engine.evaluate(shell('inst esbuild'), ctx({ blockInstallScripts: 'deny' }))).action,
    ).toBe('deny');
    expect(
      (await engine.evaluate(shell('inst esbuild'), ctx({ blockInstallScripts: 'off' }))).findings,
    ).toEqual([]);
  });

  it('a healthy package passes clean', async () => {
    const d = await engine.evaluate(shell('inst lodash@4.17.21'), ctx());
    expect(d).toMatchObject({ action: 'allow', findings: [] });
  });

  it('nonexistent exact version = high', async () => {
    const d = await engine.evaluate(shell('inst lodash@9.9.9'), ctx());
    expect(d.findings[0]).toMatchObject({ ruleId: 'pkg/version-not-found', severity: 'high' });
  });

  it("commands that don't install don't query the registry", async () => {
    const before = registry.calls;
    expect((await engine.evaluate(shell('ls -la'), ctx())).findings).toEqual([]);
    expect(registry.calls).toBe(before);
  });

  it('uses the context cache', async () => {
    const c = ctx();
    const before = registry.calls;
    await engine.evaluate(shell('inst lodash'), c);
    await engine.evaluate(shell('inst lodash'), c);
    expect(registry.calls).toBe(before + 1);
  });

  it('an explicit exception lets the package through', async () => {
    const d = await engine.evaluate(
      shell('inst freshpkg'),
      ctx({ allow: [{ name: 'freshpkg', reason: 'security hotfix' }] }),
    );
    expect(d.action).toBe('allow');
    expect(d.suppressed[0]?.reason).toBe('security hotfix');
  });
});

describe('resolveVersion', () => {
  const info = toPackageInfo('x', {
    'dist-tags': { latest: '2.1.0' },
    time: {
      '1.2.0': 'a',
      '1.3.5': 'b',
      '1.3.9': 'c',
      '2.0.0': 'd',
      '2.1.0': 'e',
      '3.0.0-beta.1': 'f',
    },
    versions: {
      '1.2.0': {},
      '1.3.5': {},
      '1.3.9': {},
      '2.0.0': {},
      '2.1.0': {},
      '3.0.0-beta.1': {},
    },
  });
  it.each([
    [undefined, '2.1.0'],
    ['latest', '2.1.0'],
    ['1.3.5', '1.3.5'],
    ['^1.2.0', '1.3.9'],
    ['~1.3.0', '1.3.9'],
    ['1', '1.3.9'],
    ['1.3', '1.3.9'],
    ['1.x', '1.3.9'],
    ['>=1 <2', '2.1.0'],
  ])('%s → %s', (spec, expected) => {
    expect(resolveVersion(info, spec)?.version).toBe(expected);
  });
});

describe('NpmRegistry', () => {
  it("404 = doesn't exist", async () => {
    const fetch = vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) }));
    const info = await new NpmRegistry({ fetch }).lookup('npm', '@acme/nothing');
    expect(info.exists).toBe(false);
    expect(fetch).toHaveBeenCalledWith(
      'https://registry.npmjs.org/@acme%2Fnothing',
      expect.anything(),
    );
  });

  it('extracts dates and install scripts from the packument', async () => {
    const doc = {
      'dist-tags': { latest: '1.0.0' },
      time: { '1.0.0': '2026-01-01T00:00:00Z', '0.9.0': '2025-01-01T00:00:00Z' },
      versions: {
        '1.0.0': { scripts: { postinstall: 'node x.js', test: 'vitest' } },
        '0.9.0': { scripts: { test: 'x' } },
      },
    };
    const fetch = async () => ({ status: 200, ok: true, json: async () => doc });
    const info = await new NpmRegistry({ fetch }).lookup('npm', 'demo');
    expect(info.latest).toBe('1.0.0');
    expect(info.versions['1.0.0']?.hasInstallScripts).toBe(true);
    expect(info.versions['0.9.0']?.hasInstallScripts).toBe(false);
  });

  it('other registry errors propagate so the engine records them', async () => {
    const fetch = async () => ({ status: 503, ok: false, json: async () => ({}) });
    await expect(new NpmRegistry({ fetch }).lookup('npm', 'x')).rejects.toThrow(/503/);
  });
});

describe('hook budget', () => {
  it('with an exact version it queries OSV without waiting for the registry', async () => {
    let asked: () => void = () => {};
    const osvAsked = new Promise<void>((resolve) => {
      asked = resolve;
    });
    const check = packageCheck({
      parsers: [{ parse: () => [{ ecosystem: 'npm', name: 'lodash', version: '4.17.20' }] }],
      // The registry only answers once OSV has been queried: in series it would never finish.
      registry: {
        async lookup(ecosystem, name) {
          await osvAsked;
          const v = {
            version: '4.17.20',
            publishedAt: '2020-01-01T00:00:00Z',
            hasInstallScripts: false,
          };
          return { ecosystem, name, exists: true, latest: '4.17.20', versions: { '4.17.20': v } };
        },
      },
      advisories: {
        async query() {
          asked();
          return [{ id: 'GHSA-x', aliases: [], summary: 'x', severity: 'high' }];
        },
      },
    });
    const findings = await check.run(
      { ide: 'copilot', kind: 'pre-shell', cwd: '/p', command: 'npm i lodash@4.17.20', raw: {} },
      { config: DEFAULT_CONFIG, cache: new MemoryCache() },
    );
    expect(findings.map((f) => f.ruleId)).toEqual(['pkg/vulnerable']);
  });
});
