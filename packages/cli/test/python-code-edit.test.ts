import type { HookEvent } from '@vigia/contracts';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '@vigia/core';
import { pack as jsPack } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { describe, expect, it } from 'vitest';

/** De punta a punta: el mismo motor con los dos packs (CA13). */
const engine = new Engine([...jsPack.checks, ...pythonPack.checks]);
const ctx = () => ({ config: DEFAULT_CONFIG, cache: new MemoryCache() });
const edit = (filePath: string, content: string): HookEvent => ({
  ide: 'copilot',
  kind: 'post-edit',
  cwd: '/repo',
  filePath,
  content,
  raw: {},
});

describe('regla de SQL en Python con el motor (CA13)', () => {
  it('f-string en cursor.execute → deny con la versión parametrizada', async () => {
    const d = await engine.evaluate(
      edit(
        'app/users.py',
        'def by_id(cur, i):\n    cur.execute(f"SELECT * FROM users WHERE id = {i}")\n',
      ),
      ctx(),
    );
    expect(d.action).toBe('deny');
    expect(d.findings.map((f) => f.ruleId)).toEqual(['py/sql-concat']);
    expect(d.agentMessage).toContain(
      "cursor.execute('SELECT * FROM users WHERE id = %s', (user_id,))",
    );
  });

  it('la consulta parametrizada pasa', async () => {
    const d = await engine.evaluate(
      edit(
        'app/users.py',
        'def by_id(cur, i):\n    cur.execute("SELECT * FROM users WHERE id = %s", (i,))\n',
      ),
      ctx(),
    );
    expect(d.action).toBe('allow');
  });

  it('cada pack solo mira sus archivos', async () => {
    const js = "db.query('SELECT * FROM t WHERE id = ' + id)";
    const d = await engine.evaluate(edit('app/users.py', js), ctx());
    expect(d.action).toBe('allow');
  });
});
