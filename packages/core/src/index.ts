export { MemoryCache } from './cache.js';
export { type PackageCheckOptions, packageCheck } from './checks/packages.js';
export { DEFAULT_CONFIG } from './config.js';
export { decide } from './decide.js';
export { Engine, type EngineOptions } from './engine.js';
export { JsonlLog, LOG_DIR, redactTarget, toLogEntry } from './log.js';
export { NpmRegistry, toPackageInfo } from './registry.js';
export { latestMatureVersion, resolveVersion } from './resolve-version.js';
