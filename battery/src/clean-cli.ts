import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type CleanSuite, renderReport, runSuite } from './clean.js';
import { startMockRegistry } from './mock-registry.js';
import { saveResults } from './results.js';

/**
 * `pnpm battery [--offline] [--warm]` (F13): runs the 10 clean tasks against the built CLI and saves
 * the result in `battery/results/`. Without `--offline` it uses the real registry, PyPI and OSV.
 * `--warm` runs each task once before measuring it, so OSV and the registry answer from the cache,
 * as they do in a project that already uses Vigía (CA10 with a slow OSV, #98).
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const offline = process.argv.includes('--offline');
const warm = process.argv.includes('--warm');
const suite = JSON.parse(await readFile(here('../clean/tasks.json'), 'utf8')) as CleanSuite;
const bin = here('../../packages/cli/dist/bin.js');

const mock = offline ? await startMockRegistry(suite.packages) : undefined;
const env = mock
  ? {
      VIGIA_NPM_REGISTRY_URL: `${mock.url}/npm`,
      VIGIA_PYPI_URL: `${mock.url}/pypi`,
      VIGIA_OSV_URL: `${mock.url}/osv`,
    }
  : {};
try {
  const report = await runSuite(suite, { bin, env, mode: offline ? 'offline' : 'live', warm });
  const text = renderReport(report);
  const stamp = report.date.slice(0, 10);
  const name = `clean-${stamp}-${report.mode}${report.warm ? '-warm' : ''}`;
  await saveResults(here('../results/'), name, text, report);
  console.log(text);
  process.exitCode = report.pass ? 0 : 1;
} finally {
  await mock?.close();
}
