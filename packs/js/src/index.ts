import { readdir } from 'node:fs/promises';
import type { Pack } from '@vigia/contracts';
import { commandsCheck } from './commands.js';
import { npmInstallParser } from './install-parser.js';
import { manifestCheck } from './manifest.js';
import { codeCheck } from './rules/index.js';
import { secretsCheck } from './secrets.js';

export { commandsCheck, scanCommand } from './commands.js';
export { npmInstallParser } from './install-parser.js';
export { manifestCheck } from './manifest.js';
export { codeCheck, JS_RULES, langOf, type Rule, scanCode } from './rules/index.js';
export { entropy, scanSecrets, scanShellWrite, secretsCheck, toEnvVar } from './secrets.js';

const MARKERS = /^(?:package\.json|tsconfig(?:\.[\w-]+)?\.json|deno\.jsonc?|bun\.lockb?)$/;

/** There's a JS/TS project at the root: `package.json`, `tsconfig.json`, Deno or Bun. */
export async function detectJs(projectRoot: string): Promise<boolean> {
  try {
    return (await readdir(projectRoot)).some((f) => MARKERS.test(f));
  } catch {
    return false;
  }
}

/** js pack: detector, npm/pnpm/yarn/bun install parser, secrets, commands and code rules. */
export const pack: Pack = {
  id: 'js',
  detect: detectJs,
  checks: [secretsCheck, commandsCheck, codeCheck, manifestCheck],
  installParsers: [npmInstallParser],
};
