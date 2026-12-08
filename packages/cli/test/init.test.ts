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

/** Every project file with its content, to compare two runs. */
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
  it('writes config, constitution, templates, instructions, hooks and .gitignore', async () => {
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

  it('loadConfig reads the written config and it has the detected packs', async () => {
    await write('pyproject.toml', '[project]\nname="x"\n');
    await init({ cwd: root });
    expect(parse(await read('.vigia/config.yaml')).packs).toEqual(['python']);
    const { config, warning } = await loadConfig(root);
    expect(warning).toBeUndefined();
    expect(config.packs).toEqual(['python']);
    expect(config.packages.minReleaseAgeHours).toBe(48);
  });

  it('running init twice leaves exactly the same files (F12 criterion)', async () => {
    await write('package.json', '{}');
    await init({ cwd: root });
    const first = await snapshot();
    const r = await init({ cwd: root });
    expect(r.files.every((f) => f.status === 'unchanged')).toBe(true);
    expect(await snapshot()).toEqual(first);
  });

  it("doesn't overwrite a file the user changed: writes .vigia-new and warns", async () => {
    await write('CLAUDE.md', '# My rules\n');
    const r = await init({ cwd: root, ides: ['claude-code'] });
    expect(await read('CLAUDE.md')).toBe('# My rules\n');
    expect(await read('CLAUDE.md.vigia-new')).toContain('Vigía');
    expect(r.files.find((f) => f.path === 'CLAUDE.md')?.status).toBe('conflict');
    expect(renderInit(r)).toContain('CLAUDE.md.vigia-new');
  });

  it("keeps the user's hooks and doesn't duplicate Vigía's", async () => {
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

  it('keeps the rest of .claude/settings.json', async () => {
    await write('.claude/settings.json', JSON.stringify({ permissions: { allow: ['Bash(ls)'] } }));
    await init({ cwd: root, ides: ['claude-code'] });
    const s = JSON.parse(await read('.claude/settings.json'));
    expect(s.permissions).toEqual({ allow: ['Bash(ls)'] });
    expect(JSON.stringify(s.hooks.PreToolUse)).toContain('vigia hook claude-code pre-shell');
  });

  it("an invalid hooks JSON isn't touched", async () => {
    await write('.cursor/hooks.json', '{ roto');
    const r = await init({ cwd: root, ides: ['cursor'] });
    expect(await read('.cursor/hooks.json')).toBe('{ roto');
    expect(r.files.find((f) => f.path === '.cursor/hooks.json')?.status).toBe('skipped');
  });

  it("respects an existing .gitignore and only adds what's missing", async () => {
    await write('.gitignore', 'node_modules/\n.vigia/log/');
    await init({ cwd: root, ides: ['cursor'] });
    expect(await read('.gitignore')).toBe('node_modules/\n.vigia/log/\n# Vigía\n.vigia/cache/\n');
  });

  it('in a git repo it installs the pre-commit hook', async () => {
    await run('git', ['init', '-q'], { cwd: root });
    const r = await init({ cwd: root, ides: ['cursor'] });
    expect(r.preCommit?.status).toBe('updated');
    expect(await read('.git/hooks/pre-commit')).toContain('vigia check');
  });
});

describe('IDE detection and arguments', () => {
  it('detects by folders', async () => {
    await mkdir(join(root, '.cursor'));
    expect(await detectIdes(root)).toEqual(['cursor']);
  });

  it('--ide picks and validates', () => {
    expect(parseInitArgs(['--ide', 'copilot,cursor'], '/r').ides).toEqual(['copilot', 'cursor']);
    expect(parseInitArgs(['--ide=claude-code'], '/r').ides).toEqual(['claude-code']);
    expect(() => parseInitArgs(['--ide', 'vim'], '/r')).toThrow(/vim/);
  });
});
