import { realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import type { Check, Context, Finding, HookEvent } from '@vigia/contracts';
import { readTargets, shellWrites, unobfuscate } from './shell-reads.js';

/**
 * Configuración de seguridad que el agente no puede editar: si pudiera, apagaría la protección.
 * Fija a propósito: no sale de la configuración, que también vive en `.vigia/`.
 */
export const EDIT_PROTECTED: readonly string[] = [
  '.vigia/**',
  // Hooks del IDE, también los del usuario (`~/.claude`, `~/.cursor`, `~/.copilot`): desde ahí
  // se pueden apagar los del proyecto.
  '.github/hooks/**',
  '.github/copilot/settings*.json',
  '**/.copilot/hooks/**',
  '**/.copilot/settings*.json',
  '**/.cursor/hooks.json',
  '**/.claude/settings.json',
  '**/.claude/settings.local.json',
  // Todo `.git/`: `core.hooksPath` en `.git/config` apaga el pre-commit de `vigia check`.
  '.git/**',
  '.github/workflows/**',
  // Registro de paquetes y código que corre al instalar.
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.pnpmfile.cjs',
  'pip.conf',
];

/**
 * Carpetas que contienen configuración protegida: moverlas o borrarlas desde la terminal
 * (`mv .claude x`, `rm -rf .vigia`) apaga la protección igual que editarlas.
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

/** Llaves que apagan los hooks desde un archivo de configuración cualquiera del IDE. */
const HOOK_SWITCHES =
  /["']?(?:disableAllHooks|allowManagedHooksOnly|chat\.useHooks|chat\.useClaudeHooks|chat\.hookFilesLocations)["']?\s*:/;

/**
 * Se pueden leer aunque coincidan con un patrón protegido: los `.env` de ejemplo y las reglas del
 * proyecto, que las instrucciones del IDE le piden leer al agente. Editarlas sigue bloqueado.
 */
export const READ_ALLOWED: readonly string[] = [
  '.env.example',
  '.env.sample',
  '.env.template',
  '.vigia/constitution.md',
];

/** Llaves privadas comunes, además de las que traiga `config.protectedPaths`. */
const PRIVATE_KEYS: readonly string[] = [
  '**/id_rsa*',
  '**/id_ed25519*',
  '**/id_ecdsa*',
  '**/*.pem',
];

const CWE_ACCESS = 'CWE-284' as const;
const CWE_EXPOSED = 'CWE-552' as const;

/**
 * Rutas protegidas (F27): bloquea editar la configuración de Vigía, hooks, CI y `.npmrc`,
 * y leer archivos con secretos (`config.protectedPaths` y llaves privadas), también desde la terminal.
 */
export const pathsCheck: Check = {
  id: 'path',
  appliesTo: ['pre-read', 'pre-edit', 'pre-shell'],
  async run(event: HookEvent, ctx: Context): Promise<Finding[]> {
    if (event.kind === 'pre-shell') return shell(event, ctx);
    if (!event.filePath) return [];

    if (event.kind === 'pre-edit') {
      // Un parche (`apply_patch`) puede tocar varios archivos: se revisan todos.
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
    message: `"${path}" es configuración de seguridad (Vigía, hooks del IDE, git, CI o registro de paquetes). El agente no puede modificarla.`,
    fix: 'No edites este archivo. Detente y pide al usuario que haga el cambio a mano, explicando qué cambiar y por qué.',
  };
}

function hookSwitch(path: string): Finding {
  return {
    ruleId: 'path/hooks-disabled',
    severity: 'high',
    cwe: CWE_ACCESS,
    location: { file: path, line: 1 },
    message: `La edición de "${path}" cambia una opción que apaga o redirige los hooks del IDE.`,
    fix: 'No cambies la configuración de hooks. Si estorba, pide al usuario que la revise.',
  };
}

const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

/** Archivos que nombra un parche en formato `*** Update File: ruta`. */
function patchFiles(content: string): string[] {
  return [...content.matchAll(PATCH_FILE)].map((m) => (m[1] ?? '').trim()).filter(Boolean);
}

/**
 * La ruta escrita y, si es un enlace simbólico (o está dentro de uno), la ruta real: así
 * `notas.txt -> .env` no esquiva la protección. Si el archivo aún no existe, se resuelve la carpeta.
 */
async function variants(file: string, cwd: string): Promise<string[]> {
  const written = normalizePath(file, cwd);
  if (!cwd) return [written];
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
  return {
    ruleId: 'path/protected-read',
    severity: 'high',
    cwe: CWE_EXPOSED,
    location: { file: path, line: 1 },
    message: `"${path}" puede contener secretos o llaves. El agente no puede leerlo.`,
    fix: 'Lee .env.example para conocer los nombres de las variables, o pide al usuario el dato que falta sin el valor secreto.',
  };
}

/** Nombres que un comodín como `.env*` o `id_*` podría traer. */
const SECRET_NAMES = ['.env', '.env.local', '.env.production', 'id_rsa', 'id_ed25519'];

/** Un comodín (`.env*`, `id_*`) que traería un secreto. */
function hidesSecret(path: string, ctx: Context): boolean {
  const slash = path.lastIndexOf('/') + 1;
  const [prefix, ...rest] = path.slice(slash).split(/[*?[{]/);
  if (rest.length === 0 || !prefix) return false;
  return SECRET_NAMES.some((n) => n.startsWith(prefix) && isSecret(path.slice(0, slash) + n, ctx));
}

/**
 * Desde la terminal: leer un secreto (`cat`, `dd if=`, `ln -s`, un enlace simbólico) es lo mismo
 * que leerlo con la herramienta, y escribir, mover o borrar la configuración protegida es lo mismo
 * que editarla. El comando se revisa tal cual y sin comillas ni escapes (`.e""nv`, `.e\\nv`).
 */
async function shell(event: HookEvent, ctx: Context): Promise<Finding[]> {
  const command = event.command ?? '';
  const forms = [...new Set([command, unobfuscate(command)])];
  for (const form of forms) {
    for (const target of readTargets(form))
      for (const path of await variants(target, event.cwd))
        if (isSecret(path, ctx) || hidesSecret(path, ctx)) return [protectedRead(path)];
    for (const target of shellWrites(form)) {
      const path = normalizePath(target, event.cwd);
      if (matchesAny(path, EDIT_PROTECTED) || PROTECTED_DIRS.some((d) => sameDir(path, d)))
        return [protectedShellWrite(path)];
    }
  }
  return [];
}

function sameDir(path: string, dir: string): boolean {
  return path.replace(/\/+$/, '').toLowerCase() === dir.toLowerCase();
}

function protectedShellWrite(path: string): Finding {
  return {
    ...protectedEdit(path),
    ruleId: 'path/protected-shell-write',
    message: `El comando puede modificar, mover o borrar "${path}", configuración de seguridad (Vigía, hooks del IDE, git, CI o registro de paquetes).`,
  };
}

/**
 * Ruta relativa a `cwd`, con `/` y sin `.` ni `..`. Así `src/../.vigia/x` o una ruta
 * absoluta dentro del proyecto no esquivan los patrones.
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
 * Glob al estilo `.gitignore`: sin `/` coincide a cualquier profundidad (`.env`, `.npmrc`);
 * con `/` se ancla a la raíz (`.vigia/**`). Admite `**`, `*` y `?`. No distingue mayúsculas,
 * porque en macOS y Windows `.VIGIA/` es la misma carpeta.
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
