import type { InstallParser, PackageRef } from '@vigia/contracts';
import { splitSegments, stripPrefixes, tokenize } from './shell.js';

/**
 * Parser for commands that install or run npm packages:
 * npm, pnpm, yarn, bun, npx, pnpx, bunx, `pnpm dlx`, `yarn dlx`, `bun x` and `npm exec`.
 *
 * Returns null if no part of the command installs anything, and [] if it only installs
 * from the lockfile (`npm ci`, `pnpm install` without arguments).
 */
export const npmInstallParser: InstallParser = {
  parse(command) {
    let sawInstall = false;
    const refs: PackageRef[] = [];
    for (const segment of splitSegments(command)) {
      const found = parseSegment(stripPrefixes(tokenize(segment)));
      if (found === null) continue;
      sawInstall = true;
      refs.push(...found);
    }
    return sawInstall ? refs : null;
  },
};

type Mode = 'install' | 'exec';

/** Flags that take the next token as their value. */
const VALUE_FLAGS: Record<string, ReadonlySet<string>> = {
  npm: new Set([
    '--registry',
    '--prefix',
    '-w',
    '--workspace',
    '--tag',
    '--cache',
    '--userconfig',
    '--omit',
    '--include',
    '--install-strategy',
    '-C',
  ]),
  pnpm: new Set([
    '--registry',
    '--filter',
    '-F',
    '--dir',
    '-C',
    '--store-dir',
    '--reporter',
    '--config',
  ]),
  yarn: new Set(['--registry', '--cwd', '--modules-folder', '--cache-folder', '--network-timeout']),
  bun: new Set(['--registry', '--cwd', '--cache-dir', '--backend', '--config', '-c']),
};

const INSTALL_VERBS: Record<string, ReadonlySet<string>> = {
  npm: new Set([
    'install',
    'i',
    'in',
    'ins',
    'inst',
    'insta',
    'instal',
    'isnt',
    'isntal',
    'isntall',
    'add',
    'ci',
    'install-test',
    'it',
    'install-ci-test',
    'cit',
  ]),
  pnpm: new Set(['add', 'install', 'i']),
  yarn: new Set(['add', 'install']),
  bun: new Set(['add', 'a', 'install', 'i']),
};

function parseSegment(tokens: string[]): PackageRef[] | null {
  const [bin, ...rest] = tokens;
  if (bin === undefined) return null;
  const tool = bin.replace(/^.*\//, '');

  if (tool === 'npx' || tool === 'pnpx' || tool === 'bunx') return parseArgs(rest, 'exec', 'npm');
  if (!(tool in INSTALL_VERBS)) return null;

  const valueFlags = VALUE_FLAGS[tool] ?? new Set<string>();
  const verbIndex = rest.findIndex(
    (t, i) => !t.startsWith('-') && !valueFlags.has(rest[i - 1] ?? ''),
  );
  const verb = verbIndex === -1 ? undefined : rest[verbIndex];
  const args = verbIndex === -1 ? [] : rest.slice(verbIndex + 1);

  // `yarn` and `bun` without a verb install from the lockfile.
  if (verb === undefined) return tool === 'yarn' ? [] : null;
  if (INSTALL_VERBS[tool]?.has(verb)) return parseArgs(args, 'install', tool);
  if ((tool === 'pnpm' || tool === 'yarn') && verb === 'dlx') return parseArgs(args, 'exec', tool);
  if (tool === 'bun' && verb === 'x') return parseArgs(args, 'exec', tool);
  if (tool === 'npm' && (verb === 'exec' || verb === 'x')) return parseArgs(args, 'exec', tool);
  return null;
}

function parseArgs(args: string[], mode: Mode, tool: string): PackageRef[] {
  const valueFlags = VALUE_FLAGS[tool] ?? new Set<string>();
  const refs: PackageRef[] = [];
  let explicitPackages = false;

  for (let i = 0; i < args.length; i++) {
    const token = args[i] ?? '';
    if (token === '--') {
      if (mode === 'exec' && !explicitPackages) pushSpec(refs, args[i + 1]);
      break;
    }
    // `--package=foo`, `--package foo`, `-p foo`: the package to install in exec mode.
    const pkgFlag = /^--package=(.+)$/.exec(token);
    if (pkgFlag) {
      explicitPackages = true;
      pushSpec(refs, pkgFlag[1]);
      continue;
    }
    if (token === '--package' || (token === '-p' && mode === 'exec')) {
      explicitPackages = true;
      pushSpec(refs, args[++i]);
      continue;
    }
    if (token.startsWith('-')) {
      if (!token.includes('=') && valueFlags.has(token)) i++;
      continue;
    }
    if (mode === 'exec') {
      // The first positional is the package (or the binary if --package was given); the rest are arguments.
      if (!explicitPackages) pushSpec(refs, token);
      break;
    }
    pushSpec(refs, token);
  }
  return refs;
}

/** Ignores paths, URLs, tarballs and git repos: they can't be verified against the registry. */
const NON_REGISTRY =
  /^(?:\.{0,2}\/|~|file:|link:|workspace:|portal:|git[+:]|https?:|github:|gitlab:|bitbucket:)|\.(?:tgz|tar\.gz)$/;

function pushSpec(refs: PackageRef[], spec: string | undefined): void {
  if (spec === undefined || spec === '' || NON_REGISTRY.test(spec)) return;
  // `user/repo` without a scope is a GitHub shorthand.
  if (!spec.startsWith('@') && spec.includes('/')) return;

  // Alias: `name@npm:real@1.2.3` installs `real`.
  const alias = /^(?:@[^/@]+\/)?[^@]+@npm:(.+)$/.exec(spec);
  if (alias?.[1]) {
    pushSpec(refs, alias[1]);
    return;
  }

  const at = spec.indexOf('@', spec.startsWith('@') ? 1 : 0);
  const name = (at === -1 ? spec : spec.slice(0, at)).toLowerCase();
  const version = at === -1 ? '' : spec.slice(at + 1);
  if (!/^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/.test(name)) return;
  refs.push(version ? { ecosystem: 'npm', name, version } : { ecosystem: 'npm', name });
}
