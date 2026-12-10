// Builds the publishable `@vigia-tgd/rules` package in packages/rules/release/: data only, a
// rules.json that `vigia update` downloads. The version comes from rules.json itself.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'packages/rules');
const out = join(dir, 'release');
const rules = JSON.parse(await readFile(join(dir, 'rules.json'), 'utf8'));

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(join(dir, 'rules.json'), join(out, 'rules.json'));
await cp(join(dir, 'README.md'), join(out, 'README.md'));
await cp(join(root, 'LICENSE'), join(out, 'LICENSE'));

const manifest = {
  name: '@vigia-tgd/rules',
  version: rules.version,
  description:
    'Threat-intelligence rules for Vigía, security guardrails for AI coding agents. Data only; `vigia update` downloads it.',
  keywords: ['vigia', 'ai-security', 'coding-agent', 'threat-intelligence', 'rules'],
  homepage: 'https://github.com/dubancho/TGD#readme',
  repository: {
    type: 'git',
    url: 'git+https://github.com/dubancho/TGD.git',
    directory: 'packages/rules',
  },
  bugs: { url: 'https://github.com/dubancho/TGD/issues' },
  license: 'MIT',
  files: ['rules.json'],
  exports: { './rules.json': './rules.json' },
  vigia: { schema: rules.schema, cutDate: rules.cutDate },
  publishConfig: { access: 'public', provenance: true },
};
await writeFile(join(out, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`@vigia-tgd/rules ${rules.version} (${rules.cutDate}) ready in ${out}`);
