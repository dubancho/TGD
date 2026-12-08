import type { Ecosystem, PackageInfo, PackageRegistry, PublishedVersion } from '@vigia/contracts';
import type { Fetch } from './registry.js';

interface PypiFile {
  upload_time_iso_8601?: string;
  yanked?: boolean;
}

interface PypiDocument {
  info?: { version?: string };
  releases?: Record<string, PypiFile[]>;
}

/**
 * PyPI client (`GET /pypi/<name>/json`). 404 = doesn't exist. Each version's date is the date
 * of its first uploaded file; versions without files or yanked versions are skipped.
 * PyPI doesn't expose install scripts: `hasInstallScripts` is always false.
 */
export class PyPiRegistry implements PackageRegistry {
  readonly #base: string;
  readonly #fetch: Fetch;

  constructor(options: { baseUrl?: string; fetch?: Fetch } = {}) {
    this.#base = (options.baseUrl ?? 'https://pypi.org').replace(/\/$/, '');
    this.#fetch = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  }

  async lookup(ecosystem: Ecosystem, name: string): Promise<PackageInfo> {
    if (ecosystem !== 'pypi') throw new Error(`PyPiRegistry doesn't serve ${ecosystem}`);
    const res = await this.#fetch(`${this.#base}/pypi/${encodeURIComponent(name)}/json`, {
      headers: { accept: 'application/json' },
    });
    if (res.status === 404) return { ecosystem, name, exists: false, versions: {} };
    if (!res.ok) throw new Error(`PyPI answered ${res.status} for ${name}`);
    return toPypiPackageInfo(name, (await res.json()) as PypiDocument);
  }
}

export function toPypiPackageInfo(name: string, doc: PypiDocument): PackageInfo {
  const versions: Record<string, PublishedVersion> = {};
  for (const [version, files] of Object.entries(doc.releases ?? {})) {
    const live = files.filter((f) => !f.yanked && f.upload_time_iso_8601);
    const first = live.map((f) => f.upload_time_iso_8601 as string).sort()[0];
    if (!first) continue;
    versions[version] = { version, publishedAt: first, hasInstallScripts: false };
  }
  const latest = doc.info?.version;
  return { ecosystem: 'pypi', name, exists: true, ...(latest ? { latest } : {}), versions };
}

/**
 * One registry per ecosystem behind the same port. Allows a single `packageCheck`
 * (id `pkg`, unique in the engine) for npm and PyPI.
 */
export class RegistryByEcosystem implements PackageRegistry {
  readonly #registries: Partial<Record<Ecosystem, PackageRegistry>>;

  constructor(registries: Partial<Record<Ecosystem, PackageRegistry>>) {
    this.#registries = registries;
  }

  get ecosystems(): Ecosystem[] {
    return Object.keys(this.#registries) as Ecosystem[];
  }

  /** `async` so an ecosystem without a registry arrives as a rejected promise, not a throw. */
  async lookup(ecosystem: Ecosystem, name: string): Promise<PackageInfo> {
    const registry = this.#registries[ecosystem];
    if (!registry) throw new Error(`No registry for ${ecosystem}`);
    return registry.lookup(ecosystem, name);
  }
}
