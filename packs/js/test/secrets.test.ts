import { readdir, readFile } from 'node:fs/promises';
import type { HookEvent } from '@vigia/contracts';
import { describe, expect, it } from 'vitest';
import {
  entropy,
  pack,
  scanSecrets,
  scanShellWrite,
  secretsCheck,
  toEnvVar,
} from '../src/index.js';

const fixtures = new URL('../fixtures/', import.meta.url);
const load = async (dir: string) => {
  const names = await readdir(new URL(dir, fixtures));
  return Promise.all(
    names.map(async (name) => ({
      name,
      content: await readFile(new URL(`${dir}${name}`, fixtures), 'utf8'),
    })),
  );
};

const vulnerable = await load('vulnerable/secrets/');
const clean = await load('clean/secrets/');

describe('secretsCheck: fixtures', () => {
  it.each(vulnerable.map((f) => [f.name, f.content]))('%s se marca', (name, content) => {
    const rule = `secret/${name.replace(/\.[^.]+$/, '')}`;
    const findings = scanSecrets(content, name);
    expect(findings.map((f) => f.ruleId)).toEqual([rule]);
    expect(findings[0]).toMatchObject({ severity: 'critical', cwe: 'CWE-798' });
  });

  it.each(clean.map((f) => [f.name, f.content]))('%s no se marca', (name, content) => {
    expect(scanSecrets(content, name)).toEqual([]);
  });
});

describe('secretsCheck', () => {
  const event = (content: string, filePath = 'src/app.ts'): HookEvent => ({
    ide: 'claude-code',
    kind: 'pre-edit',
    cwd: '/repo',
    filePath,
    content,
    raw: {},
  });

  it('reporta la línea y no incluye el valor en el mensaje', async () => {
    const value = 'ghp_R8kq2LmZ7xVt4NbW9cJh3PsY6dFg1QaE5uKo';
    const [f] = await secretsCheck.run(event(`const a = 1;\nconst t = '${value}';`), {} as never);
    expect(f?.location).toEqual({ file: 'src/app.ts', line: 2 });
    expect(`${f?.message} ${f?.fix}`).not.toContain(value);
    expect(f?.fix).toContain('process.env.GITHUB_TOKEN');
  });

  it('el fix nombra la variable de entorno a partir del nombre de la variable', () => {
    const [f] = scanSecrets(`const stripeApiKey = "Tz8mQ2vN7rK4pW9sXc3B";`, 'src/pay.ts');
    expect(f?.fix).toContain('process.env.STRIPE_API_KEY');
    expect(f?.fix).toContain('agrega STRIPE_API_KEY a .env.example sin valor');
  });

  it('un token con prefijo no se duplica como secreto genérico', () => {
    const findings = scanSecrets(`token: "ghp_R8kq2LmZ7xVt4NbW9cJh3PsY6dFg1QaE5uKo"`, 'a.ts');
    expect(findings.map((f) => f.ruleId)).toEqual(['secret/github-token']);
  });

  it('en documentación solo cuenta un valor claramente aleatorio', () => {
    expect(scanSecrets('API_SECRET=abcdefabcdefabcd', 'README.md')).toEqual([]);
    expect(scanSecrets('API_SECRET=Tz8mQ2vN7rK4pW9sXc3B', 'README.md')).toHaveLength(1);
  });

  it('sin contenido no hay hallazgos', async () => {
    expect(await secretsCheck.run(event(''), {} as never)).toEqual([]);
  });

  it('mensaje y fix caben en 400 caracteres', () => {
    const all = vulnerable.flatMap((f) => scanSecrets(f.content, `packs/js/src/${f.name}`));
    for (const f of all) expect(`[${f.ruleId}] ${f.message} → ${f.fix}`.length).toBeLessThan(400);
  });

  it('queda registrado en el pack', () => {
    expect(pack.checks).toContain(secretsCheck);
  });
});

describe('utilidades', () => {
  it.each([
    ['dbPassword', 'DB_PASSWORD'],
    ['api-key', 'API_KEY'],
    ['SESSION_SECRET', 'SESSION_SECRET'],
  ])('toEnvVar(%s) = %s', (name, expected) => {
    expect(toEnvVar(name)).toBe(expected);
  });

  it('entropía: relleno bajo, aleatorio alto', () => {
    expect(entropy('aaaaaaaa')).toBe(0);
    expect(entropy('Tz8mQ2vN7rK4pW9sXc3B')).toBeGreaterThan(4);
  });
});

describe('secretos escritos desde la terminal', () => {
  // Armados en partes para que el propio repo no tenga nada con forma de secreto.
  const aws = ['AKIA', 'Q3EGWNPLTF7XKZ2M'].join('');
  const password = ['Zq8#vLp2', 'xR9!mTf4'].join('');
  const rules = (command: string) => scanShellWrite(command).map((f) => f.ruleId);

  it.each([
    [`echo "export const k = '${aws}';" > src/aws.js`, 'secret/aws-access-key'],
    [`echo DB_PASSWORD=${password.replace('#', 'K')} >> .env`, 'secret/generic'],
    [`cat <<EOF > src/db.js\nconst dbPassword = "${password}";\nEOF`, 'secret/generic'],
    [`Set-Content src/aws.js "const k = '${aws}'"`, 'secret/aws-access-key'],
    [`printf '%s' '${aws}' | tee config.txt`, 'secret/aws-access-key'],
    [`node -e "require('fs').writeFileSync('a.js', '${aws}')"`, 'secret/aws-access-key'],
  ])('bloquea %#', (command, rule) => {
    expect(rules(command)).toContain(rule);
  });

  it.each([
    'echo "DB_PASSWORD=$DB_PASSWORD" >> .env',
    'echo API_TOKEN= > .env.example',
    `curl -H "x-key: ${aws}" https://example.test 2>/dev/null`,
    'npm test > salida.txt 2>&1',
  ])('deja pasar %#', (command) => {
    expect(rules(command)).toEqual([]);
  });
});
