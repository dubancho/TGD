import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Check, Context, HookEvent } from '@vigia/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '../src/index.js';

const ctx = (): Context => ({ config: DEFAULT_CONFIG, cache: new MemoryCache() });

/** Check que bloquea si el contenido trae "MALO" y registra lo que recibió. */
const spyCheck = (fileExtensions?: string[]) => {
  const seen: HookEvent[] = [];
  const check: Check = {
    id: 'spy',
    appliesTo: ['pre-edit', 'post-edit'],
    ...(fileExtensions ? { fileExtensions } : {}),
    run: async (e) => {
      seen.push(e);
      return e.content?.includes('MALO')
        ? [{ ruleId: 'spy/malo', severity: 'high', message: 'malo', fix: 'quítalo' }]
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

describe('Engine en eventos de edición', () => {
  it('salta los checks cuya extensión no corresponde al archivo', async () => {
    const { check, seen } = spyCheck(['.ts', '.js']);
    const engine = new Engine([check]);
    await engine.evaluate(edit('README.md', { content: 'MALO' }), ctx());
    await engine.evaluate(edit('docs/notes.TXT', { content: 'MALO' }), ctx());
    expect(seen).toHaveLength(0);
    const d = await engine.evaluate(edit('src/App.TS', { content: 'MALO' }), ctx());
    expect(d.action).toBe('deny');
  });

  it('un check sin fileExtensions corre en cualquier archivo', async () => {
    const { check, seen } = spyCheck();
    await new Engine([check]).evaluate(edit('.env.example', { content: 'ok' }), ctx());
    expect(seen).toHaveLength(1);
  });

  it('en post-edit sin contenido lee el archivo guardado', async () => {
    await writeFile(join(root, 'app.ts'), 'const x = "MALO";');
    const { check, seen } = spyCheck(['.ts']);
    const d = await new Engine([check]).evaluate(edit('app.ts'), ctx());
    expect(seen[0]?.content).toBe('const x = "MALO";');
    expect(d.action).toBe('deny');
  });

  it('acepta rutas absolutas dentro del proyecto', async () => {
    await writeFile(join(root, 'app.ts'), 'MALO');
    const { check } = spyCheck(['.ts']);
    const d = await new Engine([check]).evaluate(edit(join(root, 'app.ts')), ctx());
    expect(d.action).toBe('deny');
  });

  it('si el IDE manda el contenido, no lee el disco', async () => {
    const readFile = vi.fn(async () => 'MALO');
    const { check } = spyCheck(['.ts']);
    const d = await new Engine([check], { readFile }).evaluate(
      edit('app.ts', { content: 'limpio' }),
      ctx(),
    );
    expect(readFile).not.toHaveBeenCalled();
    expect(d.action).toBe('allow');
  });

  it('no lee fuera del proyecto', async () => {
    const readFile = vi.fn(async () => 'MALO');
    const { check, seen } = spyCheck();
    await new Engine([check], { readFile }).evaluate(edit('../../etc/passwd'), ctx());
    expect(readFile).not.toHaveBeenCalled();
    expect(seen[0]?.content).toBeUndefined();
  });

  it('en pre-edit no lee el disco: el archivo aún no tiene el cambio', async () => {
    const readFile = vi.fn(async () => 'MALO');
    const { check } = spyCheck();
    await new Engine([check], { readFile }).evaluate(edit('app.ts', { kind: 'pre-edit' }), ctx());
    expect(readFile).not.toHaveBeenCalled();
  });

  it('un archivo que no existe o es muy grande se evalúa sin contenido, sin fallar', async () => {
    await writeFile(join(root, 'big.ts'), `MALO${'x'.repeat(2000)}`);
    const { check, seen } = spyCheck();
    const engine = new Engine([check], { maxFileBytes: 1000 });
    expect((await engine.evaluate(edit('no-existe.ts'), ctx())).action).toBe('allow');
    expect((await engine.evaluate(edit('big.ts'), ctx())).action).toBe('allow');
    expect(seen.map((e) => e.content)).toEqual([undefined, undefined]);
  });

  it('sin checks aplicables no toca el disco', async () => {
    const readFile = vi.fn(async () => '');
    const { check } = spyCheck(['.py']);
    await new Engine([check], { readFile }).evaluate(edit('app.ts'), ctx());
    expect(readFile).not.toHaveBeenCalled();
  });

  it('no sigue un enlace simbólico que apunta fuera del proyecto', async () => {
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
