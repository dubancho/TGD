import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Check, Context, HookEvent } from '@vigia/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '../src/index.js';

const ctx = (): Context => ({ config: DEFAULT_CONFIG, cache: new MemoryCache() });

/** Check that blocks if the content has "MALO" and records what it received. */
const spyCheck = (fileExtensions?: string[]) => {
  const seen: HookEvent[] = [];
  const check: Check = {
    id: 'spy',
    appliesTo: ['pre-edit', 'post-edit'],
    ...(fileExtensions ? { fileExtensions } : {}),
    run: async (e) => {
      seen.push(e);
      return e.content?.includes('MALO')
        ? [{ ruleId: 'spy/malo', severity: 'high', message: 'bad', fix: 'remove it' }]
        : [];
    },
  };
  return { check, seen };
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-edit-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const edit = (filePath: string, extra: Partial<HookEvent> = {}): HookEvent => ({
  ide: 'cursor',
  kind: 'post-edit',
  cwd: root,
  filePath,
  raw: {},
  ...extra,
});

describe('Engine on edit events', () => {
  it("skips checks whose extension doesn't match the file", async () => {
    const { check, seen } = spyCheck(['.ts', '.js']);
    const engine = new Engine([check]);
    await engine.evaluate(edit('README.md', { content: 'MALO' }), ctx());
    await engine.evaluate(edit('docs/notes.TXT', { content: 'MALO' }), ctx());
    expect(seen).toHaveLength(0);
    const d = await engine.evaluate(edit('src/App.TS', { content: 'MALO' }), ctx());
    expect(d.action).toBe('deny');
  });

  it('a check without fileExtensions runs on any file', async () => {
    const { check, seen } = spyCheck();
    await new Engine([check]).evaluate(edit('.env.example', { content: 'ok' }), ctx());
    expect(seen).toHaveLength(1);
  });

  it('on post-edit without content it reads the saved file', async () => {
    await writeFile(join(root, 'app.ts'), 'const x = "MALO";');
    const { check, seen } = spyCheck(['.ts']);
    const d = await new Engine([check]).evaluate(edit('app.ts'), ctx());
    expect(seen[0]?.content).toBe('const x = "MALO";');
    expect(d.action).toBe('deny');
  });

  it('accepts absolute paths inside the project', async () => {
    await writeFile(join(root, 'app.ts'), 'MALO');
    const { check } = spyCheck(['.ts']);
    const d = await new Engine([check]).evaluate(edit(join(root, 'app.ts')), ctx());
    expect(d.action).toBe('deny');
  });

  it("if the IDE sends the content, it doesn't read the disk", async () => {
    const readFile = vi.fn(async () => 'MALO');
    const { check } = spyCheck(['.ts']);
    const d = await new Engine([check], { readFile }).evaluate(
      edit('app.ts', { content: 'limpio' }),
      ctx(),
    );
    expect(readFile).not.toHaveBeenCalled();
    expect(d.action).toBe('allow');
  });

  it("doesn't read outside the project", async () => {
    const readFile = vi.fn(async () => 'MALO');
    const { check, seen } = spyCheck();
    await new Engine([check], { readFile }).evaluate(edit('../../etc/passwd'), ctx());
    expect(readFile).not.toHaveBeenCalled();
    expect(seen[0]?.content).toBeUndefined();
  });

  it("on pre-edit it doesn't read the disk: the file doesn't have the change yet", async () => {
    const readFile = vi.fn(async () => 'MALO');
    const { check } = spyCheck();
    await new Engine([check], { readFile }).evaluate(edit('app.ts', { kind: 'pre-edit' }), ctx());
    expect(readFile).not.toHaveBeenCalled();
  });

  it('a missing or very large file is evaluated without content, without failing', async () => {
    await writeFile(join(root, 'big.ts'), `MALO${'x'.repeat(2000)}`);
    const { check, seen } = spyCheck();
    const engine = new Engine([check], { maxFileBytes: 1000 });
    expect((await engine.evaluate(edit('no-existe.ts'), ctx())).action).toBe('allow');
    expect((await engine.evaluate(edit('big.ts'), ctx())).action).toBe('allow');
    expect(seen.map((e) => e.content)).toEqual([undefined, undefined]);
  });

  it("without applicable checks it doesn't touch the disk", async () => {
    const readFile = vi.fn(async () => '');
    const { check } = spyCheck(['.py']);
    await new Engine([check], { readFile }).evaluate(edit('app.ts'), ctx());
    expect(readFile).not.toHaveBeenCalled();
  });

  it("doesn't follow a symbolic link that points outside the project", async () => {
    const outside = await mkdtemp(join(tmpdir(), 'vigia-fuera-'));
    try {
      await writeFile(join(outside, 'secreto.ts'), 'MALO');
      await symlink(join(outside, 'secreto.ts'), join(root, 'enlace.ts'));
      const { check, seen } = spyCheck();
      const d = await new Engine([check]).evaluate(edit('enlace.ts'), ctx());
      expect(d.action).toBe('allow');
      expect(seen[0]?.content).toBeUndefined();
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
