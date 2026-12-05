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

export function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  for (const m of segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g))
    tokens.push(m[1] ?? m[2] ?? m[3] ?? '');
  return tokens;
}

/** Quita `sudo`, `env`, `time`, `command` y asignaciones `VAR=valor` antes del binario. */
export function stripPrefixes(tokens: string[]): string[] {
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i] ?? '';
    if (t === 'sudo' || t === 'env' || t === 'time' || t === 'command' || /^[A-Za-z_]\w*=/.test(t))
      i++;
    else break;
  }
  return tokens.slice(i);
}

/** Nombre del binario sin ruta: `/usr/bin/curl` → `curl`. */
export function binName(token: string | undefined): string {
  return (token ?? '').replace(/^.*\//, '');
}
