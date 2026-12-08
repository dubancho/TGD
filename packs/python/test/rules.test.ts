import { readFile } from 'node:fs/promises';
import type { HookEvent } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import { pack, pythonCodeCheck, SQL_CONCAT_RULE, scanPython } from '../src/index.js';

const fixture = (kind: 'vulnerable' | 'clean') =>
  readFile(new URL(`../fixtures/${kind}/rules/sql-concat.py`, import.meta.url), 'utf8');
const marked = (content: string) =>
  content.split('\n').flatMap((line, i) => (line.includes('# ✗') ? [i + 1] : []));

describe('py/sql-concat', () => {
  it('flags f-strings, %, + and .format inside execute', async () => {
    const content = await fixture('vulnerable');
    const expected = marked(content);
    expect(expected.length).toBeGreaterThanOrEqual(3);
    const findings = await scanPython(content, 'app/db.py');
    expect(findings.map((f) => f.location?.line)).toEqual(expected);
    for (const f of findings)
      expect(f).toMatchObject({ ruleId: 'py/sql-concat', severity: 'high', cwe: 'CWE-89' });
  });

  it('parameterized queries pass', async () => {
    expect(await scanPython(await fixture('clean'), 'app/db.py')).toEqual([]);
  });

  it.each([
    ['f-string', 'cur.execute(f"SELECT * FROM t WHERE id = {i}")', 1],
    ['concatenation', 'cur.execute("SELECT * FROM t WHERE id = " + str(i))', 1],
    ['%', 'cur.execute("SELECT * FROM t WHERE id = %s" % i)', 1],
    ['params with %s', 'cur.execute("SELECT * FROM t WHERE id = %s", (i,))', 0],
    ['params with ?', 'cur.execute("SELECT * FROM t WHERE id = ?", [i])', 0],
    ['Django raw with params', 'User.objects.raw("SELECT * FROM u WHERE id = %s", [i])', 0],
    ['Django raw with f-string', 'User.objects.raw(f"SELECT * FROM u WHERE id = {i}")', 1],
  ])('%s', async (_, code, count) => {
    expect(await scanPython(code, 'a.py')).toHaveLength(count);
  });

  it("a half-written file doesn't break the check", async () => {
    await expect(scanPython('def f(:\n  cur.execute(', 'a.py')).resolves.toEqual([]);
  });

  it('message and fix fit in 400 characters, and the fix has the safe version', () => {
    const line = `[${SQL_CONCAT_RULE.ruleId}] ${SQL_CONCAT_RULE.message} (app/models/user.py:120) → ${SQL_CONCAT_RULE.fix}`;
    expect(line.length).toBeLessThan(400);
    expect(SQL_CONCAT_RULE.fix).toContain(
      "cursor.execute('SELECT * FROM users WHERE id = %s', (user_id,))",
    );
  });
});

describe('pythonCodeCheck', () => {
  const event = (filePath: string, content: string): HookEvent => ({
    ide: 'cursor',
    kind: 'post-edit',
    cwd: '/repo',
    filePath,
    content,
    raw: {},
  });

  it('only handles .py and is registered in the pack', async () => {
    const code = 'cur.execute(f"SELECT * FROM t WHERE id = {i}")';
    expect(await pythonCodeCheck.run(event('app.py', code), {} as never)).toHaveLength(1);
    expect(await pythonCodeCheck.run(event('app.ts', code), {} as never)).toEqual([]);
    expect(pythonCodeCheck.fileExtensions).toEqual(['.py']);
    expect(pack.checks).toContain(pythonCodeCheck);
  });
});

describe('py/sql-concat with the query in a variable', () => {
  const hits = async (code: string) => (await scanPython(code, 'q.py')).length;

  it.each([
    'q = f"SELECT * FROM users WHERE id = {uid}"\ncur.execute(q)',
    'def f(cur, uid):\n    q = "SELECT * FROM users WHERE id = " + uid\n    cur.execute(q)',
    'q = "SELECT * FROM users WHERE id = "\nq += uid\ncur.execute(q)',
    'q = "SELECT * FROM users WHERE id = %s"\ncur.execute(q % uid)',
    'q = "SELECT * FROM users WHERE id = {}"\ncur.execute(q.format(uid))',
  ])('blocks %j', async (code) => {
    expect(await hits(code)).toBe(1);
  });

  it.each([
    'q = "SELECT * FROM users WHERE id = %s"\ncur.execute(q, (uid,))',
    'q = "SELECT * FROM users"\nq += " WHERE id = ?"\ncur.execute(q, (uid,))',
    'q = "SELECT * FROM t WHERE id = " + uid\ndef f(cur, q):\n    cur.execute(q)',
  ])('lets %j through', async (code) => {
    expect(await hits(code)).toBe(0);
  });
});
