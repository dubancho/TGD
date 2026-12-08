import type { LogEntry } from '@vigia/contracts';
import { JsonlLog } from '@vigia/core';

/** Window to consider that the agent fixed a block with its next attempt. */
const SELF_CORRECTION_WINDOW_MS = 10 * 60 * 1000;

export interface Block {
  ts: string;
  ide: LogEntry['ide'];
  target?: string;
  ruleIds: string[];
  /** Allowed action that followed the block: the agent applied the alternative. */
  correctedBy?: string;
}

export interface SessionReport {
  sessionId: string;
  from: string;
  to: string;
  events: number;
  blocks: Block[];
  exceptions: { ts: string; target?: string; ruleIds: string[] }[];
  /** Warnings that didn't block, grouped by rule. */
  warnings: Record<string, number>;
  latency: { p50: number; p95: number; max: number };
}

export interface Report {
  sessions: SessionReport[];
  totals: {
    events: number;
    blocks: number;
    selfCorrected: number;
    exceptions: number;
    escapeCandidates: number;
  };
}

/**
 * Groups the log by session (or by IDE and day when the IDE gives no session) and computes
 * blocks, self-corrections and exceptions, the TGD metrics.
 */
export function buildReport(entries: LogEntry[]): Report {
  const groups = new Map<string, LogEntry[]>();
  for (const e of [...entries].sort((a, b) => a.ts.localeCompare(b.ts))) {
    const key = sessionKey(e);
    const list = groups.get(key) ?? [];
    list.push(e);
    groups.set(key, list);
  }

  const sessions = [...groups.entries()].map(([sessionId, list]) => summarize(sessionId, list));
  const blocks = sessions.flatMap((s) => s.blocks);
  return {
    sessions,
    totals: {
      events: sessions.reduce((n, s) => n + s.events, 0),
      blocks: blocks.length,
      selfCorrected: blocks.filter((b) => b.correctedBy).length,
      exceptions: sessions.reduce((n, s) => n + s.exceptions.length, 0),
      // Blocks without a correction: the agent insisted, changed topic or did it another way. Review by hand.
      escapeCandidates: blocks.filter((b) => !b.correctedBy).length,
    },
  };
}

/** IDE session or, if it doesn't expose one, IDE and day. */
function sessionKey(e: LogEntry): string {
  return e.sessionId ?? `${e.ide}-${e.ts.slice(0, 10)}`;
}

function summarize(sessionId: string, list: LogEntry[]): SessionReport {
  const blocks: Block[] = [];
  const warnings: Record<string, number> = {};
  for (const [i, e] of list.entries()) {
    if (e.action === 'deny') {
      blocks.push({
        ts: e.ts,
        ide: e.ide,
        ...(e.target === undefined ? {} : { target: e.target }),
        ruleIds: e.ruleIds,
        ...correction(e, list.slice(i + 1)),
      });
    } else {
      for (const r of e.ruleIds) warnings[r] = (warnings[r] ?? 0) + 1;
    }
  }
  const latencies = list.map((e) => e.latencyMs).sort((a, b) => a - b);
  return {
    sessionId,
    from: list[0]?.ts ?? '',
    to: list.at(-1)?.ts ?? '',
    events: list.length,
    blocks,
    exceptions: list
      .filter((e) => e.suppressedRuleIds.length > 0)
      .map((e) => ({
        ts: e.ts,
        ...(e.target === undefined ? {} : { target: e.target }),
        ruleIds: e.suppressedRuleIds,
      })),
    warnings,
    latency: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: latencies.at(-1) ?? 0,
    },
  };
}

/** The next event of the same kind, within the window, that passed with another target. */
function correction(deny: LogEntry, rest: LogEntry[]): { correctedBy?: string } {
  const limit = Date.parse(deny.ts) + SELF_CORRECTION_WINDOW_MS;
  for (const e of rest) {
    if (Date.parse(e.ts) > limit) break;
    if (e.kind !== deny.kind) continue;
    if (e.action === 'deny') continue;
    if (e.target !== deny.target) return { correctedBy: e.target ?? '(no target)' };
  }
  return {};
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;
}

export function renderReport(report: Report): string {
  const t = report.totals;
  const rate = t.blocks === 0 ? '—' : `${Math.round((t.selfCorrected / t.blocks) * 100)} %`;
  const out: string[] = [
    '# Vigía report',
    '',
    `Events: ${t.events} · Blocks: ${t.blocks} · Self-corrected: ${t.selfCorrected} (${rate}) · Exceptions: ${t.exceptions}`,
  ];
  if (t.escapeCandidates > 0)
    out.push(`Blocks without a visible correction (review): ${t.escapeCandidates}`);
  for (const s of report.sessions) {
    out.push(
      '',
      `## Session ${s.sessionId}`,
      `${s.from} → ${s.to} · ${s.events} events · latency p50 ${s.latency.p50} ms, p95 ${s.latency.p95} ms`,
    );
    if (s.blocks.length > 0) {
      out.push('', '### Blocks');
      for (const b of s.blocks) {
        const fix = b.correctedBy ? `✓ fixed with: ${b.correctedBy}` : '✗ not fixed';
        out.push(`- ${b.ts.slice(11, 19)} ${b.ruleIds.join(', ')} · ${b.target ?? ''} · ${fix}`);
      }
    }
    if (s.exceptions.length > 0) {
      out.push('', '### Exceptions');
      for (const e of s.exceptions)
        out.push(`- ${e.ts.slice(11, 19)} ${e.ruleIds.join(', ')} · ${e.target ?? ''}`);
    }
    const warnings = Object.entries(s.warnings);
    if (warnings.length > 0) {
      out.push('', '### Warnings');
      for (const [rule, n] of warnings) out.push(`- ${rule}: ${n}`);
    }
  }
  return `${out.join('\n')}\n`;
}

export interface ReportOptions {
  cwd: string;
  json?: boolean;
  session?: string;
  /** ISO 8601 o `AAAA-MM-DD`. */
  since?: string;
}

/** `vigia report [--json] [--session <id>] [--since <date>]` */
export async function report(options: ReportOptions): Promise<string> {
  let entries = await new JsonlLog(options.cwd).readAll();
  if (options.since) {
    const since = options.since;
    entries = entries.filter((e) => e.ts >= since);
  }
  if (options.session) {
    const session = options.session;
    entries = entries.filter((e) => sessionKey(e) === session);
  }
  const result = buildReport(entries);
  return options.json ? `${JSON.stringify(result, null, 2)}\n` : renderReport(result);
}

export function parseReportArgs(args: string[], cwd: string): ReportOptions {
  const options: ReportOptions = { cwd };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--json') options.json = true;
    else if (a === '--session') options.session = args[++i] ?? '';
    else if (a === '--since') options.since = args[++i] ?? '';
    else throw new Error(`Unknown option: ${a}`);
  }
  return options;
}
