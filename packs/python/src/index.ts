import type { Pack } from '@vigia/contracts';
import { pythonCodeCheck } from './rules/index.js';

export { pythonCodeCheck, SQL_CONCAT_RULE, scanPython } from './rules/index.js';

/** Pack python. El detector y el parser de instalación llegan en F29. */
export const pack: Pack = {
  id: 'python',
  detect: async () => false,
  checks: [pythonCodeCheck],
  installParsers: [],
};
