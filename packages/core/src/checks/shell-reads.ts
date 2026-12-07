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
const GIT_READS = new Set(['show', 'diff', 'cat-file', 'blame']);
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

/** Rutas que el comando leería, tal como están escritas. */
export function readTargets(command: string, depth = 0): string[] {
  const targets: string[] = [];
  // `$( … )` y las comillas invertidas se ejecutan aunque estén entre comillas dobles.
  if (depth < 2)
    for (const m of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g))
      targets.push(...readTargets(m[1] ?? m[2] ?? '', depth + 1));

  for (const m of command.matchAll(DOTNET_READ)) targets.push(m[1] ?? '');

  for (const segment of segments(command)) {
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
  }
  return targets.map(unquote).filter((t) => t !== '');
}
