import type { Check, Context, Finding, HookEvent, VigiaConfig } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '../src/index.js';

const shell = (command: string): HookEvent => ({
  ide: 'copilot',
  kind: 'pre-shell',
  cwd: '/project',
  command,
  raw: {},
});

const ctx = (overrides: Partial<VigiaConfig> = {}): Context => ({
  config: { ...DEFAULT_CONFIG, ...overrides },
  cache: new MemoryCache(),
});

const check = (
  id: string,
  findings: Finding[],
  appliesTo: Check['appliesTo'] = ['pre-shell'],
): Check => ({
  id,
  appliesTo,
  run: async () => findings,
});

const high: Finding = {
  ruleId: 'pkg/young',
  severity: 'high',
  message: 'Version from 3 h ago.',
  subject: 'left-pad',
};
const medium: Finding = {
  ruleId: 'pkg/scripts',
  severity: 'medium',
  message: 'Tiene postinstall.',
};

describe('Engine', () => {
  it('allows without findings', async () => {
    const d = await new Engine([check('a', [])]).evaluate(shell('ls'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings).toEqual([]);
  });

  it('a high finding blocks and findings from several checks are merged', async () => {
    const d = await new Engine([check('a', [high]), check('b', [medium])]).evaluate(
      shell('npm i x'),
      ctx(),
    );
    expect(d.action).toBe('deny');
    expect(d.findings.map((f) => f.ruleId)).toEqual(['pkg/young', 'pkg/scripts']);
  });

  it('medium only warns', async () => {
    const d = await new Engine([check('b', [medium])]).evaluate(shell('npm i x'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings).toHaveLength(1);
  });

  it('only runs the checks that apply to the event kind', async () => {
    const d = await new Engine([check('edit', [high], ['pre-edit'])]).evaluate(shell('ls'), ctx());
    expect(d.action).toBe('allow');
  });

  it('measures the latency of each decision', async () => {
    let t = 100;
    const engine = new Engine([check('a', [])], { now: () => (t += 7) });
    const d = await engine.evaluate(shell('ls'), ctx());
    expect(d.latencyMs).toBe(7);
  });

  it('disables rules by exact id or by prefix', async () => {
    const engine = new Engine([check('a', [high, medium])]);
    expect(
      (await engine.evaluate(shell('x'), ctx({ rules: { disabled: ['pkg/young'] } }))).action,
    ).toBe('allow');
    expect(
      (await engine.evaluate(shell('x'), ctx({ rules: { disabled: ['pkg/*'] } }))).findings,
    ).toEqual([]);
    expect(
      (await engine.evaluate(shell('x'), ctx({ rules: { disabled: ['a'] } }))).findings,
    ).toEqual([]);
  });

  it('an explicit exception lets the package through and keeps the reason', async () => {
    const config = ctx({
      packages: {
        ...DEFAULT_CONFIG.packages,
        allow: [{ name: 'left-pad', reason: 'Approved by security, ticket 12' }],
      },
    });
    const d = await new Engine([check('a', [high])]).evaluate(shell('npm i left-pad'), config);
    expect(d.action).toBe('allow');
    expect(d.suppressed).toEqual([{ ...high, reason: 'Approved by security, ticket 12' }]);
  });

  it("a check that fails or exceeds the budget doesn't block and is recorded", async () => {
    const broken: Check = {
      id: 'roto',
      appliesTo: ['pre-shell'],
      run: async () => Promise.reject(new Error('red')),
    };
    const slow: Check = { id: 'lento', appliesTo: ['pre-shell'], run: () => new Promise(() => {}) };
    const d = await new Engine([broken, slow]).evaluate(shell('x'), ctx({ timeoutMs: 20 }));
    expect(d.action).toBe('allow');
    expect(d.findings.map((f) => f.ruleId).sort()).toEqual([
      'engine/check-error',
      'engine/timeout',
    ]);
  });

  it('with onError deny, a failure or a timeout blocks (fail closed)', async () => {
    const strict: Check = {
      id: 'pkg',
      appliesTo: ['pre-shell'],
      onError: 'deny',
      run: () => new Promise(() => {}),
    };
    const d = await new Engine([strict]).evaluate(shell('npm i x'), ctx({ timeoutMs: 20 }));
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({ ruleId: 'engine/unverified', severity: 'high' });
    expect(d.findings[0]?.message).toContain('pkg exceeded 20 ms');
  });

  it('the configuration overrides onError by check id', async () => {
    const strict: Check = {
      id: 'pkg',
      appliesTo: ['pre-shell'],
      onError: 'deny',
      run: async () => Promise.reject(new Error('offline')),
    };
    const d = await new Engine([strict]).evaluate(
      shell('npm i x'),
      ctx({ onError: { pkg: 'allow' } }),
    );
    expect(d.action).toBe('allow');
    expect(d.findings[0]?.ruleId).toBe('engine/check-error');
  });

  it('rejects duplicate ids', () => {
    expect(() => new Engine([check('a', []), check('a', [])])).toThrow(/duplicado/);
  });
});

describe('MemoryCache', () => {
  it('expires by TTL', async () => {
    let now = 0;
    const cache = new MemoryCache(() => now);
    await cache.set('k', 1, 10);
    expect(await cache.get('k')).toBe(1);
    now = 10_000;
    expect(await cache.get('k')).toBeUndefined();
  });
});
