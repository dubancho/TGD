import type { VigiaConfig } from '@vigia/contracts';

/** Defaults aligned with TGD: 48 h minimum release age and install scripts as a warning. */
export const DEFAULT_CONFIG: VigiaConfig = {
  packs: [],
  packages: { minReleaseAgeHours: 48, blockInstallScripts: 'warn', allow: [] },
  rules: { disabled: [], maxAgeDays: 30 },
  protectedPaths: ['.env', '.env.*', '**/*.pem', '**/id_rsa*', '.vigia/**'],
  phase: { protectedDirs: ['src/'] },
  sources: { osv: true, osvCacheHours: 24 },
  // Hard limit, not the target (2 s): with a slow network or a 30 MB package in the registry, 2 s
  // blocked with `engine/unverified` and the agent didn't know which version to install.
  timeoutMs: 5000,
};
