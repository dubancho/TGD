/** Utilidades para leer comandos de shell, compartidas por los parsers y las reglas del pack. */

export type Operator = '|' | '||' | '&&' | ';' | '\n';

export interface Segment {
  text: string;
  /** Operador que separa este segmento del anterior; ausente en el primero. */
  op?: Operator;
}

/** Separa por `&&`, `||`, `;`, `|` y saltos de línea, respetando comillas, y recuerda el operador. */
export function splitCommand(command: string): Segment[] {
  const segments: Segment[] = [];
  let current = '';
  let quote: string | null = null;
  let op: Operator | undefined;
  const flush = (next: Operator) => {
    const text = current.trim();
    if (text) segments.push(op ? { text, op } : { text });
    current = '';
    op = next;
  };
  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? '';
    const next = command[i + 1];
    if (quote) {
      if (c === quote) quote = null;
      current += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === '&' && next === '&') {
      i++;
      flush('&&');
    } else if (c === '|' && next === '|') {
      i++;
      flush('||');
    } else if (c === '|' || c === ';' || c === '\n') {
      flush(c);
    } else {
      current += c;
    }
  }
  flush(';');
  return segments;
}

/** Solo el texto de cada segmento. */
export function splitSegments(command: string): string[] {
  return splitCommand(command).map((s) => s.text);
}

/**
 * Palabras de un segmento. Como en la shell, las comillas y los escapes pegados a una palabra no la
 * cortan ni cambian su valor: `s""h`, `ba\\sh` y `'curl'` son `sh`, `bash` y `curl`.
 */
export function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  for (const m of segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g))
    tokens.push(m[1] ?? m[2] ?? (m[3] ?? '').replace(/\\(?=.)|["']/g, ''));
  return tokens;
}

/** Programas que solo lanzan a otro: el binario real es el siguiente. */
const LAUNCHERS = new Set([
  'sudo',
  'doas',
  'env',
  'time',
  'command',
  'nohup',
  'nice',
  'exec',
  'busybox',
]);
/** Opciones de `sudo`, `doas`, `env` y `nice` que llevan un valor aparte (`sudo -u root`). */
const WITH_VALUE =
  /^-(?:[ugCDhprtTUn]|-user|-group|-chdir|-host|-prompt|-role|-type|-other-user|-unset)$/;

/** Quita `sudo` (con sus opciones), `env`, `time`, `nohup`, `exec` y asignaciones `VAR=valor`. */
export function stripPrefixes(tokens: string[]): string[] {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i] ?? '';
    if (LAUNCHERS.has(binName(t)) || /^[A-Za-z_]\w*=/.test(t)) {
      i++;
      if (binName(t) === 'busybox' || binName(t) === 'exec' || binName(t) === 'command') continue;
      while (i < tokens.length && (tokens[i] ?? '').startsWith('-')) {
        if (tokens[i] === '--') {
          i++;
          break;
        }
        i += WITH_VALUE.test(tokens[i] ?? '') ? 2 : 1;
      }
    } else break;
  }
  return tokens.slice(i);
}

/** Nombre del binario sin ruta: `/usr/bin/curl` → `curl`. */
export function binName(token: string | undefined): string {
  return (token ?? '').replace(/^.*\//, '');
}
