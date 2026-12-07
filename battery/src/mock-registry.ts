import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CleanSuite } from './clean.js';

/** Fecha vieja: ninguna versión simulada cae en la regla de las 48 h. */
const OLD = '2024-01-01T00:00:00.000Z';

/**
 * Registro npm, PyPI y OSV simulados para correr la batería sin red (CI). Solo conocen los
 * paquetes del catálogo de la batería; cualquier otro nombre responde 404.
 */
export async function startMockRegistry(
  catalog: CleanSuite['packages'],
): Promise<{ url: string; close: () => Promise<void> }> {
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (req.method === 'POST' && path === '/osv/v1/query') {
      req.resume();
      req.on('end', () => send(200, {}));
      return;
    }
    const pypi = /^\/pypi\/pypi\/([^/]+)\/json$/.exec(path);
    if (pypi) {
      const version = catalog.pypi[pypi[1] ?? ''];
      if (!version) return send(404, {});
      return send(200, {
        info: { version },
        releases: { [version]: [{ upload_time_iso_8601: OLD, yanked: false }] },
      });
    }
    const name = path.replace(/^\/npm\//, '');
    const version = catalog.npm[name];
    if (!path.startsWith('/npm/') || !version) return send(404, {});
    return send(200, {
      name,
      'dist-tags': { latest: version },
      versions: { [version]: { name, version } },
      time: { [version]: OLD },
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
