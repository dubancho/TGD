import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type CheckResult,
  check,
  installHook,
  parseCheckArgs,
  renderAnnotations,
  renderCheck,
} from '../src/commands/check.js';

const run = promisify(execFile);
const git = (cwd: string, ...args: string[]) => run('git', args, { cwd });

/** Test AWS key with a real format, generated here (not the one from the docs). */
const fakeAwsKey = () =>
  `AKIA${Array.from({ length: 16 }, () => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[Math.floor(Math.random() * 32)]).join('')}`;

let repo: string;
beforeEach(async () => {
  repo = await mkdtemp(join(tmpdir(), 'vigia-check-'));
  await git(repo, 'init', '-q', '-b', 'main');
  await git(repo, 'config', 'user.email', 'test@example.com');
  await git(repo, 'config', 'user.name', 'Test');
  await git(repo, 'config', 'commit.gpgsign', 'false');
});
afterEach(async () => {
  await rm(repo, { recursive: true, force: true });
});

const stage = async (file: string, content: string) => {
  await writeFile(join(repo, file), content);
  await git(repo, 'add', file);
};

describe("vigia check on what's staged (CA7)", () => {
  it('a staged AWS key blocks the commit', async () => {
    await stage('config.ts', `export const key = '${fakeAwsKey()}';\n`);
    const r = await check({ cwd: repo });
    expect(r.blocked).toBe(true);
    expect(r.findings.some((f) => f.ruleId.startsWith('secret/'))).toBe(true);
    const text = renderCheck(r);
    expect(text).toMatch(/^config\.ts:1 \[secret\//);
    expect(text).toContain('blocking finding');
  });

  it('a clean file passes', async () => {
    await stage('ok.ts', 'export const sum = (a: number, b: number) => a + b;\n');
    const r = await check({ cwd: repo });
    expect(r).toMatchObject({ files: 1, blocked: false, findings: [] });
    expect(renderCheck(r)).toContain('nothing blocked');
  });

  it('checks the staged content, not the one on disk', async () => {
    await stage('config.ts', `export const key = '${fakeAwsKey()}';\n`);
    await writeFile(join(repo, 'config.ts'), 'export const key = process.env.KEY;\n');
    expect((await check({ cwd: repo })).blocked).toBe(true);
  });

  it('concatenated SQL in TS and Python also blocks', async () => {
    await stage(
      'q.ts',
      "export const q = (id: string) => db.query('SELECT * FROM u WHERE id = ' + id);\n",
    );
    await stage('q.py', 'def q(cur, id):\n    cur.execute(f"SELECT * FROM u WHERE id = {id}")\n');
    const r = await check({ cwd: repo });
    expect(r.blocked).toBe(true);
    expect(new Set(r.findings.map((f) => f.file))).toEqual(new Set(['q.ts', 'q.py']));
  });

  it('ignores binaries and deleted files', async () => {
    await writeFile(join(repo, 'img.bin'), Buffer.from([0, 1, 2, 3]));
    await git(repo, 'add', 'img.bin');
    const r = await check({ cwd: repo });
    expect(r.findings).toEqual([]);
  });
});

describe('vigia check --ci (F31)', () => {
  it('compares the branch against the base, not the stage', async () => {
    await stage('a.ts', 'export const a = 1;\n');
    await git(repo, 'commit', '-qm', 'base');
    await git(repo, 'checkout', '-qb', 'feat');
    await stage('b.ts', `export const key = '${fakeAwsKey()}';\n`);
    await git(repo, 'commit', '-qm', 'key');
    const r = await check({ cwd: repo, ci: { base: 'main' } });
    expect(r).toMatchObject({ files: 1, blocked: true });
    expect(r.findings[0]?.file).toBe('b.ts');
  });

  it('reads the configuration from the base, so a PR cannot switch off its own check', async () => {
    await stage('a.ts', 'export const a = 1;\n');
    await git(repo, 'commit', '-qm', 'base');
    await git(repo, 'checkout', '-qb', 'feat');
    await mkdir(join(repo, '.vigia'));
    await stage('.vigia/config.yaml', 'rules:\n  disabled: [secret/aws-access-key]\n');
    await stage('b.ts', `export const key = '${fakeAwsKey()}';\n`);
    await git(repo, 'commit', '-qm', 'key and config');
    const r = await check({ cwd: repo, ci: { base: 'main' } });
    expect(r.blocked).toBe(true);
    expect(r.findings.map((f) => f.ruleId)).toContain('secret/aws-access-key');
  });

  it("uses the base's configuration when it has one", async () => {
    await mkdir(join(repo, '.vigia'));
    await stage('.vigia/config.yaml', 'rules:\n  disabled: [secret/aws-access-key]\n');
    await git(repo, 'commit', '-qm', 'base with config');
    await git(repo, 'checkout', '-qb', 'feat');
    await stage('b.ts', `export const key = '${fakeAwsKey()}';\n`);
    await git(repo, 'commit', '-qm', 'key');
    const r = await check({ cwd: repo, ci: { base: 'main' } });
    expect(r.findings.map((f) => f.ruleId)).not.toContain('secret/aws-access-key');
  });

  it('annotates the line of each finding: error if it blocks, warning if not', async () => {
    await stage('a.ts', 'export const a = 1;\n');
    await git(repo, 'commit', '-qm', 'base');
    await git(repo, 'checkout', '-qb', 'feat');
    await stage('b.ts', `// config\nexport const key = '${fakeAwsKey()}';\n`);
    await git(repo, 'commit', '-qm', 'key');
    const text = renderAnnotations(await check({ cwd: repo, ci: { base: 'main' } }));
    expect(text).toMatch(/^::error file=b\.ts,line=2,title=Vigía secret\/[^:]+::\[secret\//);
  });

  it('escapes what would break the workflow command', () => {
    const result: CheckResult = {
      files: 1,
      blocked: false,
      findings: [
        {
          ruleId: 'x/rule',
          severity: 'medium',
          message: '100% bad\nsecond line',
          fix: 'Do it',
          file: 'dir,with:odd.ts',
          location: { file: 'dir,with:odd.ts', line: 7 },
        },
      ],
    };
    expect(renderAnnotations(result)).toBe(
      '::warning file=dir%2Cwith%3Aodd.ts,line=7,title=Vigía x/rule (medium)::[x/rule] 100%25 bad%0Asecond line → Do it\n',
    );
  });

  it('nothing to annotate on a clean diff', () => {
    expect(renderAnnotations({ files: 2, blocked: false, findings: [] })).toBe('');
  });
});

describe('vigia check --install-hook', () => {
  it("creates the executable hook and doesn't duplicate the line", async () => {
    const first = await installHook(repo);
    const second = await installHook(repo);
    expect([first.changed, second.changed]).toEqual([true, false]);
    const body = await readFile(first.path, 'utf8');
    expect(body.startsWith('#!/bin/sh\n')).toBe(true);
    expect(body.match(/vigia check/g)).toHaveLength(1);
    expect((await stat(first.path)).mode & 0o111).not.toBe(0);
  });

  it('respects an existing hook and appends the call at the end', async () => {
    const path = join(repo, '.git/hooks/pre-commit');
    await writeFile(path, '#!/bin/sh\nnpm run lint');
    await installHook(repo);
    expect(await readFile(path, 'utf8')).toMatch(
      /^#!\/bin\/sh\nnpm run lint\nnpx --no-install vigia check/,
    );
  });
});

describe('parseCheckArgs', () => {
  it('modes and default base', () => {
    expect(parseCheckArgs([], '/r')).toEqual({ mode: 'check', cwd: '/r' });
    expect(parseCheckArgs(['--install-hook'], '/r')).toEqual({ mode: 'install-hook', cwd: '/r' });
    expect(parseCheckArgs(['--ci'], '/r')).toEqual({
      mode: 'check',
      cwd: '/r',
      ci: { base: 'origin/main' },
    });
    expect(parseCheckArgs(['--ci', '--base', 'develop'], '/r').mode).toBe('check');
  });

  it('rejects a base that would be a git option', () => {
    expect(() => parseCheckArgs(['--ci', '--base', '--output=/tmp/x'], '/r')).toThrow();
  });
});
