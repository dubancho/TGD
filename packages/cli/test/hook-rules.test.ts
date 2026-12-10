import type { AdvisorySource, PackageRegistry, RulesPack } from '@vigia/contracts';
import { MemoryCache } from '@vigia/core';
import { describe, expect, it } from 'vitest';
import { hook } from '../src/commands/hook.js';

const registry: PackageRegistry = {
  info: async (ref) => ({ ecosystem: ref.ecosystem, name: ref.name, exists: true, versions: {} }),
} as unknown as PackageRegistry;
const advisories: AdvisorySource = { query: async () => [] } as unknown as AdvisorySource;
const pack: RulesPack = {
  schema: 1,
  version: '1.0.0',
  cutDate: '2026-12-10',
  commands: [
    { id: 'intel/new-trick', pattern: 'do-the-new-trick', severity: 'high', message: 'New trick.' },
  ],
  code: [],
  packages: [],
};

describe('vigia hook with a rules pack', () => {
  it('a technique added to the pack blocks without touching the engine', async () => {
    const stdin = JSON.stringify({
      tool_name: 'Bash',
      tool_input: { command: 'do-the-new-trick now' },
      cwd: '/tmp',
    });
    const out = await hook('claude-code', 'pre-shell', stdin, '/tmp', {
      registry,
      advisories,
      rules: [pack],
      cache: () => new MemoryCache(),
      log: () => ({ append: async () => undefined }),
    });
    expect(out.stdout + out.stderr).toContain('intel/new-trick');
  });
});
