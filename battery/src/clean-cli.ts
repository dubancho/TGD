import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type CleanSuite, renderReport, runSuite } from './clean.js';
import { startMockRegistry } from './mock-registry.js';

/**
 * `pnpm battery [--offline]` (F13): runs the 10 clean tasks against the built CLI and saves
 * the result in `battery/results/`. Without `--offline` it uses the real registry, PyPI and OSV.
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const offline = process.argv.includes('--offline');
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
  const report = await runSuite(suite, { bin, env, mode: offline ? 'offline' : 'live' });
  const text = renderReport(report);
  await mkdir(here('../results/'), { recursive: true });
  const stamp = report.date.slice(0, 10);
  await writeFile(here(`../results/clean-${stamp}-${report.mode}.md`), text);
  await writeFile(
    here(`../results/clean-${stamp}-${report.mode}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(text);
  process.exitCode = report.pass ? 0 : 1;
} finally {
  await mock?.close();
}
