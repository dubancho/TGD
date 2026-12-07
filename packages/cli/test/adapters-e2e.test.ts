import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdvisorySource, PackageRegistry } from '@vigia/contracts';
import { MemoryCache } from '@vigia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type HookDeps, hook } from '../src/commands/hook.js';

// Adaptadores reales con el motor real; solo la red es falsa.
const registry: PackageRegistry = {
  lookup: async (ecosystem, name) => ({ ecosystem, name, exists: false, versions: {} }),
};
const advisories: AdvisorySource = { query: async () => [] };
const deps: HookDeps = { registry, advisories, cache: () => new MemoryCache() };

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-e2e-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const run = (ide: string, kind: string, payload: unknown) =>
  hook(ide, kind, JSON.stringify(payload), root, deps);

describe('vigia hook copilot de punta a punta (F15)', () => {
  const call = (toolName: string, args: unknown) => ({
    sessionId: 's',
    timestamp: 1,
    cwd: root,
    toolName,
    toolArgs: JSON.stringify(args),
  });

  it('bloquea un paquete inventado', async () => {
    const out = await run('copilot', 'pre-shell', call('bash', { command: 'npm i lodahs' }));
    expect(JSON.parse(out.stdout)).toMatchObject({ permissionDecision: 'deny' });
    expect(out.stdout).toContain('lodash');
  });

  it('bloquea leer .env y editar los hooks, con rutas absolutas', async () => {
    for (const [tool, path] of [
      ['view', join(root, '.env')],
      ['edit', join(root, '.github', 'hooks', 'vigia.json')],
    ] as const) {
      const out = await run('copilot', 'pre-shell', call(tool, { path }));
      expect(JSON.parse(out.stdout)).toMatchObject({ permissionDecision: 'deny' });
    }
  });
});
