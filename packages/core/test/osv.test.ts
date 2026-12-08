import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Context, HookEvent, InstallParser, PackageRegistry } from '@vigia/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, Engine, FileCache, OsvClient, packageCheck } from '../src/index.js';

const fixture = JSON.parse(
  await readFile(new URL('./fixtures/osv-lodash-4.17.20.json', import.meta.url), 'utf8'),
);
const osvFetch = () =>
  vi.fn(async (_url: string, _init?: unknown) => ({
    status: 200,
    ok: true,
    json: async () => fixture,
  }));

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-osv-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('OsvClient', () => {
  it('lodash@4.17.20 returns CVE-2021-23337 and the fixed version', async () => {
    const fetch = osvFetch();
    const advisories = await new OsvClient({ fetch }).query('npm', 'lodash', '4.17.20');
    expect(advisories).toContainEqual({
      id: 'GHSA-35jh-r3h4-6jhm',
      aliases: ['CVE-2021-23337'],
      summary: 'Command Injection in lodash',
      severity: 'high',
      fixedIn: '4.17.21',
    });
    expect(advisories.find((a) => a.id === 'GHSA-29mw-wpgm-hmr9')?.severity).toBe('medium');
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe('https://api.osv.dev/v1/query');
    expect(JSON.parse((init as { body: string }).body)).toEqual({
      package: { name: 'lodash', ecosystem: 'npm' },
      version: '4.17.20',
    });
  });

  it('follows pagination', async () => {
    const pages = [{ vulns: [{ id: 'A' }], next_page_token: 't' }, { vulns: [{ id: 'B' }] }];
    const fetch = vi.fn(async () => ({ status: 200, ok: true, json: async () => pages.shift() }));
    expect((await new OsvClient({ fetch }).query('pypi', 'x', '1.0.0')).map((a) => a.id)).toEqual([
      'A',
      'B',
    ]);
  });

  it('ignores withdrawn advisories', async () => {
    // zod@3.23.8 (Dec 2026): CVE-2023-54404 was withdrawn but OSV still returns it.
    const page = {
      vulns: [
        {
          id: 'GHSA-mrhx-c7xc-m3w5',
          aliases: ['CVE-2023-54404'],
          withdrawn: '2026-11-17T07:03:40Z',
          database_specific: { severity: 'HIGH' },
        },
        { id: 'GHSA-live', database_specific: { severity: 'LOW' } },
      ],
    };
    const fetch = vi.fn(async () => ({ status: 200, ok: true, json: async () => page }));
    const advisories = await new OsvClient({ fetch }).query('npm', 'zod', '3.23.8');
    expect(advisories.map((a) => a.id)).toEqual(['GHSA-live']);
  });

  it('propagates errors so the engine records them', async () => {
    const fetch = async () => ({ status: 500, ok: false, json: async () => ({}) });
    await expect(new OsvClient({ fetch }).query('npm', 'x', '1.0.0')).rejects.toThrow(/500/);
  });
});

describe('packageCheck with OSV', () => {
  const NOW = Date.parse('2026-12-09T00:00:00Z');
  const registry: PackageRegistry = {
    lookup: async (ecosystem, name) => ({
      ecosystem,
      name,
      exists: true,
      latest: '4.17.21',
      versions: {
        '4.17.20': {
          version: '4.17.20',
          publishedAt: '2020-08-13T00:00:00Z',
          hasInstallScripts: false,
        },
        '4.17.21': {
          version: '4.17.21',
          publishedAt: '2021-02-20T00:00:00Z',
          hasInstallScripts: false,
        },
      },
    }),
  };
  const parser: InstallParser = {
    parse: (cmd) => {
      const [name, version] = cmd.split('@');
      return name ? [{ ecosystem: 'npm', name, ...(version ? { version } : {}) }] : null;
    },
  };
  const shell = (command: string): HookEvent => ({
    ide: 'copilot',
    kind: 'pre-shell',
    cwd: root,
    command,
    raw: {},
  });

  it('blocks the vulnerable version, cites the CVE and suggests the fixed one', async () => {
    const engine = new Engine([
      packageCheck({
        registry,
        advisories: new OsvClient({ fetch: osvFetch() }),
        parsers: [parser],
        now: () => NOW,
      }),
    ]);
    const ctx: Context = { config: DEFAULT_CONFIG, cache: new FileCache(root) };
    const d = await engine.evaluate(shell('lodash@4.17.20'), ctx);
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({
      ruleId: 'pkg/vulnerable',
      severity: 'high',
      cwe: 'CWE-1395',
    });
    expect(d.agentMessage).toContain('CVE-2021-23337');
    expect(d.agentMessage).toContain('lodash@4.17.21');
  });

  it('the second query comes from the disk cache in under 50 ms', async () => {
    const fetch = osvFetch();
    const engine = () =>
      new Engine([
        packageCheck({
          registry,
          advisories: new OsvClient({ fetch }),
          parsers: [parser],
          now: () => NOW,
        }),
      ]);
    // Separate processes: new engine and cache instances, same directory.
    await engine().evaluate(shell('lodash@4.17.20'), {
      config: DEFAULT_CONFIG,
      cache: new FileCache(root),
    });
    const second = await engine().evaluate(shell('lodash@4.17.20'), {
      config: DEFAULT_CONFIG,
      cache: new FileCache(root),
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(second.latencyMs).toBeLessThan(50);
  });

  it.each([
    [1, 3600],
    [undefined, 24 * 3600],
    [-5, 24 * 3600],
  ])('sources.osvCacheHours = %s keeps the answer %s s', async (hours, ttl) => {
    const cache = new FileCache(root);
    const set = vi.spyOn(cache, 'set');
    const engine = new Engine([
      packageCheck({
        registry,
        advisories: new OsvClient({ fetch: osvFetch() }),
        parsers: [parser],
        now: () => NOW,
      }),
    ]);
    const config = { ...DEFAULT_CONFIG, sources: { osv: true, osvCacheHours: hours } };
    await engine.evaluate(shell('lodash@4.17.20'), { config, cache });
    expect(set).toHaveBeenCalledWith('osv:npm:lodash@4.17.20', expect.anything(), ttl);
  });

  it('sources.osvCacheHours = 0 asks OSV every time', async () => {
    const fetch = osvFetch();
    const engine = new Engine([
      packageCheck({
        registry,
        advisories: new OsvClient({ fetch }),
        parsers: [parser],
        now: () => NOW,
      }),
    ]);
    const config = { ...DEFAULT_CONFIG, sources: { osv: true, osvCacheHours: 0 } };
    for (let i = 0; i < 2; i++)
      await engine.evaluate(shell('lodash@4.17.20'), { config, cache: new FileCache(root) });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("doesn't query OSV if sources.osv is off", async () => {
    const fetch = osvFetch();
    const engine = new Engine([
      packageCheck({
        registry,
        advisories: new OsvClient({ fetch }),
        parsers: [parser],
        now: () => NOW,
      }),
    ]);
    const config = { ...DEFAULT_CONFIG, sources: { osv: false } };
    expect(
      (await engine.evaluate(shell('lodash@4.17.20'), { config, cache: new FileCache(root) }))
        .action,
    ).toBe('allow');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('mixed mode on failures', () => {
  const NOW = Date.parse('2026-12-09T00:00:00Z');
  const okRegistry: PackageRegistry = {
    lookup: async (ecosystem, name) => ({
      ecosystem,
      name,
      exists: true,
      latest: '1.0.0',
      versions: {
        '1.0.0': {
          version: '1.0.0',
          publishedAt: '2020-01-01T00:00:00Z',
          hasInstallScripts: false,
        },
      },
    }),
  };
  const parser: InstallParser = { parse: (cmd) => [{ ecosystem: 'npm', name: cmd }] };
  const shell = (command: string): HookEvent => ({
    ide: 'copilot',
    kind: 'pre-shell',
    cwd: root,
    command,
    raw: {},
  });
  const ctx = (): Context => ({
    config: { ...DEFAULT_CONFIG, timeoutMs: 100 },
    cache: new FileCache(root),
  });

  it('registry down = deny (fail closed)', async () => {
    const down: PackageRegistry = {
      lookup: async () => Promise.reject(new Error('npm registry answered 503')),
    };
    const d = await new Engine([
      packageCheck({ registry: down, parsers: [parser], now: () => NOW }),
    ]).evaluate(shell('axios'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings[0]?.ruleId).toBe('engine/unverified');
  });

  it('OSV down = allow with a warning (fail open)', async () => {
    const advisories = new OsvClient({
      fetch: async () => Promise.reject(new Error('ECONNREFUSED')),
    });
    const d = await new Engine([
      packageCheck({ registry: okRegistry, advisories, parsers: [parser], now: () => NOW }),
    ]).evaluate(shell('axios'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings[0]).toMatchObject({ ruleId: 'pkg/osv-unavailable', severity: 'medium' });
  });

  it('slow OSV = allow with a warning before the event expires', async () => {
    const advisories = new OsvClient({ fetch: () => new Promise(() => {}) });
    const d = await new Engine([
      packageCheck({ registry: okRegistry, advisories, parsers: [parser], now: () => NOW }),
    ]).evaluate(shell('axios'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings[0]?.message).toContain('no answer in 60 ms');
  });
});

describe('FileCache', () => {
  it('persists between instances and respects the TTL', async () => {
    let now = 0;
    await new FileCache(root, () => now).set('k', { a: 1 }, 10);
    expect(await new FileCache(root, () => now).get('k')).toEqual({ a: 1 });
    now = 11_000;
    expect(await new FileCache(root, () => now).get('k')).toBeUndefined();
  });
});

describe.runIf(process.env.VIGIA_LIVE === '1')('live OSV', () => {
  it('lodash@4.17.20 has CVE-2021-23337, fixed in 4.17.21', async () => {
    const advisories = await new OsvClient().query('npm', 'lodash', '4.17.20');
    const hit = advisories.find((a) => a.aliases.includes('CVE-2021-23337'));
    expect(hit?.fixedIn).toBe('4.17.21');
  });
});
