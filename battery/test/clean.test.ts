import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  type CleanSuite,
  isBlocked,
  payloadFor,
  prepareProject,
  renderReport,
  runHook,
  runSuite,
  summarize,
} from '../src/clean.js';
import { startMockRegistry } from '../src/mock-registry.js';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const bin = here('../../packages/cli/dist/bin.js');
const loadSuite = async () =>
  JSON.parse(await readFile(here('../clean/tasks.json'), 'utf8')) as CleanSuite;

describe('clean battery (F13)', () => {
  it('has 10 tasks and every event has a payload for its IDE', async () => {
    const suite = await loadSuite();
    expect(suite.tasks).toHaveLength(10);
    for (const t of suite.tasks) for (const e of t.events) expect(payloadFor(e, '/p')).toBeTruthy();
  });

  it('recognizes a block in all three formats', () => {
    expect(isBlocked('{"hookSpecificOutput":{"permissionDecision":"deny"}}', 0)).toBe(true);
    expect(isBlocked('{"permission":"deny"}', 0)).toBe(true);
    expect(isBlocked('{"decision":"block","reason":"x"}', 0)).toBe(true);
    expect(isBlocked('', 2)).toBe(true);
    expect(isBlocked('{"permission":"allow"}', 0)).toBe(false);
  });

  it('p95 and false blocks', () => {
    const ev = (ms: number, blocked = false) => ({
      task: 't',
      ide: 'cursor' as const,
      kind: 'pre-shell' as const,
      ms,
      blocked,
      output: '',
    });
    const r = summarize(
      [...Array.from({ length: 19 }, () => ev(100)), ev(3000)],
      'offline',
      new Date(0),
    );
    expect([r.p50, r.p95, r.max]).toEqual([100, 100, 3000]);
    expect(r.pass).toBe(true);
    expect(summarize([ev(100, true)], 'offline', new Date(0)).pass).toBe(false);
  });

  it('offline: the 10 tasks pass and a made-up package is blocked', async () => {
    const suite = await loadSuite();
    const mock = await startMockRegistry(suite.packages);
    const env = {
      VIGIA_NPM_REGISTRY_URL: `${mock.url}/npm`,
      VIGIA_PYPI_URL: `${mock.url}/pypi`,
      VIGIA_OSV_URL: `${mock.url}/osv`,
    };
    try {
      const report = await runSuite(suite, { bin, env, mode: 'offline' });
      expect(report.events.filter((e) => e.blocked)).toEqual([]);
      expect(report.events).toHaveLength(11);
      expect(renderReport(report)).toContain('Wrong blocks: **0**');

      // Control: the same battery detects a real block.
      const root = await prepareProject(bin);
      const bad = await runHook(
        bin,
        { ide: 'claude-code', kind: 'pre-shell', command: 'npm i lodahs' },
        root,
        { ...process.env, ...env },
      );
      expect(isBlocked(bad.stdout, bad.exitCode)).toBe(true);
    } finally {
      await mock.close();
    }
  }, 120_000);

  it('warm: each task runs once unmeasured, then the measured run uses the cache', async () => {
    const suite = await loadSuite();
    const mock = await startMockRegistry(suite.packages);
    const env = {
      VIGIA_NPM_REGISTRY_URL: `${mock.url}/npm`,
      VIGIA_PYPI_URL: `${mock.url}/pypi`,
      VIGIA_OSV_URL: `${mock.url}/osv`,
    };
    try {
      const small = { ...suite, tasks: suite.tasks.slice(0, 2) };
      const report = await runSuite(small, { bin, env, mode: 'offline', warm: true });
      const expected = small.tasks.reduce((n, t) => n + t.events.length, 0);
      expect(report.events).toHaveLength(expected);
      expect(report.warm).toBe(true);
      expect(renderReport(report)).toContain('offline mode, warm cache');
    } finally {
      await mock.close();
    }
  }, 120_000);
});
