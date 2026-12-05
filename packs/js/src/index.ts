import type { Pack } from '@vigia/contracts';
import { npmInstallParser } from './install-parser.js';

export { npmInstallParser } from './install-parser.js';

/** Pack js. Detector y reglas se agregan en sus features del backlog. */
export const pack: Pack = {
  id: 'js',
  detect: async () => false,
  checks: [],
  installParsers: [npmInstallParser],
};
