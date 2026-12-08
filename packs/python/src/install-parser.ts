import type { InstallParser, PackageRef } from '@vigia/contracts';

/**
 * Parser for commands that install or run PyPI packages:
 * `pip`, `pip3`, `python -m pip`, `uv add`, `uv pip install`, `uv tool install|run`, `uvx`,
 * `poetry add` and `pipx install|run`.
 *
 * Returns null if no part of the command installs anything, and [] if it only installs from
 * files (`pip install -r requirements.txt`, `uv sync`, `poetry install`).
 */
export const pipInstallParser: InstallParser = {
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

/** Flags that take the next token. `-e`/`--editable` too: it's always a path or URL. */
const VALUE_FLAGS = new Set([
  // pip
  '-r',
  '--requirement',
  '-c',
  '--constraint',
  '-e',
  '--editable',
  '-i',
  '--index-url',
  '--extra-index-url',
  '-f',
  '--find-links',
  '-t',
  '--target',
  '--prefix',
  '--root',
  '--src',
  '--platform',
  '--python-version',
  '--implementation',
  '--abi',
  '--upgrade-strategy',
  '--progress-bar',
  '--log',
  '--proxy',
  '--retries',
  '--timeout',
  '--cert',
  '--client-cert',
  '--cache-dir',
  '--trusted-host',
  // uv
  '-p',
  '--python',
  '--group',
  '--optional',
  '--extra',
  '--index',
  '--default-index',
  '--package',
  '--directory',
  '--project',
  '--branch',
  '--tag',
  '--rev',
  '--script',
  '--bounds',
  '--with',
  '--from',
  // poetry
  '-G',
  '--source',
  '-E',
  '--extras',
  '-C',
  '-P',
  // pipx
  '--spec',
  '--pip-args',
  '--suffix',
]);

function parseSegment(tokens: string[]): PackageRef[] | null {
  const [bin, ...rest] = tokens;
  if (bin === undefined) return null;
  const tool = bin.replace(/^.*\//, '');

  if (/^pip(?:3(?:\.\d+)?)?$/.test(tool)) return pipVerb(rest);
  if (/^python(?:3(?:\.\d+)?)?$/.test(tool) && rest[0] === '-m' && /^pip3?$/.test(rest[1] ?? ''))
    return pipVerb(rest.slice(2));
  if (tool === 'uvx') return parseArgs(rest, 'exec');
  if (tool === 'uv') return uvVerb(rest);
  if (tool === 'poetry') return verb(rest, { add: 'install', install: 'lock', sync: 'lock' });
  if (tool === 'pipx') return verb(rest, { install: 'install', run: 'exec' });
  return null;
}

function pipVerb(args: string[]): PackageRef[] | null {
  const i = firstPositional(args);
  if (i === -1 || args[i] !== 'install') return null;
  return parseArgs(args.slice(i + 1), 'install');
}

function uvVerb(args: string[]): PackageRef[] | null {
  const i = firstPositional(args);
  const v = args[i];
  const sub = args[i + 1];
  if (v === 'add') return parseArgs(args.slice(i + 1), 'install');
  if (v === 'sync') return [];
  if (v === 'pip' && sub === 'install') return parseArgs(args.slice(i + 2), 'install');
  if (v === 'pip' && sub === 'sync') return [];
  if (v === 'tool' && sub === 'install') return parseArgs(args.slice(i + 2), 'install');
  if (v === 'tool' && sub === 'run') return parseArgs(args.slice(i + 2), 'exec');
  return null;
}

/** `lock` = installs from the project's lockfile: no new packages to check. */
function verb(args: string[], verbs: Record<string, Mode | 'lock'>): PackageRef[] | null {
  const i = firstPositional(args);
  const mode = verbs[args[i] ?? ''];
  if (mode === undefined) return null;
  if (mode === 'lock') return [];
  return parseArgs(args.slice(i + 1), mode);
}

function firstPositional(args: string[]): number {
  return args.findIndex((t, i) => !t.startsWith('-') && !VALUE_FLAGS.has(args[i - 1] ?? ''));
}

function parseArgs(args: string[], mode: Mode): PackageRef[] {
  const refs: PackageRef[] = [];
  for (let i = 0; i < args.length; i++) {
    const token = args[i] ?? '';
    if (token === '--') break;
    // `uvx --from package binary`, `pipx run --spec package binary`: the package is the value.
    if ((token === '--from' || token === '--spec') && mode === 'exec') {
      pushSpec(refs, args[++i]);
      return refs;
    }
    if (token.startsWith('-')) {
      if (!token.includes('=') && VALUE_FLAGS.has(token)) i++;
      continue;
    }
    pushSpec(refs, token);
    // In exec mode, what follows the package are the program's arguments.
    if (mode === 'exec') break;
  }
  return refs;
}

/** Paths, URLs, files and repos: they can't be verified against the registry. */
const NON_REGISTRY =
  /^(?:\.{0,2}\/|~|file:|git\+|https?:|svn\+|hg\+|bzr\+)|\.(?:whl|tar\.gz|zip|tgz)$|^\.$/i;

function pushSpec(refs: PackageRef[], spec: string | undefined): void {
  if (spec === undefined || spec === '' || NON_REGISTRY.test(spec)) return;
  // `name @ https://…` (PEP 508 with a URL): it isn't in the registry.
  if (/\s@\s/.test(spec)) return;
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]*\])?\s*(.*)$/.exec(spec.split(';')[0] ?? '');
  if (!m?.[1]) return;
  const name = normalizeName(m[1]);
  const version = normalizeVersion(m[2] ?? '');
  refs.push(version ? { ecosystem: 'pypi', name, version } : { ecosystem: 'pypi', name });
}

/** PEP 503: lowercase, and consecutive `-`, `_`, `.` become a single `-`. */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

/** `==2.31.0` → `2.31.0`; `@^2.0` (poetry) → `^2.0`; a range (`>=2,<3`) stays as is. */
function normalizeVersion(spec: string): string {
  const s = spec.trim();
  const exact = /^===?\s*([^\s,]+)$/.exec(s);
  if (exact?.[1]) return exact[1];
  if (s.startsWith('@')) return s.slice(1).trim();
  return s;
}

/** Removes `sudo`, `env`, `time` and `VAR=value` assignments before the binary. */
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

/** Splits on `&&`, `||`, `;`, `|` and newlines, respecting quotes. */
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
