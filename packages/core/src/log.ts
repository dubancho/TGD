import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Decision, HookEvent, LogEntry } from '@vigia/contracts';

export const LOG_DIR = join('.vigia', 'log');
const MAX_TARGET = 200;

/** Variables whose value must never reach the log: `TOKEN=…`, `--password …`, etc. */
const SECRET_ASSIGN =
  /\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY)[A-Z0-9_]*)=\S+/gi;
const SECRET_FLAG = /(--?(?:token|password|secret|api-?key)[= ])\S+/gi;

/** Removes obvious secrets and truncates. File contents are never logged. */
export function redactTarget(target: string): string {
  const clean = target.replace(SECRET_ASSIGN, '$1=***').replace(SECRET_FLAG, '$1***');
  return clean.length > MAX_TARGET ? `${clean.slice(0, MAX_TARGET - 1)}…` : clean;
}

export function toLogEntry(event: HookEvent, decision: Decision, now: Date = new Date()): LogEntry {
  const raw = event.command ?? event.filePath;
  // If the finding is a secret, the whole command is omitted: the value can come in any form.
  const hasSecret = [...decision.findings, ...decision.suppressed].some((f) =>
    f.ruleId.startsWith('secret/'),
  );
  const target =
    hasSecret && event.command !== undefined ? '[command with a secret, omitted]' : raw;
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

/** Writes one event per line to `.vigia/log/YYYY-MM-DD.jsonl`, one file per day (UTC). */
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

  /** Reads every entry in chronological order. Ignores corrupt lines. */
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
          // A half-written line must not break the report.
        }
      }
    }
    return entries;
  }
}
