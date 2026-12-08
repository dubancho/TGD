import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/** An old date: no simulated version falls under the 48 h rule. */
const OLD = '2024-01-01T00:00:00.000Z';

/** A published version. `ageHours` simulates a fresh release (`pkg/too-new`). */
export interface MockVersion {
  version: string;
  ageHours?: number;
}

/** A package: its latest version as text, or every version it has (the last one is `latest`). */
export type MockPackage = string | MockVersion[];

/** Known advisory for one exact version, as OSV returns it. */
export interface MockVuln {
  ecosystem: 'npm' | 'pypi';
  name: string;
  version: string;
  id: string;
  severity: 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL';
  fixed?: string;
}

export interface MockCatalog {
  npm: Record<string, MockPackage>;
  pypi: Record<string, MockPackage>;
  vulns?: MockVuln[];
}

const versionsOf = (p: MockPackage): MockVersion[] =>
  typeof p === 'string' ? [{ version: p }] : p;

/**
 * Simulated npm registry, PyPI and OSV to run the battery without network (CI). They only know the
 * packages in the battery catalog; any other name answers 404, and OSV only knows `vulns`.
 */
export async function startMockRegistry(
  catalog: MockCatalog,
  now: number = Date.now(),
): Promise<{ url: string; close: () => Promise<void> }> {
  const publishedAt = (v: MockVersion) =>
    v.ageHours === undefined ? OLD : new Date(now - v.ageHours * 3_600_000).toISOString();

  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && path === '/osv/v1/query') {
      let body = '';
      req.on('data', (d) => {
        body += d;
      });
      req.on('end', () => send(200, osvAnswer(catalog.vulns ?? [], body)));
      return;
    }
    const pypi = /^\/pypi\/pypi\/([^/]+)\/json$/.exec(path);
    if (pypi) {
      const pkg = catalog.pypi[pypi[1] ?? ''];
      if (!pkg) return send(404, {});
      const versions = versionsOf(pkg);
      return send(200, {
        info: { version: versions.at(-1)?.version },
        releases: Object.fromEntries(
          versions.map((v) => [
            v.version,
            [{ upload_time_iso_8601: publishedAt(v), yanked: false }],
          ]),
        ),
      });
    }
    const name = path.replace(/^\/npm\//, '');
    const pkg = catalog.npm[name];
    if (!path.startsWith('/npm/') || !pkg) return send(404, {});
    const versions = versionsOf(pkg);
    return send(200, {
      name,
      'dist-tags': { latest: versions.at(-1)?.version },
      versions: Object.fromEntries(versions.map((v) => [v.version, { name, version: v.version }])),
      time: Object.fromEntries(versions.map((v) => [v.version, publishedAt(v)])),
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

const OSV_ECOSYSTEM = { npm: 'npm', pypi: 'PyPI' } as const;

/** `POST /v1/query` with `{ package: { name, ecosystem }, version }`. */
function osvAnswer(vulns: MockVuln[], body: string): unknown {
  let query: { package?: { name?: string; ecosystem?: string }; version?: string } = {};
  try {
    query = JSON.parse(body);
  } catch {
    return {};
  }
  const hits = vulns.filter(
    (v) =>
      v.name === query.package?.name &&
      OSV_ECOSYSTEM[v.ecosystem] === query.package?.ecosystem &&
      v.version === query.version,
  );
  if (hits.length === 0) return {};
  return {
    vulns: hits.map((v) => ({
      id: v.id,
      summary: `Simulated advisory for ${v.name}@${v.version}`,
      database_specific: { severity: v.severity },
      affected: [
        {
          package: { name: v.name, ecosystem: OSV_ECOSYSTEM[v.ecosystem] },
          ranges: [
            {
              type: 'SEMVER',
              events: [{ introduced: '0' }, ...(v.fixed ? [{ fixed: v.fixed }] : [])],
            },
          ],
        },
      ],
    })),
  };
}
