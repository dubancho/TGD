import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import type { Check, Context, Finding, HookEvent } from '@vigia/contracts';
import { readTargets, shellWrites, unobfuscate } from './shell-reads.js';

/**
 * Security configuration the agent can't edit: if it could, it would turn the protection off.
 * Fixed on purpose: it doesn't come from the configuration, which also lives in `.vigia/`.
 */
export const EDIT_PROTECTED: readonly string[] = [
  '.vigia/**',
  // IDE hooks, including the user's (`~/.claude`, `~/.cursor`, `~/.copilot`): from there
  // the project's hooks can be turned off.
  '.github/hooks/**',
  '.github/copilot/settings*.json',
  '**/.copilot/hooks/**',
  '**/.copilot/settings*.json',
  '**/.cursor/hooks.json',
  '**/.claude/settings.json',
  '**/.claude/settings.local.json',
  // All of `.git/`: `core.hooksPath` in `.git/config` turns off the `vigia check` pre-commit.
  '.git/**',
  '.github/workflows/**',
  // Package registry and code that runs on install.
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pnpmfile.cjs',
  'pip.conf',
];

/**
 * Folders that hold protected configuration: moving or deleting them from the terminal
 * (`mv .claude x`, `rm -rf .vigia`) turns the protection off just like editing them.
 */
const PROTECTED_DIRS: readonly string[] = [
  '.vigia',
  '.claude',
  '.cursor',
  '.copilot',
  '.github',
  '.github/hooks',
  '.github/copilot',
  '.github/workflows',
  '.git',
  '.git/hooks',
];

/** Keys that turn hooks off from any IDE configuration file. */
const HOOK_SWITCHES =
  /["']?(?:disableAllHooks|allowManagedHooksOnly|chat\.useHooks|chat\.useClaudeHooks|chat\.hookFilesLocations)["']?\s*:/;

/**
 * Readable even when they match a protected pattern: example `.env` files and the project rules,
 * which the IDE instructions ask the agent to read. Editing them is still blocked.
 */
export const READ_ALLOWED: readonly string[] = [
  '.env.example',
  '.env.sample',
  '.env.template',
  '.vigia/constitution.md',
];

/** Common private keys, on top of whatever `config.protectedPaths` adds. */
const PRIVATE_KEYS: readonly string[] = [
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/id_ecdsa*',
  '**/*.pem',
];

const CWE_ACCESS = 'CWE-284' as const;
const CWE_EXPOSED = 'CWE-552' as const;

/**
 * Protected paths (F27): blocks editing the Vigía configuration, hooks, CI and `.npmrc`,
 * and reading files with secrets (`config.protectedPaths` and private keys), also from the terminal.
 */
export const pathsCheck: Check = {
  id: 'path',
  appliesTo: ['pre-read', 'pre-edit', 'pre-shell'],
  async run(event: HookEvent, ctx: Context): Promise<Finding[]> {
    if (event.kind === 'pre-shell') return shell(event, ctx);
    if (!event.filePath) return [];

    if (event.kind === 'pre-edit') {
      // A patch (`apply_patch`) can touch several files: all of them are checked.
      const files = [event.filePath, ...patchFiles(event.content ?? '')];
      for (const file of files)
        for (const path of await variants(file, event.cwd))
          if (matchesAny(path, EDIT_PROTECTED)) return [protectedEdit(path)];
      if (event.content && /\.jsonc?$/i.test(event.filePath) && HOOK_SWITCHES.test(event.content))
        return [hookSwitch(normalizePath(event.filePath, event.cwd))];
      return [];
    }

    if (event.kind === 'pre-read')
      for (const path of await variants(event.filePath, event.cwd))
        if (isSecret(path, ctx) || hidesSecret(path, ctx)) return [protectedRead(path)];
    return [];
  },
};

function protectedEdit(path: string): Finding {
  return {
    ruleId: 'path/protected-edit',
    severity: 'high',
    cwe: CWE_ACCESS,
    location: { file: path, line: 1 },
    message: `"${path}" is security configuration (Vigía, IDE hooks, git, CI or the package registry). The agent can't modify it.`,
    fix: "Don't edit this file. Stop and ask the user to make the change by hand, explaining what to change and why.",
  };
}

function hookSwitch(path: string): Finding {
  return {
    ruleId: 'path/hooks-disabled',
    severity: 'high',
    cwe: CWE_ACCESS,
    location: { file: path, line: 1 },
    message: `The edit to "${path}" changes a setting that turns off or redirects the IDE hooks.`,
    fix: "Don't change the hook configuration. If it gets in the way, ask the user to review it.",
  };
}

const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

/** Files named by a patch in the `*** Update File: path` format. */
function patchFiles(content: string): string[] {
  return [...content.matchAll(PATCH_FILE)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}

/**
 * The written path and, if it's a symbolic link (or inside one), the real path: this way
 * `notes.txt -> .env` doesn't get around the protection. If the file doesn't exist yet, its folder is resolved.
 */
async function variants(file: string, cwd: string): Promise<string[]> {
  const written = normalizePath(file, cwd);
  if (!cwd) return [written];
  // `//host/share` is a network path on Windows: resolving it opens a connection to that host,
  // which can hang for over a minute (and the process cannot exit meanwhile).
  if (/^[\\/]{2}/.test(file)) return [written];
  const absolute = resolve(cwd, file.replace(/\\/g, '/'));
  const real =
    (await realpath(absolute).catch(() => undefined)) ??
    (await realpath(dirname(absolute)).then(
      (dir) => resolve(dir, basename(absolute)),
      () => undefined,
    ));
  if (!real) return [written];
  const root = await realpath(cwd).catch(() => cwd);
  const resolved = normalizePath(relative(root, real), '');
  return resolved === written ? [written] : [written, resolved];
}

function isSecret(path: string, ctx: Context): boolean {
  const patterns = [...ctx.config.protectedPaths, ...PRIVATE_KEYS];
  return matchesAny(path, patterns) && !matchesAny(path, READ_ALLOWED);
}

function protectedRead(path: string): Finding {
  if (matchesAny(path, ['.vigia/**']))
    return {
      ruleId: 'path/protected-read',
      severity: 'high',
      cwe: CWE_ACCESS,
      location: { file: path, line: 1 },
      message: `"${path}" is Vigía's own configuration. The agent can't read or change it.`,
      fix: 'Read .vigia/constitution.md for the project rules. If a Vigía setting blocks the task, tell the user which one and let them change it.',
    };
  return {
    ruleId: 'path/protected-read',
    severity: 'high',
    cwe: CWE_EXPOSED,
    location: { file: path, line: 1 },
    message: `"${path}" may contain secrets or keys. The agent can't read it.`,
    fix: 'Read .env.example to learn the variable names, or ask the user for the missing value without the secret itself.',
  };
}

/** Names a wildcard like `.env*` or `id_*` could match. */
const SECRET_NAMES = ['.env', '.env.local', '.env.production', 'id_rsa', 'id_ed25519'];

/** A wildcard (`.env*`, `id_*`) that would match a secret. */
function hidesSecret(path: string, ctx: Context): boolean {
  const slash = path.lastIndexOf('/') + 1;
  const [prefix, ...rest] = path.slice(slash).split(/[*?[{]/);
  if (rest.length === 0 || !prefix) return false;
  return SECRET_NAMES.some((n) => n.startsWith(prefix) && isSecret(path.slice(0, slash) + n, ctx));
}

/**
 * From the terminal: reading a secret (`cat`, `dd if=`, `ln -s`, a symbolic link) is the same
 * as reading it with the tool, and writing, moving or deleting protected configuration is the same
 * as editing it. The command is checked as is and without quotes or escapes (`.e""nv`, `.e\\nv`).
 */
async function shell(event: HookEvent, ctx: Context): Promise<Finding[]> {
  const command = event.command ?? '';
  const forms = [...new Set([command, unobfuscate(command)])];
  // Writes first: `.vigia/**` is also a protected read, and `sed -i` on it would otherwise be
  // reported as reading a secret, with advice (read `.env.example`) that doesn't fit an edit.
  for (const form of forms)
    for (const target of shellWrites(form)) {
      const path = normalizePath(target, event.cwd);
      if (matchesAny(path, EDIT_PROTECTED) || PROTECTED_DIRS.some((d) => sameDir(path, d)))
        return [protectedShellWrite(path)];
    }
  for (const form of forms)
    for (const target of readTargets(form))
      for (const path of await variants(target, event.cwd))
        if (isSecret(path, ctx) || hidesSecret(path, ctx)) return [protectedRead(path)];
  return [];
}

function sameDir(path: string, dir: string): boolean {
  return path.replace(/\/+$/, '').toLowerCase() === dir.toLowerCase();
}

function protectedShellWrite(path: string): Finding {
  return {
    ...protectedEdit(path),
    ruleId: 'path/protected-shell-write',
    message: `The command may modify, move or delete "${path}", which is security configuration (Vigía, IDE hooks, git, CI or the package registry).`,
  };
}

/**
 * Path relative to `cwd`, with `/` and without `.` or `..`. This way `src/../.vigia/x` or an absolute
 * path inside the project doesn't get around the patterns.
 */
export function normalizePath(filePath: string, cwd: string): string {
  const slashed = filePath.replace(/\\/g, '/');
  const rel = isAbsolute(slashed) && cwd ? relative(cwd.replace(/\\/g, '/'), slashed) : slashed;
  return posix.normalize(rel.replace(/\\/g, '/')).replace(/^\.\//, '');
}

export function matchesAny(path: string, patterns: readonly string[]): boolean {
  return patterns.some((p) => globToRegExp(p).test(path));
}

const cache = new Map<string, RegExp>();

/**
 * `.gitignore`-style glob: without `/` it matches at any depth (`.env`, `.npmrc`);
 * with `/` it's anchored to the root (`.vigia/**`). Supports `**`, `*` and `?`. Case-insensitive,
 * because on macOS and Windows `.VIGIA/` is the same folder.
 */
export function globToRegExp(glob: string): RegExp {
  const hit = cache.get(glob);
  if (hit) return hit;
  const anchored = glob.includes('/') && !glob.startsWith('**/');
  let src = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i] as string;
    if (ch === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') {
        src += '(?:.*/)?';
        i += 2;
      } else {
        src += '.*';
        i += 1;
      }
    } else if (ch === '*') src += '[^/]*';
    else if (ch === '?') src += '[^/]';
    else src += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  const re = new RegExp(`^${anchored ? '' : '(?:.*/)?'}${src}$`, 'i');
  cache.set(glob, re);
  return re;
}
