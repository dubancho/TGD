import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdvisorySource, PackageRegistry } from '@vigia/contracts';
import { MemoryCache } from '@vigia/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('vigia hook cursor de punta a punta (F16)', () => {
  const base = (hook_event_name: string) => ({ hook_event_name, workspace_roots: [root] });

  it('bloquea leer .env (CA5)', async () => {
    const payload = { ...base('beforeReadFile'), file_path: join(root, '.env') };
    const out = await run('cursor', 'pre-read', payload);
    expect(JSON.parse(out.stdout)).toMatchObject({ permission: 'deny' });
  });

  it('bloquea un paquete inventado aunque el JSON llegue con BOM', async () => {
    const payload = { ...base('beforeShellExecution'), command: 'npm i lodahs' };
    const bom = String.fromCharCode(0xfeff);
    const out = await hook('cursor', 'pre-shell', bom + JSON.stringify(payload), root, deps);
    expect(JSON.parse(out.stdout)).toMatchObject({ permission: 'deny' });
  });
});

describe('vigia hook claude-code de punta a punta (F17)', () => {
  beforeEach(() => {
    vi.stubEnv('CLAUDE_PROJECT_DIR', root);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const call = (tool_name: string, tool_input: unknown) => ({
    hook_event_name: 'PreToolUse',
    cwd: root,
    tool_name,
    tool_input,
  });

  it('bloquea paquete inventado, lectura de .env y edición de los hooks', async () => {
    for (const [kind, payload] of [
      ['pre-shell', call('Bash', { command: 'npm i lodahs' })],
      ['pre-read', call('Read', { file_path: join(root, '.env') })],
      ['pre-edit', call('Write', { file_path: join(root, '.claude/settings.json'), content: '' })],
    ] as const) {
      const out = await run('claude-code', kind, payload);
      expect(out.stdout).toContain('"permissionDecision":"deny"');
    }
  });
});
