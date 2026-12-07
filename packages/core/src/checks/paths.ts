import { isAbsolute, posix, relative } from 'node:path';
import type { Check, Context, Finding, HookEvent } from '@vigia/contracts';
import { readTargets } from './shell-reads.js';

/**
 * Configuración de seguridad que el agente no puede editar: si pudiera, apagaría la protección.
 * Fija a propósito: no sale de la configuración, que también vive en `.vigia/`.
 */
export const EDIT_PROTECTED: readonly string[] = [
  '.vigia/**',
  '.github/hooks/**',
  '.cursor/hooks.json',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.git/hooks/**',
  '.npmrc',
  '.github/workflows/**',
];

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
    if (event.kind === 'pre-shell') return shellReads(event, ctx);
    if (!event.filePath) return [];
    const path = normalizePath(event.filePath, event.cwd);

    if (event.kind === 'pre-edit' && matchesAny(path, EDIT_PROTECTED)) {
      return [
        {
          ruleId: 'path/protected-edit',
          severity: 'high',
          cwe: CWE_ACCESS,
          location: { file: path, line: 1 },
          message: `"${path}" es configuración de seguridad (Vigía, hooks, CI o registro npm). El agente no puede modificarla.`,
          fix: 'No edites este archivo. Detente y pide al usuario que haga el cambio a mano, explicando qué cambiar y por qué.',
        },
      ];
    }

    if (event.kind === 'pre-read' && isSecret(path, ctx)) return [protectedRead(path)];
    return [];
  },
};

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

/** Leer un secreto con `cat`, `head` o `Get-Content` es lo mismo que leerlo con la herramienta. */
function shellReads(event: HookEvent, ctx: Context): Finding[] {
  for (const target of readTargets(event.command ?? '')) {
    const path = normalizePath(target, event.cwd);
    if (isSecret(path, ctx)) return [protectedRead(path)];
    const slash = path.lastIndexOf('/') + 1;
    const [prefix, ...rest] = path.slice(slash).split(/[*?[]/);
    if (rest.length === 0 || !prefix) continue;
    const name = SECRET_NAMES.find(
      (n) => n.startsWith(prefix) && isSecret(path.slice(0, slash) + n, ctx),
    );
    if (name) return [protectedRead(path)];
  }
  return [];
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
