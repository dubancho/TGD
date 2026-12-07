import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { type Fetch, NpmRegistry, OsvClient } from '@vigia/core';
import { type DemoManifest, formatReport, verifyDemo } from './verify-demo.js';

const path = process.argv[2] ?? fileURLToPath(new URL('../demo-names.json', import.meta.url));
const manifest = JSON.parse(await readFile(path, 'utf8')) as DemoManifest;

if (manifest.inexistentes.length === 0) {
  console.error(`Sin nombres inventados en ${path}: completar la lista del guion.`);
  process.exit(2);
}

const fetch = globalThis.fetch as unknown as Fetch;
const results = await verifyDemo(manifest, {
  registry: new NpmRegistry({ fetch }),
  osv: new OsvClient({ fetch }),
  fetch,
});
console.log(formatReport(results, new Date().toISOString().slice(0, 10)));
process.exit(results.every((r) => r.ok) ? 0 : 1);
