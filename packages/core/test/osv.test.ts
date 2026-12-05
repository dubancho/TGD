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
  it('lodash@4.17.20 devuelve CVE-2021-23337 y la versión corregida', async () => {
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

  it('sigue la paginación', async () => {
    const pages = [{ vulns: [{ id: 'A' }], next_page_token: 't' }, { vulns: [{ id: 'B' }] }];
    const fetch = vi.fn(async () => ({ status: 200, ok: true, json: async () => pages.shift() }));
    expect((await new OsvClient({ fetch }).query('pypi', 'x', '1.0.0')).map((a) => a.id)).toEqual([
      'A',
      'B',
    ]);
  });

  it('propaga errores para que el motor los registre', async () => {
    const fetch = async () => ({ status: 500, ok: false, json: async () => ({}) });
    await expect(new OsvClient({ fetch }).query('npm', 'x', '1.0.0')).rejects.toThrow(/500/);
  });
});

describe('packageCheck con OSV', () => {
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

  it('bloquea la versión vulnerable, cita el CVE y propone la corregida', async () => {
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

  it('segunda consulta sale de la caché en disco en menos de 50 ms', async () => {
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
    // Procesos distintos: instancias nuevas de motor y caché, mismo directorio.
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

  it('no consulta OSV si sources.osv está apagado', async () => {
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

describe('modo mixto ante fallas', () => {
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

  it('registro caído = deny (falla cerrada)', async () => {
    const down: PackageRegistry = {
      lookup: async () => Promise.reject(new Error('registro npm respondió 503')),
    };
    const d = await new Engine([
      packageCheck({ registry: down, parsers: [parser], now: () => NOW }),
    ]).evaluate(shell('axios'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings[0]?.ruleId).toBe('engine/unverified');
  });

  it('OSV caído = allow con advertencia (falla abierta)', async () => {
    const advisories = new OsvClient({
      fetch: async () => Promise.reject(new Error('ECONNREFUSED')),
    });
    const d = await new Engine([
      packageCheck({ registry: okRegistry, advisories, parsers: [parser], now: () => NOW }),
    ]).evaluate(shell('axios'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings[0]).toMatchObject({ ruleId: 'pkg/osv-unavailable', severity: 'medium' });
  });

  it('OSV lento = allow con advertencia antes de que venza el evento', async () => {
    const advisories = new OsvClient({ fetch: () => new Promise(() => {}) });
    const d = await new Engine([
      packageCheck({ registry: okRegistry, advisories, parsers: [parser], now: () => NOW }),
    ]).evaluate(shell('axios'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings[0]?.message).toContain('sin respuesta en 60 ms');
  });
});

describe('FileCache', () => {
  it('persiste entre instancias y respeta el TTL', async () => {
    let now = 0;
    await new FileCache(root, () => now).set('k', { a: 1 }, 10);
    expect(await new FileCache(root, () => now).get('k')).toEqual({ a: 1 });
    now = 11_000;
    expect(await new FileCache(root, () => now).get('k')).toBeUndefined();
  });
});

describe.runIf(process.env.VIGIA_LIVE === '1')('OSV en vivo', () => {
  it('lodash@4.17.20 trae CVE-2021-23337 corregido en 4.17.21', async () => {
    const advisories = await new OsvClient().query('npm', 'lodash', '4.17.20');
    const hit = advisories.find((a) => a.aliases.includes('CVE-2021-23337'));
    expect(hit?.fixedIn).toBe('4.17.21');
  });
});
