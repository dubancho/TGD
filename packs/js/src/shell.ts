/** Helpers to read shell commands, shared by the pack's parsers and rules. */

export type Operator = '|' | '||' | '&&' | ';' | '\n';

export interface Segment {
  text: string;
  /** Operator that separates this segment from the previous one; absent on the first. */
  op?: Operator;
}

/** Splits on `&&`, `||`, `;`, `|` and newlines, respecting quotes, and remembers the operator. */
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

/** Just the text of each segment. */
export function splitSegments(command: string): string[] {
  return splitCommand(command).map((s) => s.text);
}

/**
 * Words of a segment. As in the shell, quotes and escapes attached to a word don't split it
 * or change its value: `s""h`, `ba\\sh` and `'curl'` are `sh`, `bash` and `curl`.
 */
export function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  for (const m of segment.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g))
    tokens.push(m[1] ?? m[2] ?? (m[3] ?? '').replace(/\\(?=.)|["']/g, ''));
  return tokens;
}

/** Programs that only launch another one: the real binary is the next one. */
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
/** Options of `sudo`, `doas`, `env` and `nice` that take a separate value (`sudo -u root`). */
const WITH_VALUE =
  /^-(?:[ugCDhprtTUn]|-user|-group|-chdir|-host|-prompt|-role|-type|-other-user|-unset)$/;

/** Removes `sudo` (with its options), `env`, `time`, `nohup`, `exec` and `VAR=value` assignments. */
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

/** Binary name without its path: `/usr/bin/curl` → `curl`. */
export function binName(token: string | undefined): string {
  return (token ?? '').replace(/^.*\//, '');
}
