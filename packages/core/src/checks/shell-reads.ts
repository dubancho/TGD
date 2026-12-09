/**
 * Which files a shell command would read. Covers what an agent naturally writes
 * (`cat`, `head`, `grep`, `Get-Content`, `< file`…). It isn't a shell interpreter.
 */

/** Print or transform the content of every file they receive. */
const READERS = new Set([
  'cat',
  'bat',
  'tac',
  'nl',
  'head',
  'tail',
  'less',
  'more',
  'od',
  'xxd',
  'hexdump',
  'strings',
  'base64',
  'sort',
  'uniq',
  'cut',
  'paste',
  'diff',
  'source',
  '.',
  // Windows and PowerShell
  'type',
  'gc',
  'get-content',
  'import-csv',
  'format-hex',
]);
/** The first argument is the pattern or the program, not a file. */
const SEARCHERS = new Set([
  'grep',
  'egrep',
  'fgrep',
  'rg',
  'sed',
  'awk',
  'findstr',
  'select-string',
  'sls',
  'jq',
  'yq',
]);
/** Read the source; the last argument is the destination. */
const COPIERS = new Set(['cp', 'mv', 'scp', 'rsync', 'copy', 'copy-item', 'move-item']);
const GIT_READS = new Set(['show', 'diff', 'cat-file', 'blame', 'log', 'grep']);
/** Name files without printing their content: mentioning `.env` here doesn't leak it. */
const MENTION_ONLY = new Set([
  'echo',
  'printf',
  'ls',
  'dir',
  'stat',
  'file',
  'wc',
  'test',
  '[',
  'touch',
  'rm',
  'del',
  'chmod',
  'chown',
  'mkdir',
  'cd',
  'pushd',
  'git',
  'find',
  'tree',
  'realpath',
  'readlink',
  'which',
  'remove-item',
  'test-path',
  'get-item',
  'get-childitem',
]);
/** Only read or list: they can name protected configuration without changing it. */
const READ_ONLY = new Set([
  ...READERS,
  ...[...SEARCHERS].filter((b) => b !== 'sed' && b !== 'awk'),
  ...['echo', 'printf', 'ls', 'dir', 'stat', 'file', 'wc', 'test', '[', 'cd', 'pushd', 'tree'],
  ...['realpath', 'readlink', 'which', 'test-path', 'get-item', 'get-childitem', 'cmp'],
]);
const GIT_READ_ONLY = new Set([
  ...GIT_READS,
  ...['status', 'ls-files', 'add', 'check-ignore', 'rev-parse', 'ls-tree', 'whatchanged'],
]);
const NESTED_SHELLS = new Set(['sh', 'bash', 'zsh', 'cmd', 'powershell', 'pwsh']);
const PREFIXES = new Set(['sudo', 'env', 'time', 'command', 'nohup', 'xargs']);

const INTERPRETERS = new Set([
  'python',
  'python3',
  'py',
  'node',
  'deno',
  'bun',
  'ruby',
  'perl',
  'php',
]);
const INLINE_CODE = /^(?:-c|-e|-p|-r|-pe|-ne|--eval|--print|eval)$/;
const DOTNET_READ = /::(?:ReadAll\w+|ReadLines|OpenText|OpenRead)\(\s*["']([^"']+)["']/gi;

/** Quoted strings in inline code: that's where the paths it opens go. */
function literals(command: string): string[] {
  return command.split(/\\?["'`]/).filter((piece) => piece !== '' && !/\s/.test(piece));
}

const unquote = (token: string) => token.replace(/^["']+|["']+$/g, '');

/** Words of a segment, respecting quotes. */
function words(segment: string): string[] {
  return [...segment.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? '',
  );
}

/** Splits on `;`, `|`, `&`, newlines and substitutions, without breaking what's inside quotes. */
function segments(command: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote = '';
  for (const c of command) {
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (';|&\n()`{}'.includes(c)) {
      out.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  out.push(current);
  return out.filter((s) => s.trim() !== '');
}

/**
 * The command without heredoc bodies: `cat << EOF … EOF` is text, not commands. Code an
 * interpreter reads through a heredoc is checked separately, with `literals`.
 */
function withoutHeredocs(command: string): string {
  return command.replace(
    /<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g,
    (_all, _q, _tag, rest: string) => `<<${rest}`,
  );
}

/** Paths the command would read, as written. */
export function readTargets(command: string, depth = 0): string[] {
  const targets: string[] = [];
  // `$( … )` and backticks run even inside double quotes.
  if (depth < 2)
    for (const m of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g))
      targets.push(...readTargets(m[1] ?? m[2] ?? '', depth + 1));

  for (const m of command.matchAll(DOTNET_READ)) targets.push(m[1] ?? '');

  for (const segment of segments(withoutHeredocs(command))) {
    // `< file` feeds any program; `<<` is inline text, not a file.
    for (const m of segment.matchAll(/(?<!<)<(?![<(=])\s*(["']?)([^\s"'<>]+)\1/g))
      targets.push(m[2] ?? '');

    const all = words(segment);
    let i = 0;
    while (i < all.length && (PREFIXES.has(all[i] ?? '') || /^[A-Za-z_]\w*=/.test(all[i] ?? '')))
      i++;
    const bin = (all[i] ?? '')
      .replace(/^.*[/\\]/, '')
      .replace(/\.exe$/i, '')
      .toLowerCase();
    const args = all.slice(i + 1);

    // `curl -d @file`, `-F field=@file`: sends the content out.
    if (bin === 'curl' || bin === 'wget')
      for (const arg of args) {
        const file =
          /(?:^|=)@(.+)$/.exec(arg)?.[1] ?? /^--(?:upload|post)-file=(.+)$/.exec(arg)?.[1];
        if (file) targets.push(file);
      }
    if (bin === 'curl')
      args.forEach((arg, n) => {
        if (arg === '-T' || arg === '--upload-file') targets.push(args[n + 1] ?? '');
      });

    if (NESTED_SHELLS.has(bin) && depth < 2) {
      const flag = args.findIndex((a) => /^(?:-c|-lc|\/c|-command)$/i.test(a));
      if (flag !== -1) targets.push(...readTargets(args.slice(flag + 1).join(' '), depth + 1));
    }

    // `python -c "…"`, `node -e "…"` or a heredoc: the file is opened from code.
    if (INTERPRETERS.has(bin) && (args.some((a) => INLINE_CODE.test(a)) || segment.includes('<<')))
      targets.push(...literals(command));

    // `-Path:x` and `--file=x` carry the path attached to the option.
    const positional = args
      .map((a) => (a.startsWith('-') ? (/^-[\w-]+[:=](.+)$/.exec(a)?.[1] ?? '') : a))
      .flatMap((a) => a.split(','))
      .filter((a) => a !== '');

    if (READERS.has(bin)) targets.push(...positional);
    else if (SEARCHERS.has(bin)) targets.push(...searched(args));
    else if (COPIERS.has(bin)) targets.push(...positional.slice(0, -1));
    else if (bin === 'git' && GIT_READS.has(positional[0] ?? ''))
      // `git show HEAD:.env`
      targets.push(...positional.slice(1).map((a) => a.slice(a.lastIndexOf(':') + 1)));
    else if (bin === 'find' && args.some((a) => /^-(?:exec|execdir|ok|okdir|fprint)/.test(a)))
      targets.push(...positional);
    else if (bin && !MENTION_ONLY.has(bin))
      // Any other program that receives the secret (`dd if=.env`, `ln -s .env x`, `vim .env`,
      // `node --env-file=.env -e …`) can print it. Only `--env-file` without inline code passes:
      // the program gets the variables without printing the file.
      targets.push(...mentioned(all.slice(i + 1), INTERPRETERS.has(bin)));
  }
  return targets.map(unquote).filter((t) => t !== '');
}

/**
 * Files a search program reads. The first loose argument is the pattern unless an option already
 * gives it (`grep -e KEY .env`, `grep .env -e KEY`, `Select-String -Path .env -Pattern KEY`),
 * and then every loose argument is a file. Pattern files (`grep -f x`, `sed -f x`) are read too.
 */
function searched(args: string[]): string[] {
  const files: string[] = [];
  const loose: string[] = [];
  let pattern = false;
  for (let n = 0; n < args.length; n++) {
    const arg = args[n] ?? '';
    if (/^(?:-e|--regexp)$/.test(arg) || /^-pattern$/i.test(arg)) {
      pattern = true;
      n++;
    } else if (/^(?:-f|--file)$/.test(arg) || /^-(?:literal)?path$/i.test(arg)) {
      pattern ||= !/path$/i.test(arg);
      files.push(args[++n] ?? '');
    } else if (/^(?:-e.|--regexp=)/.test(arg) || /^-pattern[:=]/i.test(arg)) {
      pattern = true;
    } else if (/^(?:-f.|--file=)/.test(arg) || /^-(?:literal)?path[:=]/i.test(arg)) {
      pattern ||= !/path[:=]/i.test(arg);
      files.push(arg.replace(/^(?:-f|--file=|-(?:literal)?path[:=])/i, ''));
    } else if (arg.startsWith('-')) {
      const value = /^-[\w-]+[:=](.+)$/.exec(arg)?.[1];
      if (value) loose.push(value);
    } else loose.push(arg);
  }
  return [...files, ...(pattern ? loose : loose.slice(1))].flatMap((a) => a.split(','));
}

/** A URL with a scheme other than `file:` and longer than a drive letter. */
const REMOTE_URL = /^(?!file:)[a-z][a-z0-9+.-]+:\/\//i;

/** Arguments that name a file: `if=x`, `--opt=x` and `-Opt:x` become `x`. */
function mentioned(args: string[], interpreter: boolean): string[] {
  const inline = interpreter && args.some((a) => INLINE_CODE.test(a));
  const out: string[] = [];
  args.forEach((arg, n) => {
    const envFile = /^--env-file(?:-if-exists)?(?:=|$)/.test(arg) || args[n - 1] === '--env-file';
    if (envFile && !inline) return;
    // A URL isn't a local file: `https://host/x` would otherwise become `//host/x`. `file:` URLs
    // are local files (`curl file:///repo/.env`), and one letter is a Windows drive (`C://x`).
    if (REMOTE_URL.test(arg)) return;
    const value = /^-{0,2}[\w-]+[:=](.+)$/.exec(arg)?.[1] ?? arg;
    if (REMOTE_URL.test(value)) return;
    if (!value.startsWith('-')) out.push(...value.split(','));
  });
  return out;
}

/**
 * Files the command could create, change, move or delete: redirections (`>`, `>>`), `tee`
 * and the arguments of any program that isn't read-only. Broad on purpose: it's only
 * used against protected configuration, which the agent has no reason to touch.
 */
export function shellWrites(command: string, depth = 0): string[] {
  const targets: string[] = [];
  if (depth < 2)
    for (const m of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g))
      targets.push(...shellWrites(m[1] ?? m[2] ?? '', depth + 1));

  for (const segment of segments(withoutHeredocs(command))) {
    for (const m of segment.matchAll(/(?:^|[^<>&\d])\d?>>?\|?\s*(["']?)([^\s"';|&<>]+)\1/g))
      targets.push(m[2] ?? '');

    const all = words(segment);
    let i = 0;
    while (i < all.length && (PREFIXES.has(all[i] ?? '') || /^[A-Za-z_]\w*=/.test(all[i] ?? '')))
      i++;
    const bin = (all[i] ?? '')
      .replace(/^.*[/\\]/, '')
      .replace(/\.exe$/i, '')
      .toLowerCase();
    const args = all.slice(i + 1);

    if (NESTED_SHELLS.has(bin) && depth < 2) {
      const flag = args.findIndex((a) => /^(?:-c|-lc|\/c|-command)$/i.test(a));
      if (flag !== -1) targets.push(...shellWrites(args.slice(flag + 1).join(' '), depth + 1));
    }
    if (INTERPRETERS.has(bin) && (args.some((a) => INLINE_CODE.test(a)) || segment.includes('<<')))
      targets.push(...literals(command));

    if (bin === 'git') {
      // `git config core.hooksPath x` and `git -c core.hooksPath=x …` turn off git hooks.
      if (args.some((a) => /^core\.hookspath(?:=|$)/i.test(a))) targets.push('.git/config');
      // The subcommand is the first argument that isn't an option or the value of `-C` or `-c`.
      const sub = args.findIndex(
        (a, n) => !a.startsWith('-') && args[n - 1] !== '-C' && args[n - 1] !== '-c',
      );
      if (sub === -1 || GIT_READ_ONLY.has(args[sub] ?? '')) continue;
      targets.push(...mentioned(args.slice(sub + 1), false));
      continue;
    }
    if (bin === 'find' && !args.some((a) => /^-(?:delete|exec|execdir|ok|okdir|fprint)/.test(a)))
      continue;
    if (bin === 'tee' || !READ_ONLY.has(bin)) targets.push(...mentioned(args, false));
  }
  return targets.map(unquote).filter((t) => t !== '');
}

/**
 * The command as the shell sees it after removing what only serves to disguise a path:
 * variables assigned in the same command (`f=.env; cat $f`), glued quotes (`.e""nv`)
 * and escapes (`.e\\nv`). It isn't an interpreter: it covers the cheapest disguises.
 */
export function unobfuscate(command: string): string {
  const vars = new Map<string, string>();
  for (const m of command.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s;&|)]+)/g))
    vars.set(m[1] ?? '', (m[2] ?? '').replace(/^["']|["']$/g, ''));
  const expanded = command.replace(
    /\$\{?([A-Za-z_]\w*)\}?/g,
    (whole, name: string) => vars.get(name) ?? whole,
  );
  // Quotes come off (`.e""nv`, `".env"`), except around shell operators: in `grep "a|b"` the `|`
  // is text, and without its quotes it would split the command into a made-up program.
  return expanded
    .replace(/\\(?=[^\n])/g, '')
    .replace(/"[^"]*"|'[^']*'|["']/g, (q) =>
      q.length > 1 && /[;&|<>()`{}\n]/.test(q.slice(1, -1)) ? q : q.slice(1, -1),
    );
}
