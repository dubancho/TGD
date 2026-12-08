import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookEvent, VigiaConfig } from '@vigia/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryCache } from '../src/cache.js';
import { phaseCheck } from '../src/checks/phase.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { Engine } from '../src/engine.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-phase-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const edit = (filePath: string, config: Partial<VigiaConfig> = {}) => {
  const event: HookEvent = { ide: 'copilot', kind: 'pre-edit', cwd: root, filePath, raw: {} };
  const ctx = { config: { ...DEFAULT_CONFIG, ...config }, cache: new MemoryCache() };
  return new Engine([phaseCheck]).evaluate(event, ctx);
};

const plan = async (feature: string) => {
  await mkdir(join(root, 'specs', feature), { recursive: true });
  await writeFile(join(root, 'specs', feature, 'plan.md'), '# Plan\n');
};

describe('phase gate (F18)', () => {
  it('without a plan, blocks editing src/ and says what to do', async () => {
    const d = await edit('src/app.ts');
    expect(d.action).toBe('deny');
    expect(d.findings[0]?.ruleId).toBe('phase/no-plan');
    expect(d.agentMessage).toContain('specs/_templates/plan.md');
  });

  it("can't be bypassed with uppercase, .. or absolute paths", async () => {
    for (const path of ['SRC/app.ts', 'docs/../src/app.ts', join(root, 'src', 'app.ts')])
      expect((await edit(path)).action, path).toBe('deny');
  });

  it('with a plan, allows', async () => {
    await plan('login');
    expect((await edit('src/app.ts')).action).toBe('allow');
  });

  it("the template in specs/_templates doesn't count as a plan", async () => {
    await plan('_templates');
    expect((await edit('src/app.ts')).action).toBe('deny');
  });

  it("doesn't apply outside the protected folders", async () => {
    expect((await edit('README.md')).action).toBe('allow');
    expect((await edit('srcipt/app.ts')).action).toBe('allow');
  });

  it('the protected folders come from the configuration', async () => {
    const config = { phase: { protectedDirs: ['app', 'lib/'] } };
    expect((await edit('app/x.py', config)).action).toBe('deny');
    expect((await edit('lib/x.py', config)).action).toBe('deny');
    expect((await edit('src/x.py', config)).action).toBe('allow');
  });
});
