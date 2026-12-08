import type { Advisory, AdvisorySource, Ecosystem, Severity } from '@vigia/contracts';
import type { Fetch } from './registry.js';

interface OsvVuln {
  id: string;
  aliases?: string[];
  /** Set when the advisory was retracted (false positive, disputed). OSV still returns it. */
  withdrawn?: string;
  summary?: string;
  details?: string;
  database_specific?: { severity?: string };
  affected?: {
    package?: { name?: string; ecosystem?: string };
    ranges?: { type?: string; events?: { introduced?: string; fixed?: string }[] }[];
  }[];
}

const ECOSYSTEM: Record<Ecosystem, string> = { npm: 'npm', pypi: 'PyPI' };

/** OSV.dev client (`POST /v1/query`). No cache of its own: the caller adds one through `ctx.cache`. */
export class OsvClient implements AdvisorySource {
  readonly #base: string;
  readonly #fetch: Fetch;

  constructor(options: { baseUrl?: string; fetch?: Fetch } = {}) {
    this.#base = (options.baseUrl ?? 'https://api.osv.dev').replace(/\/$/, '');
    this.#fetch = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  }

  async query(ecosystem: Ecosystem, name: string, version: string): Promise<Advisory[]> {
    const vulns: OsvVuln[] = [];
    let pageToken: string | undefined;
    do {
      const body = {
        package: { name, ecosystem: ECOSYSTEM[ecosystem] },
        version,
        ...(pageToken ? { page_token: pageToken } : {}),
      };
      const res = await this.#fetch(`${this.#base}/v1/query`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`OSV answered ${res.status} for ${name}@${version}`);
      const page = (await res.json()) as { vulns?: OsvVuln[]; next_page_token?: string };
      vulns.push(...(page.vulns ?? []));
      pageToken = page.next_page_token;
    } while (pageToken);
    // A withdrawn advisory isn't a vulnerability: blocking on it would be a false positive.
    return vulns.filter((v) => !v.withdrawn).map((v) => toAdvisory(v, name, version));
  }
}

export function toAdvisory(v: OsvVuln, name: string, version: string): Advisory {
  const fixed = (v.affected ?? [])
    .filter((a) => a.package?.name === undefined || a.package.name === name)
    .flatMap((a) => a.ranges ?? [])
    .flatMap((r) => r.events ?? [])
    .map((e) => e.fixed)
    .filter((f): f is string => f !== undefined && compareVersions(f, version) > 0)
    .sort(compareVersions);
  return {
    id: v.id,
    aliases: v.aliases ?? [],
    summary: v.summary ?? v.details?.split('\n')[0]?.slice(0, 160) ?? v.id,
    severity: toSeverity(v.database_specific?.severity),
    ...(fixed[0] ? { fixedIn: fixed[0] } : {}),
  };
}

/** GHSA uses LOW, MODERATE, HIGH and CRITICAL. Without data, `medium`: warn without blocking. */
function toSeverity(raw: string | undefined): Severity {
  switch (raw?.toUpperCase()) {
    case 'LOW':
      return 'low';
    case 'HIGH':
      return 'high';
    case 'CRITICAL':
      return 'critical';
    default:
      return 'medium';
  }
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
