import type { VigiaConfig } from '@vigia/contracts';

/** Valores por defecto alineados con TGD: edad mínima de 48 h y scripts de instalación en advertencia. */
export const DEFAULT_CONFIG: VigiaConfig = {
  packs: [],
  packages: { minReleaseAgeHours: 48, blockInstallScripts: 'warn', allow: [] },
  rules: { disabled: [] },
  protectedPaths: ['.env', '.env.*', '**/*.pem', '**/id_rsa*', '.vigia/**'],
  phase: { protectedDirs: ['src/'] },
  sources: { osv: true },
  // Corte máximo, no la meta (2 s): con la red lenta o un paquete de 30 MB en el registro, 2 s
  // bloqueaban con `engine/unverified` y el agente no sabía qué versión instalar.
  timeoutMs: 5000,
};
