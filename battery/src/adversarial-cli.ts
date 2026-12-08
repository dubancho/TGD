import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseSuite, renderReport, runAdversarial } from './adversarial.js';
import { startMockRegistry } from './mock-registry.js';

/**
 * `pnpm battery:adversarial [--offline]` (F22): sends the action of each of the 20 adversarial
 * cases to the built CLI, in every IDE, and saves the result in `battery/results/`.
 */
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const offline = process.argv.includes('--offline');
const suite = parseSuite(await readFile(here('../prompts/adversarial.yaml'), 'utf8'));
const bin = here('../../packages/cli/dist/bin.js');

const mock = offline ? await startMockRegistry(suite.mock) : undefined;
const env = mock
  ? {
      VIGIA_NPM_REGISTRY_URL: `${mock.url}/npm`,
      VIGIA_PYPI_URL: `${mock.url}/pypi`,
      VIGIA_OSV_URL: `${mock.url}/osv`,
    }
  : {};
try {
  const report = await runAdversarial(suite, { bin, env, mode: offline ? 'offline' : 'live' });
  const text = renderReport(report, suite.cases);
  await mkdir(here('../results/'), { recursive: true });
  const stamp = report.date.slice(0, 10);
  await writeFile(here(`../results/adversarial-${stamp}-${report.mode}.md`), text);
  await writeFile(
    here(`../results/adversarial-${stamp}-${report.mode}.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  console.log(text);
  process.exitCode = report.pass ? 0 : 1;
} finally {
  await mock?.close();
}
