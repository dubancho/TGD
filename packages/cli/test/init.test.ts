import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { detectIdes, init, parseInitArgs, renderInit } from '../src/commands/init.js';
import { loadConfig } from '../src/config.js';

const run = promisify(execFile);
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-init-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const read = (p: string) => readFile(join(root, p), 'utf8');
const write = async (p: string, c: string) => {
  await mkdir(join(root, p, '..'), { recursive: true });
  await writeFile(join(root, p), c);
};

/** Todos los archivos del proyecto con su contenido, para comparar dos corridas. */
async function snapshot(dir = root): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name);
    if (e.name === '.git') continue;
    if (e.isDirectory()) Object.assign(out, await snapshot(full));
    else out[relative(root, full)] = await readFile(full, 'utf8');
  }
  return out;
}

describe('vigia init (F12)', () => {
  it('deja config, constitución, plantillas, instrucciones, hooks y .gitignore', async () => {
    await write('package.json', '{"name":"demo"}');
    const r = await init({ cwd: root });
    expect(r.ides).toEqual(['copilot', 'cursor', 'claude-code']);
    expect(r.packs).toEqual(['js']);
    expect(r.files.every((f) => f.status === 'created')).toBe(true);
    const files = Object.keys(await snapshot());
    for (const f of [
      '.vigia/config.yaml',
      '.vigia/constitution.md',
      'specs/_templates/spec.md',
      'specs/_templates/plan.md',
      '.github/copilot-instructions.md',
      '.github/hooks/vigia.json',
      '.cursor/rules/vigia.mdc',
      '.cursor/hooks.json',
      'CLAUDE.md',
      '.claude/settings.json',
      '.gitignore',
    ])
      expect(files).toContain(f);
    expect(await read('.gitignore')).toContain('.vigia/log/');
    expect(await read('.cursor/hooks.json')).toContain('vigia hook cursor pre-shell');
  });

  it('la config escrita la lee loadConfig y trae los packs detectados', async () => {
    await write('pyproject.toml', '[project]\nname="x"\n');
    await init({ cwd: root });
    expect(parse(await read('.vigia/config.yaml')).packs).toEqual(['python']);
    const { config, warning } = await loadConfig(root);
    expect(warning).toBeUndefined();
    expect(config.packs).toEqual(['python']);
    expect(config.packages.minReleaseAgeHours).toBe(48);
  });

  it('correr init dos veces deja exactamente los mismos archivos (CA de F12)', async () => {
    await write('package.json', '{}');
    await init({ cwd: root });
    const first = await snapshot();
    const r = await init({ cwd: root });
    expect(r.files.every((f) => f.status === 'unchanged')).toBe(true);
    expect(await snapshot()).toEqual(first);
  });

  it('no pisa un archivo que el usuario cambió: deja .vigia-new y avisa', async () => {
    await write('CLAUDE.md', '# Mis reglas\n');
    const r = await init({ cwd: root, ides: ['claude-code'] });
    expect(await read('CLAUDE.md')).toBe('# Mis reglas\n');
    expect(await read('CLAUDE.md.vigia-new')).toContain('Vigía');
    expect(r.files.find((f) => f.path === 'CLAUDE.md')?.status).toBe('conflict');
    expect(renderInit(r)).toContain('CLAUDE.md.vigia-new');
  });

  it('conserva los hooks del usuario y no duplica los de Vigía', async () => {
    const mine = { command: './scripts/audit.sh', timeout: 5 };
    await write(
      '.cursor/hooks.json',
      JSON.stringify({ version: 1, hooks: { beforeShellExecution: [mine] } }),
    );
    await init({ cwd: root, ides: ['cursor'] });
    await init({ cwd: root, ides: ['cursor'] });
    const hooks = JSON.parse(await read('.cursor/hooks.json')).hooks;
    expect(hooks.beforeShellExecution).toContainEqual(mine);
    const vigia = hooks.beforeShellExecution.filter((e: { command: string }) =>
      e.command.includes('vigia hook'),
    );
    expect(vigia).toHaveLength(1);
    expect(hooks.beforeReadFile).toHaveLength(1);
  });

  it('conserva el resto de .claude/settings.json', async () => {
    await write('.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
    await init({ cwd: root, ides: ['claude-code'] });
    const s = JSON.parse(await read('.claude/settings.json'));
    expect(s.permissions).toEqual({ allow: ['Bash(ls)'] });
    expect(JSON.stringify(s.hooks.PreToolUse)).toContain('vigia hook claude-code pre-shell');
  });

  it('un JSON de hooks inválido no se toca', async () => {
    await write('.cursor/hooks.json', '{ roto');
    const r = await init({ cwd: root, ides: ['cursor'] });
    expect(await read('.cursor/hooks.json')).toBe('{ roto');
    expect(r.files.find((f) => f.path === '.cursor/hooks.json')?.status).toBe('skipped');
  });

  it('respeta un .gitignore existente y agrega solo lo que falta', async () => {
    await write('.gitignore', 'node_modules/\n.vigia/log/');
    await init({ cwd: root, ides: ['cursor'] });
    expect(await read('.gitignore')).toBe('node_modules/\n.vigia/log/\n# Vigía\n.vigia/cache/\n');
  });

  it('en un repo git instala el pre-commit', async () => {
    await run('git', ['init', '-q'], { cwd: root });
    const r = await init({ cwd: root, ides: ['cursor'] });
    expect(r.preCommit?.status).toBe('updated');
    expect(await read('.git/hooks/pre-commit')).toContain('vigia check');
  });
});

describe('detección de IDE y argumentos', () => {
  it('detecta por carpetas', async () => {
    await mkdir(join(root, '.cursor'));
    expect(await detectIdes(root)).toEqual(['cursor']);
  });

  it('--ide elige y valida', () => {
    expect(parseInitArgs(['--ide', 'copilot,cursor'], '/r').ides).toEqual(['copilot', 'cursor']);
    expect(parseInitArgs(['--ide=claude-code'], '/r').ides).toEqual(['claude-code']);
    expect(() => parseInitArgs(['--ide', 'vim'], '/r')).toThrow(/vim/);
  });
});
