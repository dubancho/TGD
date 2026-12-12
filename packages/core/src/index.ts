export { MemoryCache } from './cache.js';
export { type PackageCheckOptions, packageCheck } from './checks/packages.js';
export {
  EDIT_PROTECTED,
  globToRegExp,
  matchesAny,
  normalizePath,
  pathsCheck,
  READ_ALLOWED,
} from './checks/paths.js';
export { phaseCheck } from './checks/phase.js';
export { readTargets, shellWrites, unobfuscate } from './checks/shell-reads.js';
export {
  osaDistance,
  TyposquatIndex,
  type TyposquatOptions,
  typosquatCheck,
} from './checks/typosquat.js';
export { DEFAULT_CONFIG } from './config.js';
export { POPULAR_NPM } from './data/popular-npm.js';
export { decide } from './decide.js';
export { Engine, type EngineOptions, MAX_EDITED_FILE_BYTES } from './engine.js';
export { CACHE_DIR, FileCache } from './file-cache.js';
export { JsonlLog, LOG_DIR, redactTarget, toLogEntry } from './log.js';
export {
  formatAgentMessage,
  formatFinding,
  MAX_AGENT_MESSAGE,
  MAX_FINDING_MESSAGE,
} from './message.js';
export { compareVersions, OsvClient, toAdvisory } from './osv.js';
export { PyPiRegistry, RegistryByEcosystem, toPypiPackageInfo } from './pypi.js';
export { type Fetch, NpmRegistry, toPackageInfo } from './registry.js';
export { latestMatureVersion, resolveVersion } from './resolve-version.js';
export {
  newerPack,
  type ParsedRulesPack,
  parseRulesPack,
  rulesPackCheck,
} from './rules-pack.js';
