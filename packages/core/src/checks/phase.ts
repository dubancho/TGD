import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Check, Context, Finding, HookEvent } from '@vigia/contracts';
import { normalizePath } from './paths.js';

const DEFAULT_DIRS: readonly string[] = ['src/'];

/**
 * Compuerta mínima de fase (F18): no se edita código protegido si no existe ningún
 * `specs/<feature>/plan.md`. No revisa el contenido del plan.
 */
export const phaseCheck: Check = {
  id: 'phase',
  appliesTo: ['pre-edit'],
  async run(event: HookEvent, ctx: Context): Promise<Finding[]> {
    if (!event.filePath) return [];
    const path = normalizePath(event.filePath, event.cwd);
    const dirs = ctx.config.phase?.protectedDirs ?? DEFAULT_DIRS;
    if (!dirs.some((dir) => isInside(path, dir))) return [];
    if (await hasPlan(event.cwd)) return [];
    return [
      {
        ruleId: 'phase/no-plan',
        severity: 'high',
        location: { file: path, line: 1 },
        message: `"${path}" es código protegido y no hay ningún specs/<feature>/plan.md: primero se declara la superficie.`,
        fix: 'Crea specs/<feature>/plan.md desde specs/_templates/plan.md antes de editar src/.',
      },
    ];
  },
};

/** Sin distinguir mayúsculas: en macOS y Windows `SRC/` es la misma carpeta. */
function isInside(path: string, dir: string): boolean {
  const base = dir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
  return base !== '' && path.toLowerCase().startsWith(`${base}/`);
}

/** Las carpetas que empiezan con `_` o `.` no cuentan: `specs/_templates` es la plantilla. */
async function hasPlan(root: string): Promise<boolean> {
  const specs = join(root, 'specs');
  const entries = await readdir(specs, { withFileTypes: true }).catch(() => []);
  const features = entries.filter((e) => e.isDirectory() && !/^[_.]/.test(e.name));
  const plans = await Promise.all(
    features.map((f) =>
      stat(join(specs, f.name, 'plan.md')).then(
        (s) => s.isFile(),
        () => false,
      ),
    ),
  );
  return plans.includes(true);
}
