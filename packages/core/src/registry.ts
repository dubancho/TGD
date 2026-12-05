import type { Ecosystem, PackageInfo, PackageRegistry, PublishedVersion } from '@vigia/contracts';

/** Subconjunto de `fetch` que usan los clientes; se inyecta en pruebas. */
export type Fetch = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}>;

interface Packument {
  'dist-tags'?: Record<string, string>;
  time?: Record<string, string>;
  versions?: Record<string, { scripts?: Record<string, string>; hasInstallScript?: boolean }>;
}

const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];

/** Cliente del registro npm. Usa el packument completo porque es el único que trae fechas de publicación. */
export class NpmRegistry implements PackageRegistry {
  readonly #base: string;
  readonly #fetch: Fetch;

  constructor(options: { baseUrl?: string; fetch?: Fetch } = {}) {
    this.#base = (options.baseUrl ?? 'https://registry.npmjs.org').replace(/\/$/, '');
    this.#fetch = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  }

  async lookup(ecosystem: Ecosystem, name: string): Promise<PackageInfo> {
    if (ecosystem !== 'npm') throw new Error(`NpmRegistry no atiende ${ecosystem}`);
    const res = await this.#fetch(`${this.#base}/${name.replace('/', '%2F')}`, {
      headers: { accept: 'application/json' },
    });
    if (res.status === 404) return { ecosystem, name, exists: false, versions: {} };
    if (!res.ok) throw new Error(`registro npm respondió ${res.status} para ${name}`);
    return toPackageInfo(name, (await res.json()) as Packument);
  }
}

export function toPackageInfo(name: string, doc: Packument): PackageInfo {
  const versions: Record<string, PublishedVersion> = {};
  for (const [version, manifest] of Object.entries(doc.versions ?? {})) {
    const publishedAt = doc.time?.[version];
    if (!publishedAt) continue;
    versions[version] = {
      version,
      publishedAt,
      hasInstallScripts:
        manifest.hasInstallScript === true ||
        INSTALL_SCRIPTS.some((s) => manifest.scripts?.[s] !== undefined),
    };
  }
  const latest = doc['dist-tags']?.latest;
  return { ecosystem: 'npm', name, exists: true, ...(latest ? { latest } : {}), versions };
}
