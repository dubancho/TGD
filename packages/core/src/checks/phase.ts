import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Check, Context, Finding, HookEvent } from '@vigia/contracts';
import { normalizePath } from './paths.js';

const DEFAULT_DIRS: readonly string[] = ['src/'];

/**
 * Minimal phase gate (F18): protected code isn't edited unless some
 * `specs/<feature>/plan.md` exists. It doesn't check the plan's content.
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
        message: `"${path}" is protected code and there's no specs/<feature>/plan.md: declare the surface first.`,
        fix: 'Create specs/<feature>/plan.md from specs/_templates/plan.md before editing src/.',
      },
    ];
  },
};

/** Case-insensitive: on macOS and Windows `SRC/` is the same folder. */
function isInside(path: string, dir: string): boolean {
  const base = dir.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
  return base !== '' && path.toLowerCase().startsWith(`${base}/`);
}

/** Folders starting with `_` or `.` don't count: `specs/_templates` is the template. */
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
