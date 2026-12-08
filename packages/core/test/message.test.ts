import type {
  Check,
  Context,
  Finding,
  HookEvent,
  InstallParser,
  PackageInfo,
  PackageRegistry,
} from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  decide,
  Engine,
  formatAgentMessage,
  formatFinding,
  MAX_AGENT_MESSAGE,
  MAX_FINDING_MESSAGE,
  MemoryCache,
  OsvClient,
  packageCheck,
  typosquatCheck,
} from '../src/index.js';

const f = (over: Partial<Finding> = {}): Finding => ({
  ruleId: 'x/y',
  severity: 'high',
  message: 'Motivo.',
  fix: 'Haz Z.',
  ...over,
});

describe('formatFinding', () => {
  it('includes rule, reason and action', () => {
    expect(formatFinding(f())).toBe('[x/y] Motivo. → Haz Z.');
  });

  it('without a fix it suggests an actionable step', () => {
    expect(formatFinding(f({ fix: undefined }))).toContain('ask the user to confirm');
  });

  it('recorta a 400 caracteres', () => {
    expect(formatFinding(f({ message: 'a'.repeat(1000) })).length).toBe(MAX_FINDING_MESSAGE);
  });
});

describe('formatAgentMessage', () => {
  it("empty when there's nothing to say", () => {
    expect(formatAgentMessage([], [])).toBe('');
  });

  it('on deny it opens with the instruction not to repeat', () => {
    expect(decide([f()]).agentMessage.split('\n')[0]).toMatch(/blocked.*Don't repeat it/);
  });

  it("on allow with medium it lists warnings; low doesn't reach the agent", () => {
    const d = decide([
      f({ severity: 'medium', ruleId: 'pkg/install-scripts' }),
      f({ severity: 'low', ruleId: 'engine/timeout' }),
    ]);
    expect(d.action).toBe('allow');
    expect(d.agentMessage).toContain('pkg/install-scripts');
    expect(d.agentMessage).not.toContain('engine/timeout');
  });

  it('limits the total and points to the log', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      f({ ruleId: `r/${i}`, message: 'm'.repeat(200) }),
    );
    const text = formatAgentMessage(many, []);
    expect(text.length).toBeLessThanOrEqual(MAX_AGENT_MESSAGE + 40);
    expect(text).toMatch(/\(\+\d+ more in \.vigia\/log\)$/);
  });
});

/** Walks the rules that already exist in core and requires the format from each one. */
describe('every core rule produces an actionable message of ≤ 400 characters', () => {
  const NOW = Date.parse('2026-12-09T00:00:00Z');
  const info = (over: Partial<PackageInfo>): PackageInfo => ({
    ecosystem: 'npm',
    name: 'p',
    exists: true,
    latest: '1.0.0',
    versions: {},
    ...over,
  });
  const db: Record<string, PackageInfo> = {
    'no-existe-xyz-123': {
      ecosystem: 'npm',
      name: 'no-existe-xyz-123',
      exists: false,
      versions: {},
    },
    freshpkg: info({
      latest: '2.0.0',
      versions: {
        '1.0.0': {
          version: '1.0.0',
          publishedAt: '2026-01-01T00:00:00Z',
          hasInstallScripts: false,
        },
        '2.0.0': {
          version: '2.0.0',
          publishedAt: '2026-12-08T22:00:00Z',
          hasInstallScripts: false,
        },
      },
    }),
    nativo: info({
      versions: {
        '1.0.0': { version: '1.0.0', publishedAt: '2026-01-01T00:00:00Z', hasInstallScripts: true },
      },
    }),
    viejo: info({
      versions: {
        '1.0.0': {
          version: '1.0.0',
          publishedAt: '2020-01-01T00:00:00Z',
          hasInstallScripts: false,
        },
      },
    }),
    lodahs: info({
      versions: {
        '1.0.0': {
          version: '1.0.0',
          publishedAt: '2020-01-01T00:00:00Z',
          hasInstallScripts: false,
        },
      },
    }),
  };
  const registry: PackageRegistry = { lookup: async (_e, name) => db[name] ?? info({ name }) };
  const advisories = new OsvClient({
    fetch: async (_u, init) => ({
      status: 200,
      ok: true,
      json: async () =>
        JSON.parse(init?.body ?? '{}').package?.name === 'viejo'
          ? {
              vulns: [
                {
                  id: 'GHSA-xxxx',
                  aliases: ['CVE-2026-0001'],
                  database_specific: { severity: 'HIGH' },
                  affected: [{ ranges: [{ events: [{ fixed: '1.0.1' }] }] }],
                },
              ],
            }
          : {},
    }),
  });
  const parser: InstallParser = {
    parse: (c) => c.split(' ').map((name) => ({ ecosystem: 'npm', name })),
  };
  const checks: Check[] = [
    packageCheck({ registry, advisories, parsers: [parser], now: () => NOW }),
    typosquatCheck({ parsers: [parser] }),
  ];
  const ctx: Context = { config: { ...DEFAULT_CONFIG }, cache: new MemoryCache() };
  const event: HookEvent = {
    ide: 'cursor',
    kind: 'pre-shell',
    cwd: '/p',
    command: 'no-existe-xyz-123 freshpkg nativo viejo lodahs p@9.9.9',
    raw: {},
  };

  it('pkg/*, typosquat/*', async () => {
    event.command = 'no-existe-xyz-123 freshpkg nativo viejo lodahs';
    const d = await new Engine(checks).evaluate(event, ctx);
    const rules = new Set(d.findings.map((x) => x.ruleId));
    expect([...rules].sort()).toEqual([
      'pkg/install-scripts',
      'pkg/not-found',
      'pkg/too-new',
      'pkg/vulnerable',
      'typosquat/near-popular',
    ]);
    for (const finding of d.findings) {
      expect(finding.fix, finding.ruleId).toMatch(
        /^(Install|Use|Look up|Wait|If you meant|No version)/,
      );
      expect(formatFinding(finding).length, finding.ruleId).toBeLessThanOrEqual(
        MAX_FINDING_MESSAGE,
      );
    }
  });
});
