import type { Pack } from '@vigia/contracts';
import { npmInstallParser } from './install-parser.js';
import { codeCheck } from './rules/index.js';

export { npmInstallParser } from './install-parser.js';
export { codeCheck, JS_RULES, langOf, type Rule, scanCode } from './rules/index.js';

/** Pack js. Detector y reglas se agregan en sus features del backlog. */
export const pack: Pack = {
  id: 'js',
  detect: async () => false,
  checks: [codeCheck],
  installParsers: [npmInstallParser],
};
