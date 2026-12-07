import type { Pack } from '@vigia/contracts';
import { commandsCheck } from './commands.js';
import { npmInstallParser } from './install-parser.js';
import { secretsCheck } from './secrets.js';

export { commandsCheck, scanCommand } from './commands.js';
export { npmInstallParser } from './install-parser.js';
export { entropy, scanSecrets, secretsCheck, toEnvVar } from './secrets.js';

/** Pack js. Detector y reglas se agregan en sus features del backlog. */
export const pack: Pack = {
  id: 'js',
  detect: async () => false,
  checks: [secretsCheck, commandsCheck],
  installParsers: [npmInstallParser],
};
