import { execFile } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import type { Ide, Pack } from '@vigia/contracts';
import { DEFAULT_CONFIG } from '@vigia/core';
import { IDE_TEMPLATES_DIR, ideInstructions, TGD_TEMPLATES_DIR } from '@vigia/templates';
import { stringify } from 'yaml';
import { CONFIG_FILE } from '../config.js';
import { installHook } from './check.js';
import { PACKS } from './hook.js';

const run = promisify(execFile);

export const INIT_IDES: readonly Ide[] = ['copilot', 'cursor', 'claude-code'];

/** Archivo de hooks de cada IDE (plantillas de F14 a F17). */
const HOOK_FILES: Record<string, string> = {
  copilot: '.github/hooks/vigia.json',
  cursor: '.cursor/hooks.json',
  'claude-code': '.claude/settings.json',
};

/** Instrucciones de cada IDE (F20). */
const INSTRUCTION_FILES: Record<string, string> = {
  copilot: '.github/copilot-instructions.md',
  cursor: '.cursor/rules/vigia.mdc',
  'claude-code': 'CLAUDE.md',
};

const GITIGNORE_LINES = ['.vigia/log/', '.vigia/cache/'];

export type FileStatus = 'created' | 'unchanged' | 'updated' | 'conflict' | 'skipped';

export interface InitFile {
  path: string;
  status: FileStatus;
  /** Motivo de un `conflict` o `skipped`. */
  note?: string;
}

export interface InitResult {
  ides: Ide[];
  packs: string[];
  files: InitFile[];
  preCommit?: InitFile;
}

export interface InitOptions {
  cwd: string;
  /** IDE elegidos con `--ide`. Sin elegir, se detectan; si no hay ninguno, los tres. */
  ides?: Ide[];
  packs?: readonly Pack[];
}

/**
 * `vigia init` (F12): deja el proyecto listo para trabajar con TGD. Idempotente: un archivo
 * igual no se toca; uno que el usuario cambió no se pisa (queda `<archivo>.vigia-new`); en los
 * JSON de hooks solo se reemplazan las entradas de Vigía.
 */
export async function init(options: InitOptions): Promise<InitResult> {
  const { cwd } = options;
  const ides = options.ides?.length ? options.ides : await detectIdes(cwd);
  const packs = await detectPacks(cwd, options.packs ?? PACKS);
  const files: InitFile[] = [];

  const config = { ...DEFAULT_CONFIG, packs };
  const header = '# Configuración de Vigía (TGD). Solo la edita una persona: el agente no puede.\n';
  files.push(await writeText(cwd, CONFIG_FILE, header + stringify(config)));

  const tgd = (name: string) => readFile(join(TGD_TEMPLATES_DIR, name), 'utf8');
  files.push(await writeText(cwd, '.vigia/constitution.md', await tgd('constitution.md')));
  files.push(await writeText(cwd, 'specs/_templates/spec.md', await tgd('spec.md')));
  files.push(await writeText(cwd, 'specs/_templates/plan.md', await tgd('plan.md')));

  const instructions = new Map(ideInstructions().map((f) => [f.path, f.content]));
  for (const ide of ides) {
    const path = INSTRUCTION_FILES[ide];
    const content = path ? instructions.get(path) : undefined;
    if (path && content !== undefined) files.push(await writeText(cwd, path, content));
    const hooks = HOOK_FILES[ide];
    if (hooks) files.push(await mergeHooks(cwd, hooks));
  }

  files.push(await updateGitignore(cwd));

  const preCommit = (await isGitRepo(cwd))
    ? await installHook(cwd).then(
        ({ path, changed }): InitFile => ({ path, status: changed ? 'updated' : 'unchanged' }),
      )
    : undefined;
  return { ides, packs, files, ...(preCommit ? { preCommit } : {}) };
}

/** `.vscode/` o `.github/` → Copilot; `.cursor/` → Cursor; `.claude/` o `CLAUDE.md` → Claude Code. */
export async function detectIdes(cwd: string): Promise<Ide[]> {
  const found: Ide[] = [];
  if ((await exists(cwd, '.vscode')) || (await exists(cwd, '.github'))) found.push('copilot');
  if (await exists(cwd, '.cursor')) found.push('cursor');
  if ((await exists(cwd, '.claude')) || (await exists(cwd, 'CLAUDE.md'))) found.push('claude-code');
  return found.length > 0 ? found : [...INIT_IDES];
}

async function detectPacks(cwd: string, packs: readonly Pack[]): Promise<string[]> {
  const active = await Promise.all(packs.map(async (p) => ((await p.detect(cwd)) ? p.id : null)));
  return active.filter((id): id is string => id !== null);
}

/** Texto: crea, deja igual o, si el usuario lo cambió, escribe `<ruta>.vigia-new` al lado. */
async function writeText(cwd: string, path: string, content: string): Promise<InitFile> {
  const current = await read(cwd, path);
  if (current === undefined) {
    await put(cwd, path, content);
    return { path, status: 'created' };
  }
  if (current === content) return { path, status: 'unchanged' };
  await put(cwd, `${path}.vigia-new`, content);
  return {
    path,
    status: 'conflict',
    note: `tiene cambios tuyos; la versión de Vigía quedó en ${path}.vigia-new`,
  };
}

type HookEntry = Record<string, unknown>;
interface HooksFile {
  hooks?: Record<string, HookEntry[]>;
  [key: string]: unknown;
}

/**
 * JSON de hooks: conserva todo lo del usuario y reemplaza solo las entradas de Vigía (las que
 * solo llaman a `vigia hook`). Así una segunda corrida deja el mismo archivo.
 */
async function mergeHooks(cwd: string, path: string): Promise<InitFile> {
  const template = JSON.parse(await readFile(join(IDE_TEMPLATES_DIR, path), 'utf8')) as HooksFile;
  const current = await read(cwd, path);
  if (current === undefined) {
    await put(cwd, path, json(template));
    return { path, status: 'created' };
  }
  let existing: HooksFile;
  try {
    existing = JSON.parse(current) as HooksFile;
    if (typeof existing !== 'object' || existing === null || Array.isArray(existing))
      throw new Error('no es un objeto');
  } catch {
    return { path, status: 'skipped', note: 'no es JSON válido; agrega los hooks de Vigía a mano' };
  }

  const hooks: Record<string, HookEntry[]> = {};
  for (const [event, entries] of Object.entries(existing.hooks ?? {}))
    hooks[event] = Array.isArray(entries) ? entries.filter((e) => !isVigiaEntry(e)) : entries;
  for (const [event, entries] of Object.entries(template.hooks ?? {}))
    hooks[event] = [...(hooks[event] ?? []), ...entries];

  const merged: HooksFile = { ...template, ...existing, hooks };
  const next = json(merged);
  if (next === current) return { path, status: 'unchanged' };
  await put(cwd, path, next);
  return { path, status: 'updated' };
}

/** Entrada cuyos comandos son todos `vigia hook …` (directa o anidada, como en Claude Code). */
function isVigiaEntry(entry: unknown): boolean {
  const commands: string[] = [];
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object')
      for (const [k, x] of Object.entries(v))
        k === 'command' && typeof x === 'string' ? commands.push(x) : walk(x);
  };
  walk(entry);
  return commands.length > 0 && commands.every((c) => /\bvigia hook\b/.test(c));
}

async function updateGitignore(cwd: string): Promise<InitFile> {
  const path = '.gitignore';
  const current = await read(cwd, path);
  const lines = new Set((current ?? '').split(/\r?\n/).map((l) => l.trim()));
  const missing = GITIGNORE_LINES.filter((l) => !lines.has(l) && !lines.has(l.replace(/\/$/, '')));
  if (missing.length === 0) return { path, status: 'unchanged' };
  const base =
    current === undefined
      ? ''
      : current.endsWith('\n') || current === ''
        ? current
        : `${current}\n`;
  await put(cwd, path, `${base}# Vigía\n${missing.join('\n')}\n`);
  return { path, status: current === undefined ? 'created' : 'updated' };
}

async function isGitRepo(cwd: string): Promise<boolean> {
  try {
    await run('git', ['rev-parse', '--git-dir'], { cwd });
    return true;
  } catch {
    return false;
  }
}

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const read = (cwd: string, path: string) =>
  readFile(join(cwd, path), 'utf8').catch(() => undefined);
const exists = (cwd: string, path: string) =>
  access(join(cwd, path)).then(
    () => true,
    () => false,
  );
async function put(cwd: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(cwd, path)), { recursive: true });
  await writeFile(join(cwd, path), content);
}

const LABEL: Record<FileStatus, string> = {
  created: 'creado',
  unchanged: 'sin cambios',
  updated: 'actualizado',
  conflict: 'conflicto',
  skipped: 'omitido',
};

export function renderInit(r: InitResult): string {
  const lines = [
    `Vigía (TGD) · IDE: ${r.ides.join(', ')} · packs: ${r.packs.length ? r.packs.join(', ') : 'todos'}`,
    ...r.files.map(
      (f) => `  ${LABEL[f.status].padEnd(12)} ${f.path}${f.note ? ` (${f.note})` : ''}`,
    ),
  ];
  if (r.preCommit) lines.push(`  ${LABEL[r.preCommit.status].padEnd(12)} hook pre-commit`);
  else lines.push('  sin git: corre `vigia check --install-hook` después de `git init`');
  lines.push(
    '',
    'Siguiente paso: crea specs/<feature>/plan.md desde specs/_templates/ antes de editar src/.',
  );
  return `${lines.join('\n')}\n`;
}

/** `vigia init [--ide copilot,cursor,claude-code]`. */
export function parseInitArgs(args: string[], cwd: string): InitOptions {
  const i = args.indexOf('--ide');
  const raw = i >= 0 ? (args[i + 1] ?? '') : args.find((a) => a.startsWith('--ide='))?.slice(6);
  if (raw === undefined) return { cwd };
  const ides = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const unknown = ides.filter((x) => !INIT_IDES.includes(x as Ide));
  if (unknown.length)
    throw new Error(`IDE desconocido: ${unknown.join(', ')} (${INIT_IDES.join(', ')})`);
  return { cwd, ides: ides as Ide[] };
}
