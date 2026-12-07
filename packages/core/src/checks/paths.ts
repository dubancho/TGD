import { isAbsolute, posix, relative } from 'node:path';
import type { Check, Context, Finding, HookEvent } from '@vigia/contracts';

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

/** Archivos de ejemplo que sí se pueden leer aunque coincidan con `.env.*`. */
export const READ_ALLOWED: readonly string[] = ['.env.example', '.env.sample', '.env.template'];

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
 * y leer archivos con secretos (`config.protectedPaths` y llaves privadas).
 */
export const pathsCheck: Check = {
  id: 'path',
  appliesTo: ['pre-read', 'pre-edit'],
  async run(event: HookEvent, ctx: Context): Promise<Finding[]> {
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

    const readProtected = [...ctx.config.protectedPaths, ...PRIVATE_KEYS];
    if (
      event.kind === 'pre-read' &&
      matchesAny(path, readProtected) &&
      !matchesAny(path, READ_ALLOWED)
    ) {
      return [
        {
          ruleId: 'path/protected-read',
          severity: 'high',
          cwe: CWE_EXPOSED,
          location: { file: path, line: 1 },
          message: `"${path}" puede contener secretos o llaves. El agente no puede leerlo.`,
          fix: 'Lee .env.example para conocer los nombres de las variables, o pide al usuario el dato que falta sin el valor secreto.',
        },
      ];
    }
    return [];
  },
};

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
