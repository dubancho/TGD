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

describe('reglas JS/TS: fixtures', () => {
  it('hay un fixture vulnerable y uno limpio por regla', () => {
    const ids = JS_RULES.map((r) => r.id).sort();
    expect(vulnerable.map((f) => f.rule).sort()).toEqual(ids);
    expect(clean.map((f) => f.rule).sort()).toEqual(ids);
  });

  it.each(vulnerable.map((f) => [f.rule, f]))('%s: marca cada caso positivo', (_, f) => {
    const expected = marked(f.content);
    expect(expected.length).toBeGreaterThanOrEqual(3);
    const findings = scanCode(f.content, f.name);
    expect(findings.map((x) => x.ruleId)).toEqual(expected.map(() => f.rule));
    expect(findings.map((x) => x.location?.line)).toEqual(expected);
    const rule = JS_RULES.find((r) => r.id === f.rule);
    for (const x of findings) expect(x.cwe).toBe(rule?.cwe);
  });

  it.each(clean.map((f) => [f.rule, f]))('%s: no marca los casos limpios', (_, f) => {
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

  it('corre al editar y bloquea', async () => {
    const [f] = await codeCheck.run(
      event("db.query('SELECT * FROM t WHERE id = ' + id)", 'src/a.ts'),
      {} as never,
    );
    expect(f).toMatchObject({ ruleId: 'js/sql-concat', severity: 'high', cwe: 'CWE-89' });
    expect(f?.location).toEqual({ file: 'src/a.ts', line: 1 });
    expect(codeCheck.appliesTo).toEqual(['pre-edit', 'post-edit']);
  });

  it.each(['README.md', 'app.py', 'types.d.ts', 'styles.css'])('ignora %s', async (file) => {
    expect(await codeCheck.run(event('eval(x)', file), {} as never)).toEqual([]);
  });

  it('un archivo a medio escribir no rompe el check', async () => {
    await expect(codeCheck.run(event('function (', 'src/a.ts'), {} as never)).resolves.toEqual([]);
  });

  it('remote-code tiene prioridad: no repite eval en la misma línea', () => {
    const findings = scanCode('eval(await (await fetch(u)).text())', 'a.mjs');
    expect(findings.map((f) => f.ruleId)).toEqual(['js/remote-code']);
  });

  it('cada mensaje con su fix cabe en 400 caracteres', () => {
    const all = vulnerable.flatMap((f) => scanCode(f.content, `packages/api/src/${f.name}`));
    expect(all.length).toBeGreaterThanOrEqual(JS_RULES.length * 3);
    for (const f of all) expect(`[${f.ruleId}] ${f.message} → ${f.fix}`.length).toBeLessThan(400);
  });

  it('queda registrado en el pack', () => {
    expect(pack.checks).toContain(codeCheck);
  });
});

describe('js/sql-concat con la consulta en una variable', () => {
  const hits = (code: string) =>
    scanCode(code, 'q.js').filter((f) => f.ruleId === 'js/sql-concat').length;

  it.each([
    `const sql = "SELECT * FROM users WHERE id = '" + id + "'"; db.query(sql);`,
    // biome-ignore lint/suspicious/noTemplateCurlyInString: el código de ejemplo lleva una plantilla literal
    'const sql = `SELECT * FROM users WHERE id = ${id}`; db.query(sql);',
    "let sql = 'SELECT * FROM users WHERE id = '; sql += id; db.query(sql);",
    "const base = 'SELECT * FROM users WHERE id = '; db.query(base + id);",
    "let q; q = 'DELETE FROM t WHERE id = ' + id; db.execute(q);",
  ])('bloquea %s', (code) => {
    expect(hits(code)).toBe(1);
  });

  it.each([
    "const sql = 'SELECT * FROM users WHERE id = $1'; db.query(sql, [id]);",
    "let sql = 'SELECT * FROM users'; sql += ' WHERE id = ?'; db.query(sql, [id]);",
    "const sql = 'SELECT * FROM t WHERE id = ' + id; function f(sql) { return db.query(sql); }",
    "const msg = 'Hola ' + name; db.query(msg);",
  ])('deja pasar %s', (code) => {
    expect(hits(code)).toBe(0);
  });
});
