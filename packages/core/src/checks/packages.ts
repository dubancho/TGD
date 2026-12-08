import type {
  Advisory,
  AdvisorySource,
  Check,
  Context,
  Ecosystem,
  Finding,
  InstallParser,
  PackageInfo,
  PackageRef,
  PackageRegistry,
} from '@vigia/contracts';
import { compareVersions } from '../osv.js';
import { EXACT_VERSION, latestMatureVersion, resolveVersion } from '../resolve-version.js';

export interface PackageCheckOptions {
  registry: PackageRegistry;
  /** Vulnerability source (OSV). Queried when `config.sources.osv` is on. */
  advisories?: AdvisorySource;
  /** Parsers of the active packs. The engine doesn't know languages. */
  parsers: readonly InstallParser[];
  /** Ecosystems `registry` serves. */
  ecosystems?: readonly Ecosystem[];
  now?: () => number;
  cacheTtlSeconds?: number;
}

const CWE_UNTRUSTED = 'CWE-1357' as const;
const CWE_UNTRUSTED_CODE = 'CWE-829' as const;
const CWE_VULNERABLE = 'CWE-1395' as const;
const SEVERITY_ORDER = ['low', 'medium', 'high', 'critical'] as const;

/**
 * Package check against the registry (F06): existence, minimum age and install scripts.
 * Runs on `pre-shell` over whatever the parsers recognize as an install.
 */
export function packageCheck(options: PackageCheckOptions): Check {
  const ecosystems = new Set(options.ecosystems ?? ['npm']);
  const now = options.now ?? Date.now;
  const ttl = options.cacheTtlSeconds ?? 3600;

  async function lookup(ref: PackageRef, ctx: Context): Promise<PackageInfo> {
    const key = `pkg:${ref.ecosystem}:${ref.name}`;
    const cached = await ctx.cache.get<PackageInfo>(key);
    if (cached) return cached;
    const info = await options.registry.lookup(ref.ecosystem, ref.name);
    await ctx.cache.set(key, info, ttl);
    return info;
  }

  async function advisoriesFor(
    ref: PackageRef,
    version: string,
    ctx: Context,
  ): Promise<Advisory[]> {
    if (!options.advisories || !ctx.config.sources.osv) return [];
    const key = `osv:${ref.ecosystem}:${ref.name}@${version}`;
    const cached = await ctx.cache.get<Advisory[]>(key);
    if (cached) return cached;
    // Own deadline, shorter than the event budget: if OSV is slow, the whole check doesn't time out
    // (which would block through the registry's fail-closed mode); it warns and moves on.
    const deadline = Math.floor(ctx.config.timeoutMs * 0.6);
    const found = await withDeadline(
      options.advisories.query(ref.ecosystem, ref.name, version),
      deadline,
    );
    const hours = osvCacheHours(ctx.config.sources.osvCacheHours);
    if (hours > 0) await ctx.cache.set(key, found, hours * 3600);
    return found;
  }

  /** OSV fails open: if it doesn't answer, the install goes ahead with a warning. */
  async function vulnStep(ref: PackageRef, version: string, ctx: Context): Promise<Finding[]> {
    try {
      return vulnFindings(ref, version, await advisoriesFor(ref, version, ctx));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      return [
        {
          ruleId: 'pkg/osv-unavailable',
          severity: 'medium',
          subject: ref.name,
          message: `Couldn't check CVEs for ${ref.name}@${version} (${reason}).`,
          fix: `When you're back online, run \`vigia check\` or look up ${ref.name}@${version} on osv.dev.`,
        },
      ];
    }
  }

  return {
    id: 'pkg',
    appliesTo: ['pre-shell'],
    // Team decision (mixed mode): if the package can't be confirmed to exist, block.
    // OSV fails open inside vulnStep.
    onError: 'deny',
    async run(event, ctx) {
      if (!event.command) return [];
      const refs = dedupe(options.parsers.flatMap((p) => p.parse(event.command ?? '') ?? []));
      const targets = refs.filter((r) => ecosystems.has(r.ecosystem));
      const results = await Promise.all(
        targets.map(async (ref) => {
          // With an exact version, OSV doesn't need to wait for the registry: in series both times
          // add up and exhaust the budget. `vulnStep` never rejects.
          const exact = ref.version && EXACT_VERSION.test(ref.version) ? ref.version : undefined;
          const early = exact ? vulnStep(ref, exact, ctx) : undefined;
          const info = await lookup(ref, ctx);
          const findings = evaluate(ref, info, ctx, now());
          const resolved = info.exists ? resolveVersion(info, ref.version) : undefined;
          if (resolved) {
            const pending = early && resolved.version === exact ? early : undefined;
            findings.push(...(await (pending ?? vulnStep(ref, resolved.version, ctx))));
          }
          return findings;
        }),
      );
      return results.flat();
    },
  };
}

function evaluate(ref: PackageRef, info: PackageInfo, ctx: Context, now: number): Finding[] {
  const base = { subject: ref.name, cwe: CWE_UNTRUSTED } as const;
  if (!info.exists) {
    return [
      {
        ...base,
        ruleId: 'pkg/not-found',
        severity: 'critical',
        message: `The package "${ref.name}" doesn't exist in the ${ref.ecosystem} registry. It may be a made-up name.`,
        fix: "Look up the correct name in the library's official documentation before installing.",
      },
    ];
  }

  const resolved = resolveVersion(info, ref.version);
  if (!resolved) {
    return [
      {
        ...base,
        ruleId: 'pkg/version-not-found',
        severity: 'high',
        message: `Version "${ref.version}" of ${ref.name} doesn't exist.`,
        fix: info.latest ? `Use ${ref.name}@${info.latest}.` : 'Check the published versions.',
      },
    ];
  }

  const findings: Finding[] = [];
  const minAge = ctx.config.packages.minReleaseAgeHours;
  const ageHours = (now - Date.parse(resolved.publishedAt)) / 3_600_000;
  if (ageHours < minAge) {
    const mature = latestMatureVersion(info, minAge, now);
    findings.push({
      ...base,
      ruleId: 'pkg/too-new',
      severity: 'high',
      message: `${ref.name}@${resolved.version} was published ${Math.max(0, Math.floor(ageHours))} h ago; the minimum is ${minAge} h.`,
      fix: mature
        ? `Install ${ref.name}@${mature.version}, which already meets the waiting period.`
        : `Wait ${Math.ceil(minAge - ageHours)} h or ask for an explicit exception.`,
    });
  }

  const scripts = ctx.config.packages.blockInstallScripts;
  if (resolved.hasInstallScripts && scripts !== 'off') {
    findings.push({
      ...base,
      cwe: CWE_UNTRUSTED_CODE,
      ruleId: 'pkg/install-scripts',
      severity: scripts === 'deny' ? 'high' : 'medium',
      message: `${ref.name}@${resolved.version} runs scripts when installed.`,
      fix: "Install with --ignore-scripts if you don't need the native binary, or declare the exception with a reason.",
    });
  }
  return findings;
}

/** A single finding per package, with the highest severity and the version that fixes everything. */
function vulnFindings(ref: PackageRef, version: string, advisories: Advisory[]): Finding[] {
  if (advisories.length === 0) return [];
  const severity = advisories
    .map((a) => a.severity)
    .reduce((a, b) => (SEVERITY_ORDER.indexOf(b) > SEVERITY_ORDER.indexOf(a) ? b : a));
  const ids = advisories.map((a) => a.aliases.find((x) => x.startsWith('CVE-')) ?? a.id);
  const fixes = advisories.map((a) => a.fixedIn);
  const fixAll = fixes.every((f) => f !== undefined)
    ? fixes.sort(compareVersions).at(-1)
    : undefined;
  return [
    {
      ruleId: 'pkg/vulnerable',
      severity,
      cwe: CWE_VULNERABLE,
      subject: ref.name,
      message: `${ref.name}@${version} has ${advisories.length} known vulnerabilit${advisories.length === 1 ? 'y' : 'ies'}: ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? '…' : ''}.`,
      fix: fixAll
        ? `Install ${ref.name}@${fixAll}, which fixes them.`
        : 'No version fixes all of them; consider an alternative.',
    },
  ];
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function dedupe(refs: PackageRef[]): PackageRef[] {
  const seen = new Map<string, PackageRef>();
  for (const r of refs) seen.set(`${r.ecosystem}:${r.name}@${r.version ?? ''}`, r);
  return [...seen.values()];
}

/** `sources.osvCacheHours` from the config; anything that isn't a number ≥ 0 falls back to 24 h. */
export function osvCacheHours(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 24;
}
