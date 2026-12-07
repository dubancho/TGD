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
import { Engine, formatFinding, MemoryCache } from '@vigia/core';
import { pack as jsPack } from '@vigia/pack-js';
import { pack as pythonPack } from '@vigia/pack-python';
import { loadConfig } from '../config.js';

const run = promisify(execFile);

/** Un archivo más grande no es código que escriba un agente; se salta igual que en el motor. */
const MAX_FILE_BYTES = 1_000_000;
/** Marca de la línea que agrega `--install-hook`, para no duplicarla. */
const HOOK_MARKER = '# vigia: revisión de seguridad antes del commit';
const HOOK_LINE = `npx --no-install vigia check || exit 1 ${HOOK_MARKER}`;

export interface CheckOptions {
  cwd: string;
  /** Compara contra una rama base (GitHub Action, F31) en vez de revisar lo que está en stage. */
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
  /** Hay al menos un hallazgo `high` o `critical`: el commit o el PR no pasa. */
  blocked: boolean;
}

/** Checks de código de los packs del MVP: secretos y reglas JS/TS (pack js), SQL en Python. */
export const DEFAULT_CHECKS: readonly Check[] = [...jsPack.checks, ...pythonPack.checks];

/**
 * `vigia check` (F10): pasa cada archivo agregado o modificado por los checks de código, como
 * un `post-edit`. Lee el contenido de git (stage o commit), no del disco: lo que se revisa es
 * exactamente lo que entra al commit.
 */
export async function check(options: CheckOptions): Promise<CheckResult> {
  const { cwd } = options;
  const config = options.config ?? (await loadConfig(cwd)).config;
  const engine = new Engine(options.checks ?? DEFAULT_CHECKS, {
    // Sin lectura de disco: el contenido siempre viene de git.
    readFile: async () => {
      throw new Error('vigia check no lee del disco');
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

/** Rutas agregadas, copiadas o modificadas: en stage, o entre la base y HEAD en modo CI. */
async function changedFiles(cwd: string, base?: string): Promise<string[]> {
  const range = base ? [`${base}...HEAD`] : ['--cached'];
  const { stdout } = await git(cwd, ['diff', ...range, '--name-only', '--diff-filter=ACM', '-z']);
  return stdout.split('\0').filter(Boolean);
}

/** Contenido de la ruta en el índice (`:ruta`) o en un commit. Binarios y archivos enormes: nada. */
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

/** Una línea por hallazgo: `ruta:línea [regla] motivo → acción`, y un resumen al final. */
export function renderCheck(result: CheckResult): string {
  const lines = result.findings.map(
    (f) => `${f.file}:${f.location?.line ?? 1} ${formatFinding(f)}`,
  );
  const blocking = result.findings.filter((f) => BLOCKING_SEVERITIES.includes(f.severity)).length;
  if (result.blocked)
    lines.push(
      '',
      `Vigía: ${blocking} hallazgo(s) bloqueante(s) en ${result.files} archivo(s). Corrige y vuelve a intentar.`,
    );
  else lines.push(`Vigía: ${result.files} archivo(s) revisado(s), sin bloqueos.`);
  return `${lines.join('\n')}\n`;
}

/**
 * `vigia check --install-hook`: agrega la llamada al hook `pre-commit` que use el repo
 * (respeta `core.hooksPath`). Si ya hay un hook, la suma al final; si ya está, no hace nada.
 */
export async function installHook(cwd: string): Promise<{ path: string; changed: boolean }> {
  const { stdout } = await git(cwd, ['rev-parse', '--git-path', 'hooks/pre-commit']);
  const rel = stdout.trim();
  const path = isAbsolute(rel) ? rel : join(cwd, rel);
  const current = await readFile(path, 'utf8').catch(() => undefined);
  if (current?.includes(HOOK_MARKER)) return { path, changed: false };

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

/** `vigia check [--install-hook] [--ci [--base <rama>]]`. En CI la base por defecto es `origin/main`. */
export function parseCheckArgs(args: string[], cwd: string): CheckArgs {
  if (args.includes('--install-hook')) return { mode: 'install-hook', cwd };
  if (!args.includes('--ci')) return { mode: 'check', cwd };
  const i = args.indexOf('--base');
  const base = (i >= 0 ? args[i + 1] : undefined) ?? 'origin/main';
  // Una base que empiece por `-` sería una opción de git, no una rama.
  if (base.startsWith('-')) throw new Error(`--base inválida: ${base}`);
  return { mode: 'check', cwd, ci: { base } };
}
