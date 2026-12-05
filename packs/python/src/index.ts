import type { Pack } from '@vigia/contracts';

/** Pack python. Detector, reglas y parsers se agregan en sus features del backlog. */
export const pack: Pack = {
  id: 'python',
  detect: async () => false,
  checks: [],
  installParsers: [],
};
