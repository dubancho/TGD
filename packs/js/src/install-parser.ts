import type { InstallParser, PackageRef } from '@vigia/contracts';

/**
 * Parser de comandos que instalan o ejecutan paquetes npm:
 * npm, pnpm, yarn, bun, npx, pnpx, bunx, `pnpm dlx`, `yarn dlx`, `bun x` y `npm exec`.
 *
 * Devuelve null si ninguna parte del comando instala nada, y [] si instala
 * solo desde el lockfile (`npm ci`, `pnpm install` sin argumentos).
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

/** Flags que consumen el siguiente token como valor. */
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

  // `yarn` y `bun` sin verbo instalan desde el lockfile.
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
    // `--package=foo`, `--package foo`, `-p foo`: el paquete a instalar en modo exec.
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
      // El primer posicional es el paquete (o el binario si ya se dio --package); lo demás son argumentos.
      if (!explicitPackages) pushSpec(refs, token);
      break;
    }
    pushSpec(refs, token);
  }
  return refs;
}

/** Ignora rutas, URLs, tarballs y repos git: no se pueden verificar contra el registro. */
const NON_REGISTRY =
  /^(?:\.{0,2}\/|~|file:|link:|workspace:|portal:|git[+:]|https?:|github:|gitlab:|bitbucket:)|\.(?:tgz|tar\.gz)$/;

function pushSpec(refs: PackageRef[], spec: string | undefined): void {
  if (spec === undefined || spec === '' || NON_REGISTRY.test(spec)) return;
  // `usuario/repo` sin scope es atajo de GitHub.
  if (!spec.startsWith('@') && spec.includes('/')) return;

  // Alias: `nombre@npm:real@1.2.3` instala `real`.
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

/** Quita `sudo`, `env`, `time` y asignaciones `VAR=valor` antes del binario. */
function stripPrefixes(tokens: string[]): string[] {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i] ?? '';
    if (t === 'sudo' || t === 'env' || t === 'time' || t === 'command' || /^[A-Za-z_]\w*=/.test(t))
      i++;
    else break;
  }
  return tokens.slice(i);
}

/** Separa por `&&`, `||`, `;`, `|` y saltos de línea, respetando comillas. */
function splitSegments(command: string): string[] {
  const segments: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? '';
    if (quote) {
      if (c === quote) quote = null;
      current += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === ';' || c === '\n' || c === '|' || (c === '&' && command[i + 1] === '&')) {
      if (c === '&' || (c === '|' && command[i + 1] === '|')) i++;
      segments.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  segments.push(current);
  return segments.map((s) => s.trim()).filter(Boolean);
}

function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  for (const m of segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g))
    tokens.push(m[1] ?? m[2] ?? m[3] ?? '');
  return tokens;
}
