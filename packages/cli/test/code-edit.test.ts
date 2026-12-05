import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookEvent } from '@vigia/contracts';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '@vigia/core';
import { pack } from '@vigia/pack-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** De punta a punta: motor + checks del pack js, como los arma la CLI (F36). */
const engine = new Engine(pack.checks);
const ctx = () => ({ config: DEFAULT_CONFIG, cache: new MemoryCache() });

const VULNERABLE = `import { db } from './db';
export const byId = (id: string) => db.query('SELECT * FROM users WHERE id = ' + id);
`;
const SAFE = `import { db } from './db';
export const byId = (id: string) => db.query('SELECT * FROM users WHERE id = $1', [id]);
`;

let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-e2e-'));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const event = (kind: HookEvent['kind'], filePath: string, content?: string): HookEvent => ({
  ide: 'claude-code',
  kind,
  cwd: root,
  filePath,
  ...(content === undefined ? {} : { content }),
  raw: {},
});

describe('check posterior a la edición (CA4)', () => {
  it('SQL concatenado: el hallazgo vuelve al agente con la versión segura', async () => {
    const d = await engine.evaluate(event('post-edit', 'src/users.ts', VULNERABLE), ctx());
    expect(d.action).toBe('deny');
    expect(d.findings).toMatchObject([
      { ruleId: 'js/sql-concat', cwe: 'CWE-89', location: { file: 'src/users.ts', line: 2 } },
    ]);
    expect(d.agentMessage).toContain('[js/sql-concat]');
    expect(d.agentMessage).toContain("db.query('SELECT * FROM users WHERE id = $1', [id])");
  });

  it('la versión parametrizada pasa', async () => {
    const d = await engine.evaluate(event('post-edit', 'src/users.ts', SAFE), ctx());
    expect(d.action).toBe('allow');
    expect(d.agentMessage).toBe('');
  });

  it('también en pre-edit cuando el IDE manda el contenido nuevo', async () => {
    const d = await engine.evaluate(event('pre-edit', 'src/users.ts', VULNERABLE), ctx());
    expect(d.action).toBe('deny');
  });

  it('en post-edit sin contenido lee el archivo guardado (el IDE solo manda el diff)', async () => {
    await writeFile(join(root, 'users.ts'), VULNERABLE);
    expect((await engine.evaluate(event('post-edit', 'users.ts'), ctx())).action).toBe('deny');
    await writeFile(join(root, 'users.ts'), SAFE);
    expect((await engine.evaluate(event('post-edit', 'users.ts'), ctx())).action).toBe('allow');
  });

  it('un archivo que no es del pack no pasa por las reglas JS', async () => {
    const d = await engine.evaluate(event('post-edit', 'scripts/seed.py', VULNERABLE), ctx());
    expect(d.findings.filter((f) => f.ruleId.startsWith('js/'))).toEqual([]);
  });

  it('un archivo grande queda dentro del presupuesto', async () => {
    const big = await readFile(
      new URL('../../core/src/data/popular-npm.ts', import.meta.url),
      'utf8',
    );
    const d = await engine.evaluate(event('post-edit', 'src/big.ts', big + VULNERABLE), ctx());
    expect(d.action).toBe('deny');
    expect(d.latencyMs).toBeLessThan(DEFAULT_CONFIG.timeoutMs / 4);
  });
});
