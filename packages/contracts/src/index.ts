/**
 * Vigía's shared contracts.
 * The single source of types for core, adapters, cli and packs. It depends on no other package
 * and holds no logic: only types and constants.
 */

/** Bump the major number when a change breaks core, adapters or packs. */
export const CONTRACTS_VERSION = '1.5.0';

// ─── Events ─────────────────────────────────────────────────────────────────

export type Ide = 'copilot' | 'cursor' | 'claude-code' | 'git' | 'ci';

/** Point of the agent's cycle at which the event arrives. */
export type EventKind = 'pre-shell' | 'pre-read' | 'pre-edit' | 'post-edit' | 'stop';

/** Valid events, to validate what comes from the command line. */
export const EVENT_KINDS: readonly EventKind[] = [
  'pre-shell',
  'pre-read',
  'pre-edit',
  'post-edit',
  'stop',
];

export interface HookEvent {
  ide: Ide;
  kind: EventKind;
  /** Project root. */
  cwd: string;
  /** Agent session, if the IDE exposes one. Used to group the log and the report. */
  sessionId?: string;
  /** Shell command on `pre-shell`. */
  command?: string;
  /** Path relative to `cwd` on read or edit events. */
  filePath?: string;
  /**
   * New file content on edit events. On `post-edit`, if the IDE doesn't send it,
   * the engine reads it from disk.
   */
  content?: string;
  /** Original IDE payload, only for debugging and the log. */
  raw: unknown;
}

// ─── Findings and decision ──────────────────────────────────────────────────

export type Severity = 'low' | 'medium' | 'high' | 'critical';

/** Severities that produce `deny`. */
export const BLOCKING_SEVERITIES: readonly Severity[] = ['high', 'critical'];

export interface Finding {
  /** Stable id, e.g. `js/sql-concat` or `pkg/not-found`. */
  ruleId: string;
  severity: Severity;
  /** Reason, addressed to the model. */
  message: string;
  /** Concrete alternative the agent can apply. */
  fix?: string;
  cwe?: `CWE-${number}`;
  location?: { file: string; line: number };
  /** Affected package or resource, e.g. `lodash`. Configuration exceptions match on this field. */
  subject?: string;
}

/** Finding let through by an explicit exception in the configuration. */
export interface SuppressedFinding extends Finding {
  reason: string;
}

export interface Decision {
  /** The MVP doesn't use `ask`: not every IDE enforces it. */
  action: 'allow' | 'deny';
  findings: Finding[];
  suppressed: SuppressedFinding[];
  /** Text sent back to the model. Empty when there's nothing to tell it. */
  agentMessage: string;
  latencyMs: number;
}

// ─── Adapters ───────────────────────────────────────────────────────────────

/** What `vigia hook` returns to the IDE. */
export interface AdapterOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Translates between an IDE's format and the engine (F15 to F17). `vigia hook <ide> <event>`
 * calls `parse` with the JSON the IDE sends on stdin and returns whatever `render` says.
 */
export interface Adapter {
  ide: Ide;
  /** IDE payload → engine event. Throws if the payload doesn't fit that event. */
  parse(kind: EventKind, raw: unknown, cwd: string): HookEvent;
  /** Engine decision → response in the format the IDE understands (JSON and/or exit code). */
  render(decision: Decision, event: HookEvent): AdapterOutput;
}

// ─── Checks and packs ───────────────────────────────────────────────────────

export interface Cache {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
}

export interface Context {
  config: VigiaConfig;
  /** Key-value cache with TTL, shared between checks. */
  cache: Cache;
}

export interface Check {
  /** Prefix of its findings' `ruleId`, e.g. `pkg` or `js`. */
  id: string;
  appliesTo: readonly EventKind[];
  /**
   * What to do if the check fails or exceeds the budget. `deny` = fail closed:
   * block because it couldn't be verified. Defaults to `allow` (recorded in the log).
   */
  onError?: OnError;
  /**
   * Extensions it handles, lowercase and with a dot (`.ts`). On events with `filePath`, the engine
   * doesn't call the check if the file doesn't match. Undefined = any file.
   */
  fileExtensions?: readonly string[];
  run(event: HookEvent, ctx: Context): Promise<Finding[]>;
}

export type OnError = 'allow' | 'deny';

export type Ecosystem = 'npm' | 'pypi';

export interface PackageRef {
  ecosystem: Ecosystem;
  name: string;
  /** Version or range as the agent wrote it. No version = the latest. */
  version?: string;
}

export interface InstallParser {
  /** Returns the packages the command installs, or null if it isn't an install command. */
  parse(command: string): PackageRef[] | null;
}

export interface Pack {
  id: string;
  detect(projectRoot: string): Promise<boolean>;
  checks: readonly Check[];
  installParsers: readonly InstallParser[];
}

// ─── External sources (ports) ───────────────────────────────────────────────

export interface PublishedVersion {
  version: string;
  /** ISO 8601. */
  publishedAt: string;
  /** Has preinstall, install or postinstall. */
  hasInstallScripts: boolean;
}

export interface PackageInfo {
  ecosystem: Ecosystem;
  name: string;
  exists: boolean;
  latest?: string;
  versions: Record<string, PublishedVersion>;
}

/** Package registry (npm, PyPI). Implemented in core; faked in tests. */
export interface PackageRegistry {
  lookup(ecosystem: Ecosystem, name: string): Promise<PackageInfo>;
}

export interface Advisory {
  /** OSV id, e.g. `GHSA-35jh-r3h4-6jhm`. */
  id: string;
  aliases: string[];
  summary: string;
  severity: Severity;
  /** First fixed version, if any. */
  fixedIn?: string;
}

/** Vulnerability database (OSV). */
export interface AdvisorySource {
  query(ecosystem: Ecosystem, name: string, version: string): Promise<Advisory[]>;
}

// ─── Log ────────────────────────────────────────────────────────────────────

/** One line of `.vigia/log/*.jsonl`. */
export interface LogEntry {
  /** ISO 8601. */
  ts: string;
  sessionId?: string;
  ide: Ide;
  kind: EventKind;
  /** Command or file that triggered the event. */
  target?: string;
  action: Decision['action'];
  ruleIds: string[];
  suppressedRuleIds: string[];
  latencyMs: number;
}

// ─── Configuration ──────────────────────────────────────────────────────────

export interface VigiaConfig {
  packs: string[];
  packages: {
    minReleaseAgeHours: number;
    blockInstallScripts: 'deny' | 'warn' | 'off';
    /** Explicit exceptions: always with a reason. */
    allow: { name: string; reason: string }[];
  };
  rules: {
    disabled: string[];
    /** Days before `vigia check` and `vigia report` say the shipped rules are old (default 30, 0 = never). */
    maxAgeDays?: number;
  };
  protectedPaths: string[];
  /** Phase gate: folders that can't be edited without `specs/<feature>/plan.md`. */
  phase?: { protectedDirs: string[] };
  sources: {
    osv: boolean;
    /** How long an OSV answer is reused, in hours (default 24). 0 = always ask OSV. */
    osvCacheHours?: number;
  };
  /** Total budget per event. If a check exceeds it, its `onError` applies. */
  timeoutMs: number;
  /** Overrides `Check.onError` by check id, e.g. `{ pkg: 'allow' }` on a network without registry access. */
  onError?: Record<string, OnError>;
}

// ─── Rules pack (Phase 2, #49) ──────────────────────────────────────────────

/** Rules pack format this engine reads. A pack with a higher `schema` needs a newer Vigía. */
export const RULES_PACK_SCHEMA = 1;

/**
 * Restrictions that ship apart from the engine (`@vigia-tgd/rules`) and that `vigia update`
 * refreshes. Data only, and additive: a rule can add a finding, never allow or disable anything.
 */
export interface RulesPack {
  schema: number;
  /** Semantic version of the pack. */
  version: string;
  /** `YYYY-MM-DD`: when the rules were last reviewed. Drives the freshness warning. */
  cutDate: string;
  /** Matched against the shell command on `pre-shell`. */
  commands: PatternRule[];
  /** Matched against the content the agent writes on `pre-edit` and `post-edit`. */
  code: CodeRule[];
  /** Packages that must not be installed (malicious, hijacked, abandoned). */
  packages: BlockedPackage[];
}

export interface PatternRule {
  /** `intel/<name>`: the prefix keeps them apart from the engine's own rules. */
  id: string;
  /** JavaScript regular expression, without delimiters. */
  pattern: string;
  /** Only `i`, `m`, `s` and `u`. */
  flags?: string;
  severity: Severity;
  message: string;
  fix?: string;
  cwe?: `CWE-${number}`;
}

export interface CodeRule extends PatternRule {
  /** Lowercase, with a dot (`.ts`). Undefined = any file. */
  fileExtensions?: string[];
}

export interface BlockedPackage {
  ecosystem: Ecosystem;
  name: string;
  /** Exact versions. Undefined or empty = every version. */
  versions?: string[];
  severity: Severity;
  /** Why it is blocked, addressed to the model. */
  reason: string;
  fix?: string;
  /** Advisory or write-up, e.g. an OSV id or a URL. */
  reference?: string;
}
