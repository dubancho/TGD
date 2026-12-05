import type { HookEvent, PackageRegistry } from '@vigia/contracts';
import {
  DEFAULT_CONFIG,
  Engine,
  MemoryCache,
  packageCheck,
  RegistryByEcosystem,
} from '@vigia/core';
import { pack as jsPack } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { describe, expect, it } from 'vitest';

/** Registro falso: solo existen los paquetes listados, publicados hace un año. */
const fakeRegistry = (known: string[]): PackageRegistry => ({
  lookup: async (ecosystem, name) =>
    known.includes(name)
      ? {
          ecosystem,
          name,
          exists: true,
          latest: '1.0.0',
          versions: {
            '1.0.0': {
              version: '1.0.0',
              publishedAt: '2025-12-01T00:00:00Z',
              hasInstallScripts: false,
            },
          },
        }
      : { ecosystem, name, exists: false, versions: {} },
});

const engine = new Engine([
  packageCheck({
    registry: new RegistryByEcosystem({
      npm: fakeRegistry(['lodash']),
      pypi: fakeRegistry(['requests']),
    }),
    ecosystems: ['npm', 'pypi'],
    parsers: [...jsPack.installParsers, ...pythonPack.installParsers],
    now: () => Date.parse('2026-12-10T00:00:00Z'),
  }),
]);

const shell = (command: string): HookEvent => ({
  ide: 'claude-code',
  kind: 'pre-shell',
  cwd: '/repo',
  command,
  raw: {},
});
const ctx = () => ({ config: DEFAULT_CONFIG, cache: new MemoryCache() });

describe('pack Python con el motor (CA13)', () => {
  it('pip install de un paquete inexistente se bloquea', async () => {
    const d = await engine.evaluate(shell('pip install requests-super-pro-xyz'), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings).toMatchObject([
      { ruleId: 'pkg/not-found', subject: 'requests-super-pro-xyz' },
    ]);
    expect(d.agentMessage).toContain('registro pypi');
  });

  it('pip install de un paquete existente pasa', async () => {
    expect((await engine.evaluate(shell('pip install requests'), ctx())).action).toBe('allow');
  });

  it('el mismo check atiende npm y PyPI en un solo comando', async () => {
    const d = await engine.evaluate(shell('npm i lodash && uv add no-existe-py'), ctx());
    expect(d.findings.map((f) => f.subject)).toEqual(['no-existe-py']);
  });
});
