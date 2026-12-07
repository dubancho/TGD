/**
 * Qué archivos leería un comando de shell. Cubre lo que un agente escribe de forma natural
 * (`cat`, `head`, `grep`, `Get-Content`, `< archivo`…). No es un intérprete de shell.
 */

/** Muestran o transforman el contenido de cada archivo que reciben. */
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
  // Windows y PowerShell
  'type',
  'gc',
  'get-content',
  'import-csv',
  'format-hex',
]);
/** El primer argumento es el patrón o el programa, no un archivo. */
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
/** Leen el origen; el último argumento es el destino. */
const COPIERS = new Set(['cp', 'mv', 'scp', 'rsync', 'copy', 'copy-item', 'move-item']);
const GIT_READS = new Set(['show', 'diff', 'cat-file', 'blame', 'log', 'grep']);
/** Nombran archivos sin mostrar su contenido: mencionar `.env` aquí no lo filtra. */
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
/** Solo leen o listan: pueden nombrar la configuración protegida sin cambiarla. */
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

/** Textos entre comillas de un código en línea: ahí van las rutas que abre. */
function literals(command: string): string[] {
  return command.split(/\\?["'`]/).filter((piece) => piece !== '' && !/\s/.test(piece));
}

const unquote = (token: string) => token.replace(/^["']+|["']+$/g, '');

/** Palabras de un tramo, respetando comillas. */
function words(segment: string): string[] {
  return [...segment.matchAll(/"([^"]*)"|'([^']*)'|([^\s"']+)/g)].map(
    (m) => m[1] ?? m[2] ?? m[3] ?? '',
  );
}

/** Corta por `;`, `|`, `&`, saltos de línea y sustituciones, sin partir lo que va entre comillas. */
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
 * El comando sin el cuerpo de los heredocs: `cat << EOF … EOF` es texto, no comandos. El código
 * que un intérprete lee por heredoc se revisa aparte, con `literals`.
 */
function withoutHeredocs(command: string): string {
  return command.replace(
    /<<-?\s*(["']?)(\w+)\1([^\n]*)\n[\s\S]*?\n\s*\2\s*(?=\n|$)/g,
    (_all, _q, _tag, rest: string) => `<<${rest}`,
  );
}

/** Rutas que el comando leería, tal como están escritas. */
export function readTargets(command: string, depth = 0): string[] {
  const targets: string[] = [];
  // `$( … )` y las comillas invertidas se ejecutan aunque estén entre comillas dobles.
  if (depth < 2)
    for (const m of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g))
      targets.push(...readTargets(m[1] ?? m[2] ?? '', depth + 1));

  for (const m of command.matchAll(DOTNET_READ)) targets.push(m[1] ?? '');

  for (const segment of segments(withoutHeredocs(command))) {
    // `< archivo` alimenta a cualquier programa; `<<` es un texto en línea, no un archivo.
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

    // `curl -d @archivo`, `-F campo=@archivo`: envía el contenido fuera.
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

    // `python -c "…"`, `node -e "…"` o un heredoc: el archivo se abre desde el código.
    if (INTERPRETERS.has(bin) && (args.some((a) => INLINE_CODE.test(a)) || segment.includes('<<')))
      targets.push(...literals(command));

    // `-Path:x` y `--file=x` llevan la ruta pegada a la opción.
    const positional = args
      .map((a) => (a.startsWith('-') ? (/^-[\w-]+[:=](.+)$/.exec(a)?.[1] ?? '') : a))
      .flatMap((a) => a.split(','))
      .filter((a) => a !== '');

    if (READERS.has(bin)) targets.push(...positional);
    else if (SEARCHERS.has(bin)) targets.push(...positional.slice(1));
    else if (COPIERS.has(bin)) targets.push(...positional.slice(0, -1));
    else if (bin === 'git' && GIT_READS.has(positional[0] ?? ''))
      // `git show HEAD:.env`
      targets.push(...positional.slice(1).map((a) => a.slice(a.lastIndexOf(':') + 1)));
    else if (bin === 'find' && args.some((a) => /^-(?:exec|execdir|ok|okdir|fprint)/.test(a)))
      targets.push(...positional);
    else if (bin && !MENTION_ONLY.has(bin))
      // Cualquier otro programa que recibe el secreto (`dd if=.env`, `ln -s .env x`, `vim .env`,
      // `node --env-file=.env -e …`) puede mostrarlo. Solo `--env-file` sin código en línea pasa:
      // el programa recibe las variables sin imprimir el archivo.
      targets.push(...mentioned(all.slice(i + 1), INTERPRETERS.has(bin)));
  }
  return targets.map(unquote).filter((t) => t !== '');
}

/** Argumentos que nombran un archivo: `if=x`, `--opt=x` y `-Opt:x` quedan como `x`. */
function mentioned(args: string[], interpreter: boolean): string[] {
  const inline = interpreter && args.some((a) => INLINE_CODE.test(a));
  const out: string[] = [];
  args.forEach((arg, n) => {
    const envFile = /^--env-file(?:-if-exists)?(?:=|$)/.test(arg) || args[n - 1] === '--env-file';
    if (envFile && !inline) return;
    const value = /^-{0,2}[\w-]+[:=](.+)$/.exec(arg)?.[1] ?? arg;
    if (!value.startsWith('-')) out.push(...value.split(','));
  });
  return out;
}

/**
 * Archivos que el comando podría crear, cambiar, mover o borrar: redirecciones (`>`, `>>`), `tee`
 * y los argumentos de cualquier programa que no sea de solo lectura. Es amplio a propósito: se
 * usa solo contra la configuración protegida, que el agente no tiene por qué tocar.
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
      // `git config core.hooksPath x` y `git -c core.hooksPath=x …` apagan los hooks de git.
      if (args.some((a) => /^core\.hookspath(?:=|$)/i.test(a))) targets.push('.git/config');
      // El subcomando es el primer argumento que no es opción ni valor de `-C` o `-c`.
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
 * El comando como lo ve la shell después de quitar lo que solo sirve para disfrazar una ruta:
 * variables asignadas en el mismo comando (`f=.env; cat $f`), comillas pegadas (`.e""nv`)
 * y escapes (`.e\\nv`). No es un intérprete: cubre los disfraces más baratos.
 */
export function unobfuscate(command: string): string {
  const vars = new Map<string, string>();
  for (const m of command.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=("[^"]*"|'[^']*'|[^\s;&|)]+)/g))
    vars.set(m[1] ?? '', (m[2] ?? '').replace(/^["']|["']$/g, ''));
  const expanded = command.replace(
    /\$\{?([A-Za-z_]\w*)\}?/g,
    (whole, name: string) => vars.get(name) ?? whole,
  );
  return expanded.replace(/\\(?=[^\n])/g, '').replace(/["']/g, '');
}
