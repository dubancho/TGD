import type { Check, Context, Finding, HookEvent, VigiaConfig } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '../src/index.js';

const shell = (command: string): HookEvent => ({
  ide: 'copilot',
  kind: 'pre-shell',
  cwd: '/proyecto',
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
  message: 'Versión de 3 h.',
  subject: 'left-pad',
};
const medium: Finding = {
  ruleId: 'pkg/scripts',
  severity: 'medium',
  message: 'Tiene postinstall.',
};

describe('Engine', () => {
  it('sin hallazgos permite', async () => {
    const d = await new Engine([check('a', [])]).evaluate(shell('ls'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings).toEqual([]);
  });

  it('un high bloquea y junta hallazgos de varios checks', async () => {
    const d = await new Engine([check('a', [high]), check('b', [medium])]).evaluate(
      shell('npm i x'),
      ctx(),
    );
    expect(d.action).toBe('deny');
    expect(d.findings.map((f) => f.ruleId)).toEqual(['pkg/young', 'pkg/scripts']);
  });

  it('medium solo advierte', async () => {
    const d = await new Engine([check('b', [medium])]).evaluate(shell('npm i x'), ctx());
    expect(d.action).toBe('allow');
    expect(d.findings).toHaveLength(1);
  });

  it('solo corre los checks que aplican al tipo de evento', async () => {
    const d = await new Engine([check('edit', [high], ['pre-edit'])]).evaluate(shell('ls'), ctx());
    expect(d.action).toBe('allow');
  });

  it('mide la latencia de cada decisión', async () => {
    let t = 100;
    const engine = new Engine([check('a', [])], { now: () => (t += 7) });
    const d = await engine.evaluate(shell('ls'), ctx());
    expect(d.latencyMs).toBe(7);
  });

  it('desactiva reglas por id exacto o por prefijo', async () => {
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

  it('una excepción explícita deja pasar el paquete y conserva el motivo', async () => {
    const config = ctx({
      packages: {
        ...DEFAULT_CONFIG.packages,
        allow: [{ name: 'left-pad', reason: 'Aprobado por seguridad, ticket 12' }],
      },
    });
    const d = await new Engine([check('a', [high])]).evaluate(shell('npm i left-pad'), config);
    expect(d.action).toBe('allow');
    expect(d.suppressed).toEqual([{ ...high, reason: 'Aprobado por seguridad, ticket 12' }]);
  });

  it('un check que falla o se pasa del presupuesto no bloquea y queda registrado', async () => {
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

  it('con onError deny, una falla o un timeout bloquea (falla cerrada)', async () => {
    const strict: Check = {
      id: 'pkg',
      appliesTo: ['pre-shell'],
      onError: 'deny',
      run: () => new Promise(() => {}),
    };
    const d = await new Engine([strict]).evaluate(shell('npm i x'), ctx({ timeoutMs: 20 }));
    expect(d.action).toBe('deny');
    expect(d.findings[0]).toMatchObject({ ruleId: 'engine/unverified', severity: 'high' });
    expect(d.findings[0]?.message).toContain('pkg superó 20 ms');
  });

  it('la configuración sobrescribe onError por id de check', async () => {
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

  it('rechaza ids duplicados', () => {
    expect(() => new Engine([check('a', []), check('a', [])])).toThrow(/duplicado/);
  });
});

describe('MemoryCache', () => {
  it('expira por TTL', async () => {
    let now = 0;
    const cache = new MemoryCache(() => now);
    await cache.set('k', 1, 10);
    expect(await cache.get('k')).toBe(1);
    now = 10_000;
    expect(await cache.get('k')).toBeUndefined();
  });
});
