import type { Pack } from '@vigia/contracts';

/** Pack js. Detector, reglas y parsers se agregan en sus features del backlog. */
export const pack: Pack = {
  id: 'js',
  detect: async () => false,
  checks: [],
  installParsers: [],
};
