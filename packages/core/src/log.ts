import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Decision, HookEvent, LogEntry } from '@vigia/contracts';

export const LOG_DIR = join('.vigia', 'log');
const MAX_TARGET = 200;

/** Variables cuyo valor nunca debe quedar en el log: `TOKEN=…`, `--password …`, etc. */
const SECRET_ASSIGN =
  /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY)[A-Z0-9_]*)=\S+/gi;
const SECRET_FLAG = /(--?(?:token|password|secret|api-?key)[= ])\S+/gi;

/** Quita secretos evidentes y recorta. El contenido de archivos nunca se registra. */
export function redactTarget(target: string): string {
  const clean = target.replace(SECRET_ASSIGN, '$1=***').replace(SECRET_FLAG, '$1***');
  return clean.length > MAX_TARGET ? `${clean.slice(0, MAX_TARGET - 1)}…` : clean;
}

export function toLogEntry(event: HookEvent, decision: Decision, now: Date = new Date()): LogEntry {
  const raw = event.command ?? event.filePath;
  // Si el hallazgo es un secreto, el comando entero se omite: el valor puede ir en cualquier forma.
  const hasSecret = [...decision.findings, ...decision.suppressed].some((f) =>
    f.ruleId.startsWith('secret/'),
  );
  const target =
    hasSecret && event.command !== undefined ? '[comando con un secreto, omitido]' : raw;
  return {
    ts: now.toISOString(),
    ...(event.sessionId === undefined ? {} : { sessionId: event.sessionId }),
    ide: event.ide,
    kind: event.kind,
    ...(target === undefined ? {} : { target: redactTarget(target) }),
    action: decision.action,
    ruleIds: decision.findings.map((f) => f.ruleId),
    suppressedRuleIds: decision.suppressed.map((f) => f.ruleId),
    latencyMs: decision.latencyMs,
  };
}

/** Escribe un evento por línea en `.vigia/log/AAAA-MM-DD.jsonl`, un archivo por día (UTC). */
export class JsonlLog {
  readonly #dir: string;

  constructor(projectRoot: string) {
    this.#dir = join(projectRoot, LOG_DIR);
  }

  async append(entry: LogEntry): Promise<void> {
    await mkdir(this.#dir, { recursive: true });
    await appendFile(
      join(this.#dir, `${entry.ts.slice(0, 10)}.jsonl`),
      `${JSON.stringify(entry)}\n`,
      'utf8',
    );
  }

  /** Lee todas las entradas en orden cronológico. Ignora líneas corruptas. */
  async readAll(): Promise<LogEntry[]> {
    let files: string[];
    try {
      files = (await readdir(this.#dir)).filter((f) => f.endsWith('.jsonl')).sort();
    } catch {
      return [];
    }
    const entries: LogEntry[] = [];
    for (const file of files) {
      for (const line of (await readFile(join(this.#dir, file), 'utf8')).split('\n')) {
        if (!line.trim()) continue;
        try {
          entries.push(JSON.parse(line) as LogEntry);
        } catch {
          // Una línea a medio escribir no debe tumbar el reporte.
        }
      }
    }
    return entries;
  }
}
