// Builds the publishable `@vigia-tgd/cli` package (command: `vigia`) in packages/cli/release/.
// The workspace packages (@vigia/*) are bundled into one file, so npm users install a single
// package. Native and WASM parsers stay as regular dependencies.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'packages/cli');
const out = join(cli, 'release');
const EXTERNAL = ['oxc-parser', 'web-tree-sitter', 'tree-sitter-python'];

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'));
const manifest = await readJson(join(cli, 'package.json'));
const versionOf = async (pkgDir, name) => {
  const pkg = await readJson(join(root, pkgDir, 'package.json'));
  const range = pkg.dependencies?.[name];
  if (!range) throw new Error(`${name} is not a dependency of ${pkgDir}`);
  return range;
};

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'dist'), { recursive: true });

await build({
  entryPoints: [join(cli, 'src/bin.ts')],
  outfile: join(out, 'dist/bin.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external: EXTERNAL,
  legalComments: 'linked',
  // Bundled CommonJS dependencies (yaml) may call require().
  banner: {
    js: "import { createRequire as __vigiaRequire } from 'node:module';\nconst require = __vigiaRequire(import.meta.url);",
  },
  logLevel: 'warning',
});

// @vigia/templates reads its files relative to the bundle: dist/../tgd and dist/../ide.
for (const dir of ['tgd', 'ide'])
  await cp(join(root, 'packages/templates', dir), join(out, dir), { recursive: true });
await cp(join(root, 'LICENSE'), join(out, 'LICENSE'));
await cp(join(root, 'README.md'), join(out, 'README.md'));

const release = {
  name: manifest.name,
  version: manifest.version,
  description: manifest.description,
  keywords: manifest.keywords,
  homepage: manifest.homepage,
  repository: manifest.repository,
  bugs: manifest.bugs,
  license: manifest.license,
  type: 'module',
  bin: { vigia: 'dist/bin.js' },
  files: ['dist', 'tgd', 'ide'],
  engines: { node: '>=22' },
  publishConfig: { access: 'public', provenance: true },
  dependencies: {
    'oxc-parser': await versionOf('packs/js', 'oxc-parser'),
    'web-tree-sitter': await versionOf('packs/python', 'web-tree-sitter'),
    'tree-sitter-python': await versionOf('packs/python', 'tree-sitter-python'),
  },
};
await writeFile(join(out, 'package.json'), `${JSON.stringify(release, null, 2)}\n`);
console.log(`vigia ${release.version} ready in ${out}`);
