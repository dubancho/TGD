import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import {
  BLOCKING_SEVERITIES,
  type Check,
  type Finding,
  type HookEvent,
  type VigiaConfig,
} from '@vigia/contracts';
import { DEFAULT_CONFIG, Engine, formatFinding, MemoryCache, rulesPackCheck } from '@vigia/core';
import { pack as jsPack } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { CONFIG_FILE, loadConfig, parseConfig } from '../config.js';
import { loadRules } from '../rules.js';

const run = promisify(execFile);

/** A larger file isn't code an agent writes; it's skipped, just like in the engine. */
const MAX_FILE_BYTES = 1_000_000;
/** Marker on the line `--install-hook` adds, so it isn't duplicated. */
const HOOK_MARKER = '# vigia: security check before commit';
/** Marker written by earlier versions, in Spanish: a hook that has it is already installed. */
const LEGACY_HOOK_MARKER = '# vigia: revisión de seguridad antes del commit';
const HOOK_LINE = `npx --no-install vigia check || exit 1 ${HOOK_MARKER}`;

export interface CheckOptions {
  cwd: string;
  /** Compare against a base branch (GitHub Action, F31) instead of checking what's staged. */
  ci?: { base: string };
  config?: VigiaConfig;
  checks?: readonly Check[];
}

export interface FileFinding extends Finding {
  file: string;
}

export interface CheckResult {
  files: number;
  findings: FileFinding[];
  /** There's at least one `high` or `critical` finding: the commit or the PR doesn't pass. */
  blocked: boolean;
}

/** Code checks of the MVP packs: secrets and JS/TS rules (js pack), SQL in Python. */
export const DEFAULT_CHECKS: readonly Check[] = [...jsPack.checks, ...pythonPack.checks];

/**
 * `vigia check` (F10): runs every added or modified file through the code checks, as
 * a `post-edit`. It reads content from git (stage or commit), not from disk: what gets checked is
 * exactly what goes into the commit.
 */
export async function check(options: CheckOptions): Promise<CheckResult> {
  const { cwd } = options;
  const config = options.config ?? (await configFor(cwd, options.ci?.base));
  const checks = options.checks ?? [
    ...DEFAULT_CHECKS,
    // Code rules of the threat-intelligence packs; they only add findings.
    ...(await loadRules(cwd)).packs.map((pack, n) => ({
      ...rulesPackCheck(pack, []),
      id: n === 0 ? 'intel' : `intel-${n}`,
    })),
  ];
  const engine = new Engine(checks, {
    // No disk reads: content always comes from git.
    readFile: async () => {
      throw new Error('vigia check does not read from disk');
    },
  });
  const ide = options.ci ? 'ci' : 'git';
  const files = await changedFiles(cwd, options.ci?.base);
  const findings: FileFinding[] = [];

  for (const file of files) {
    const content = await contentOf(cwd, file, options.ci ? 'HEAD' : '');
    if (content === undefined) continue;
    const event: HookEvent = { ide, kind: 'post-edit', cwd, filePath: file, content, raw: {} };
    const decision = await engine.evaluate(event, { config, cache: new MemoryCache() });
    for (const f of decision.findings) findings.push({ ...f, file: f.location?.file ?? file });
  }

  const blocked = findings.some((f) => BLOCKING_SEVERITIES.includes(f.severity));
  return { files: files.length, findings, blocked };
}

/**
 * In CI the configuration comes from the base branch, not from the PR: otherwise a PR could add
 * `rules.disabled` or `packages.allow` to `.vigia/config.yaml` and pass its own check.
 * A change to the configuration takes effect once it's merged, after review.
 */
async function configFor(cwd: string, base?: string): Promise<VigiaConfig> {
  if (!base) return (await loadConfig(cwd)).config;
  const text = await git(cwd, ['show', `${base}:${CONFIG_FILE}`]).then(
    (r) => r.stdout,
    () => undefined, // the base has no configuration: defaults
  );
  return text === undefined ? DEFAULT_CONFIG : parseConfig(text).config;
}

/** Added, copied or modified paths: staged, or between the base and HEAD in CI mode. */
async function changedFiles(cwd: string, base?: string): Promise<string[]> {
  const range = base ? [`${base}...HEAD`] : ['--cached'];
  const { stdout } = await git(cwd, ['diff', ...range, '--name-only', '--diff-filter=ACM', '-z']);
  return stdout.split('\0').filter(Boolean);
}

/** Content of the path in the index (`:path`) or in a commit. Binaries and huge files: nothing. */
async function contentOf(cwd: string, file: string, rev: string): Promise<string | undefined> {
  const { stdout } = await git(cwd, ['show', `${rev}:${file}`], 'buffer');
  const bytes = stdout as unknown as Buffer;
  if (bytes.length > MAX_FILE_BYTES || bytes.includes(0)) return undefined;
  return bytes.toString('utf8');
}

function git(cwd: string, args: string[], encoding: 'utf8' | 'buffer' = 'utf8') {
  return run('git', args, { cwd, encoding, maxBuffer: 64 * 1024 * 1024 }) as Promise<{
    stdout: string;
  }>;
}

/** One line per finding: `path:line [rule] reason → action`, and a summary at the end. */
export function renderCheck(result: CheckResult): string {
  const lines = result.findings.map(
    (f) => `${f.file}:${f.location?.line ?? 1} ${formatFinding(f)}`,
  );
  const blocking = result.findings.filter((f) => BLOCKING_SEVERITIES.includes(f.severity)).length;
  if (result.blocked)
    lines.push(
      '',
      `Vigía: ${blocking} blocking finding(s) in ${result.files} file(s). Fix them and try again.`,
    );
  else lines.push(`Vigía: ${result.files} file(s) checked, nothing blocked.`);
  return `${lines.join('\n')}\n`;
}

/**
 * GitHub workflow commands, one per finding (F31): `::error` for `high` and `critical`,
 * `::warning` for the rest. GitHub shows them on the line of the PR diff.
 */
export function renderAnnotations(result: CheckResult): string {
  return result.findings
    .map((f) => {
      const level = BLOCKING_SEVERITIES.includes(f.severity) ? 'error' : 'warning';
      const props = [
        `file=${escapeProperty(f.file)}`,
        `line=${f.location?.line ?? 1}`,
        `title=${escapeProperty(`Vigía ${f.ruleId} (${f.severity})`)}`,
      ].join(',');
      return `::${level} ${props}::${escapeData(formatFinding(f))}\n`;
    })
    .join('');
}

/** Escaping from the GitHub toolkit: a newline or `%` in the message would break the command. */
function escapeData(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(s: string): string {
  return escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

/**
 * `vigia check --install-hook`: adds the call to the repo's `pre-commit` hook
 * (respects `core.hooksPath`). If a hook already exists, it's appended at the end; if it's already there, nothing happens.
 */
export async function installHook(cwd: string): Promise<{ path: string; changed: boolean }> {
  const { stdout } = await git(cwd, ['rev-parse', '--git-path', 'hooks/pre-commit']);
  const rel = stdout.trim();
  const path = isAbsolute(rel) ? rel : join(cwd, rel);
  const current = await readFile(path, 'utf8').catch(() => undefined);
  if (current?.includes(HOOK_MARKER) || current?.includes(LEGACY_HOOK_MARKER))
    return { path, changed: false };

  const next =
    current === undefined
      ? `#!/bin/sh\n${HOOK_LINE}\n`
      : `${current}${current.endsWith('\n') ? '' : '\n'}${HOOK_LINE}\n`;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, next);
  await chmod(path, 0o755);
  return { path, changed: true };
}

export type CheckArgs =
  | { mode: 'install-hook'; cwd: string }
  | { mode: 'check'; cwd: string; ci?: { base: string } };

/** `vigia check [--install-hook] [--ci [--base <branch>]]`. In CI the default base is `origin/main`. */
export function parseCheckArgs(args: string[], cwd: string): CheckArgs {
  if (args.includes('--install-hook')) return { mode: 'install-hook', cwd };
  if (!args.includes('--ci')) return { mode: 'check', cwd };
  const i = args.indexOf('--base');
  const base = (i >= 0 ? args[i + 1] : undefined) ?? 'origin/main';
  // A base starting with `-` would be a git option, not a branch.
  if (base.startsWith('-')) throw new Error(`invalid --base: ${base}`);
  return { mode: 'check', cwd, ci: { base } };
}
