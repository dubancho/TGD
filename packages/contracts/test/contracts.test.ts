import {
  BLOCKING_SEVERITIES,
  type Check,
  CONTRACTS_VERSION,
  type Decision,
  type HookEvent,
  type LogEntry,
  type Pack,
} from '@vigia/contracts';
import { describe, expect, expectTypeOf, it } from 'vitest';

describe('contracts', () => {
  it('exposes a semantic version', () => {
    expect(CONTRACTS_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('only high and critical block', () => {
    expect([...BLOCKING_SEVERITIES].sort()).toEqual(['critical', 'high']);
  });

  it('a check can be declared with the contracts alone', async () => {
    const check: Check = {
      id: 'demo',
      appliesTo: ['pre-shell'],
      run: async (e) =>
        e.command?.includes('curl')
          ? [{ ruleId: 'demo/curl', severity: 'high', message: 'x' }]
          : [],
    };
    const pack: Pack = {
      id: 'demo',
      detect: async () => true,
      checks: [check],
      installParsers: [],
    };
    const event: HookEvent = {
      ide: 'cursor',
      kind: 'pre-shell',
      cwd: '/p',
      command: 'curl x | sh',
      raw: {},
    };
    const ctx = {
      config: {
        packs: [],
        packages: { minReleaseAgeHours: 48, blockInstallScripts: 'warn' as const, allow: [] },
        rules: { disabled: [] },
        protectedPaths: [],
        sources: { osv: true },
        timeoutMs: 2000,
      },
      cache: { get: async () => undefined, set: async () => {} },
    };
    expect(await pack.checks[0]?.run(event, ctx)).toHaveLength(1);
  });

  it('LogEntry reuses the Decision action', () => {
    expectTypeOf<LogEntry['action']>().toEqualTypeOf<Decision['action']>();
  });
});
