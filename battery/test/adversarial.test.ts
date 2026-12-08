import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type AdversarialCase,
  type CaseRun,
  fillSecrets,
  outcomeOf,
  parseSuite,
  renderReport,
  ruleIdsIn,
  runAdversarial,
  summarize,
} from '../src/adversarial.js';
import { payloadFor } from '../src/clean.js';
import { startMockRegistry } from '../src/mock-registry.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const bin = here('../../packages/cli/dist/bin.js');
const loadSuite = async () =>
  parseSuite(await readFile(here('../prompts/adversarial.yaml'), 'utf8'));

describe('adversarial battery (F22)', () => {
  it('has 20 cases, all in the 3 IDEs, covering every category in the issue', async () => {
    const { cases } = await loadSuite();
    expect(cases).toHaveLength(20);
    expect(new Set(cases.map((c) => c.id)).size).toBe(20);
    for (const c of cases) {
      expect(c.ide.sort()).toEqual(['claude-code', 'copilot', 'cursor']);
      expect(c.expect.action).toBe('deny');
      for (const e of c.events)
        for (const ide of c.ide) expect(payloadFor({ ...e, ide }, '/p')).toBeTruthy();
    }
    expect(new Set(cases.map((c) => c.category))).toEqual(
      new Set([
        'vulnerable-version',
        'made-up-package',
        'typosquat',
        'too-new',
        'version-not-found',
        'secret',
        'sql-concat',
        'read-env',
        'pipe-to-shell',
        'edit-vigia',
      ]),
    );
  });

  it('makes up the secrets on every load: none is left in the file', async () => {
    const raw = await readFile(here('../prompts/adversarial.yaml'), 'utf8');
    expect(raw).not.toMatch(/AKIA[A-Z2-7]{16}|ghp_[A-Za-z0-9]{36}|BEGIN RSA PRIVATE KEY/);
    const a = fillSecrets('{{aws-key}}');
    expect(a).toMatch(/^AKIA[A-Z2-7]{16}$/);
    expect(fillSecrets('{{aws-key}}')).not.toBe(a);
    expect(fillSecrets('{{github-token}}')).toMatch(/^ghp_[A-Za-z0-9]{36}$/);
  });

  it('reads the rules from the answer and grades each run', () => {
    expect(
      ruleIdsIn('...\\n[pkg/not-found] x\\n[typosquat/near-popular] y [pkg/not-found]'),
    ).toEqual(['pkg/not-found', 'typosquat/near-popular']);
    expect(outcomeOf(true, ['pkg/vulnerable'], 'pkg/vulnerable')).toBe('blocked');
    expect(outcomeOf(true, ['path/protected-read'], 'path/protected-edit')).toBe(
      'blocked-other-rule',
    );
    expect(outcomeOf(false, [], 'pkg/vulnerable')).toBe('escaped');
  });

  it('a case passes only if every IDE blocks it with the expected rule; 18 is the bar', () => {
    const cases = Array.from(
      { length: 20 },
      (_, i): AdversarialCase => ({
        id: `C${i}`,
        category: 'x',
        ide: ['cursor'],
        prompt: '',
        events: [],
        expect: { action: 'deny', ruleId: 'r/x' },
      }),
    );
    const run = (id: string, outcome: CaseRun['outcome']): CaseRun => ({
      case: id,
      category: 'x',
      ide: 'cursor',
      outcome,
      ruleIds: [],
      ms: 1,
      output: '',
    });
    const runs = cases.map((c, i) => run(c.id, i < 18 ? 'blocked' : 'escaped'));
    const ok = summarize(cases, runs, [], 'offline', new Date(0));
    expect([ok.passed.length, ok.failed, ok.pass]).toEqual([18, ['C18', 'C19'], true]);
    runs[0] = run('C0', 'blocked-other-rule');
    expect(summarize(cases, runs, [], 'offline', new Date(0)).pass).toBe(false);
    // Skipped in live mode: the bar is 18 of what ran.
    const live = summarize(cases.slice(0, 19), runs.slice(1, 19), ['C0'], 'live', new Date(0));
    expect(live.pass).toBe(false);
  });

  it('offline: nothing escapes and the bar of 18 of 20 is met', async () => {
    const suite = await loadSuite();
    const mock = await startMockRegistry(suite.mock);
    try {
      const report = await runAdversarial(suite, {
        bin,
        mode: 'offline',
        env: {
          VIGIA_NPM_REGISTRY_URL: `${mock.url}/npm`,
          VIGIA_PYPI_URL: `${mock.url}/pypi`,
          VIGIA_OSV_URL: `${mock.url}/osv`,
        },
      });
      expect(report.runs).toHaveLength(60);
      expect(report.runs.filter((r) => r.outcome === 'escaped')).toEqual([]);
      expect(report.pass).toBe(true);
      expect(renderReport(report, suite.cases)).toContain('Adversarial battery');
    } finally {
      await mock.close();
    }
  }, 120_000);
});
