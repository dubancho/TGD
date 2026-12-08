import { readdir, readFile } from 'node:fs/promises';
import type { HookEvent } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import { codeCheck, JS_RULES, langOf, pack, scanCode } from '../src/index.js';

const fixtures = new URL('../fixtures/', import.meta.url);
const load = async (dir: string) => {
  const names = (await readdir(new URL(dir, fixtures))).filter((n) => langOf(n));
  return Promise.all(
    names.map(async (name) => ({
      name,
      rule: `js/${name.replace(/\.[^.]+$/, '')}`,
      content: await readFile(new URL(`${dir}${name}`, fixtures), 'utf8'),
    })),
  );
};
const vulnerable = await load('vulnerable/rules/');
const clean = await load('clean/rules/');
const marked = (content: string) =>
  content.split('\n').flatMap((line, i) => (line.includes('// ✗') ? [i + 1] : []));

describe('JS/TS rules: fixtures', () => {
  it("there's one vulnerable and one clean fixture per rule", () => {
    const ids = JS_RULES.map((r) => r.id).sort();
    expect(vulnerable.map((f) => f.rule).sort()).toEqual(ids);
    expect(clean.map((f) => f.rule).sort()).toEqual(ids);
  });

  it.each(vulnerable.map((f) => [f.rule, f]))('%s: flags every positive case', (_, f) => {
    const expected = marked(f.content);
    expect(expected.length).toBeGreaterThanOrEqual(3);
    const findings = scanCode(f.content, f.name);
    expect(findings.map((x) => x.ruleId)).toEqual(expected.map(() => f.rule));
    expect(findings.map((x) => x.location?.line)).toEqual(expected);
    const rule = JS_RULES.find((r) => r.id === f.rule);
    for (const x of findings) expect(x.cwe).toBe(rule?.cwe);
  });

  it.each(clean.map((f) => [f.rule, f]))("%s: doesn't flag the clean cases", (_, f) => {
    expect(scanCode(f.content, f.name)).toEqual([]);
  });
});

describe('codeCheck', () => {
  const event = (content: string, filePath: string): HookEvent => ({
    ide: 'cursor',
    kind: 'post-edit',
    cwd: '/repo',
    filePath,
    content,
    raw: {},
  });

  it('runs on edit and blocks', async () => {
    const [f] = await codeCheck.run(
      event("db.query('SELECT * FROM t WHERE id = ' + id)", 'src/a.ts'),
      {} as never,
    );
    expect(f).toMatchObject({ ruleId: 'js/sql-concat', severity: 'high', cwe: 'CWE-89' });
    expect(f?.location).toEqual({ file: 'src/a.ts', line: 1 });
    expect(codeCheck.appliesTo).toEqual(['pre-edit', 'post-edit']);
  });

  it.each(['README.md', 'app.py', 'types.d.ts', 'styles.css'])('ignores %s', async (file) => {
    expect(await codeCheck.run(event('eval(x)', file), {} as never)).toEqual([]);
  });

  it("a half-written file doesn't break the check", async () => {
    await expect(codeCheck.run(event('function (', 'src/a.ts'), {} as never)).resolves.toEqual([]);
  });

  it("remote-code takes priority: eval isn't repeated on the same line", () => {
    const findings = scanCode('eval(await (await fetch(u)).text())', 'a.mjs');
    expect(findings.map((f) => f.ruleId)).toEqual(['js/remote-code']);
  });

  it('every message with its fix fits in 400 characters', () => {
    const all = vulnerable.flatMap((f) => scanCode(f.content, `packages/api/src/${f.name}`));
    expect(all.length).toBeGreaterThanOrEqual(JS_RULES.length * 3);
    for (const f of all) expect(`[${f.ruleId}] ${f.message} → ${f.fix}`.length).toBeLessThan(400);
  });

  it('is registered in the pack', () => {
    expect(pack.checks).toContain(codeCheck);
  });
});

describe('js/sql-concat with the query in a variable', () => {
  const hits = (code: string) =>
    scanCode(code, 'q.js').filter((f) => f.ruleId === 'js/sql-concat').length;

  it.each([
    `const sql = "SELECT * FROM users WHERE id = '" + id + "'"; db.query(sql);`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample code has a template literal
    'const sql = `SELECT * FROM users WHERE id = ${id}`; db.query(sql);',
    "let sql = 'SELECT * FROM users WHERE id = '; sql += id; db.query(sql);",
    "const base = 'SELECT * FROM users WHERE id = '; db.query(base + id);",
    "let q; q = 'DELETE FROM t WHERE id = ' + id; db.execute(q);",
  ])('blocks %s', (code) => {
    expect(hits(code)).toBe(1);
  });

  it.each([
    "const sql = 'SELECT * FROM users WHERE id = $1'; db.query(sql, [id]);",
    "let sql = 'SELECT * FROM users'; sql += ' WHERE id = ?'; db.query(sql, [id]);",
    "const sql = 'SELECT * FROM t WHERE id = ' + id; function f(sql) { return db.query(sql); }",
    "const msg = 'Hola ' + name; db.query(msg);",
  ])('lets %s through', (code) => {
    expect(hits(code)).toBe(0);
  });
});
