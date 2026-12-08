import type { HookEvent } from '@vigia/contracts';
import { DEFAULT_CONFIG, Engine, MemoryCache } from '@vigia/core';
import { pack as jsPack } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { describe, expect, it } from 'vitest';

/** End to end: the same engine with both packs (CA13). */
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

describe('Python SQL rule with the engine (CA13)', () => {
  it('f-string in cursor.execute → deny with the parameterized version', async () => {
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

  it('the parameterized query passes', async () => {
    const d = await engine.evaluate(
      edit(
        'app/users.py',
        'def by_id(cur, i):\n    cur.execute("SELECT * FROM users WHERE id = %s", (i,))\n',
      ),
      ctx(),
    );
    expect(d.action).toBe('allow');
  });

  it('each pack only looks at its own files', async () => {
    const js = "db.query('SELECT * FROM t WHERE id = ' + id)";
    const d = await engine.evaluate(edit('app/users.py', js), ctx());
    expect(d.action).toBe('allow');
  });
});
