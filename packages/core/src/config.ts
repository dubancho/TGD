import type { VigiaConfig } from '@vigia/contracts';

/** Valores por defecto alineados con TGD: edad mínima de 48 h y scripts de instalación en advertencia. */
export const DEFAULT_CONFIG: VigiaConfig = {
  packs: [],
  packages: { minReleaseAgeHours: 48, blockInstallScripts: 'warn', allow: [] },
  rules: { disabled: [] },
  protectedPaths: ['.env', '.env.*', '**/*.pem', '**/id_rsa*', '.vigia/**'],
  phase: { protectedDirs: ['src/'] },
  sources: { osv: true },
  timeoutMs: 2000,
};
