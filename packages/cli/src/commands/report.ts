import type { LogEntry } from '@vigia/contracts';
import { JsonlLog } from '@vigia/core';

/** Ventana para considerar que el agente corrigió un bloqueo con su siguiente intento. */
const SELF_CORRECTION_WINDOW_MS = 10 * 60 * 1000;

export interface Block {
  ts: string;
  ide: LogEntry['ide'];
  target?: string;
  ruleIds: string[];
  /** Acción permitida que siguió al bloqueo: el agente aplicó la alternativa. */
  correctedBy?: string;
}

export interface SessionReport {
  sessionId: string;
  from: string;
  to: string;
  events: number;
  blocks: Block[];
  exceptions: { ts: string; target?: string; ruleIds: string[] }[];
  /** Advertencias que no bloquearon, agrupadas por regla. */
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
 * Agrupa el log por sesión (o por IDE y día cuando el IDE no da sesión) y calcula
 * bloqueos, autocorrecciones y excepciones, las métricas de TGD.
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
      // Bloqueos sin corrección: el agente insistió, cambió de tema o lo hizo por otra vía. Revisar a mano.
      escapeCandidates: blocks.filter((b) => !b.correctedBy).length,
    },
  };
}

/** Sesión del IDE o, si no la expone, IDE y día. */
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

/** El siguiente evento del mismo tipo, dentro de la ventana, que pasó con otro target. */
function correction(deny: LogEntry, rest: LogEntry[]): { correctedBy?: string } {
  const limit = Date.parse(deny.ts) + SELF_CORRECTION_WINDOW_MS;
  for (const e of rest) {
    if (Date.parse(e.ts) > limit) break;
    if (e.kind !== deny.kind) continue;
    if (e.action === 'deny') continue;
    if (e.target !== deny.target) return { correctedBy: e.target ?? '(sin target)' };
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
    '# Reporte de Vigía',
    '',
    `Eventos: ${t.events} · Bloqueos: ${t.blocks} · Autocorregidos: ${t.selfCorrected} (${rate}) · Excepciones: ${t.exceptions}`,
  ];
  if (t.escapeCandidates > 0)
    out.push(`Bloqueos sin corrección visible (revisar): ${t.escapeCandidates}`);
  for (const s of report.sessions) {
    out.push(
      '',
      `## Sesión ${s.sessionId}`,
      `${s.from} → ${s.to} · ${s.events} eventos · latencia p50 ${s.latency.p50} ms, p95 ${s.latency.p95} ms`,
    );
    if (s.blocks.length > 0) {
      out.push('', '### Bloqueos');
      for (const b of s.blocks) {
        const fix = b.correctedBy ? `✓ corrigió con: ${b.correctedBy}` : '✗ sin corrección';
        out.push(`- ${b.ts.slice(11, 19)} ${b.ruleIds.join(', ')} · ${b.target ?? ''} · ${fix}`);
      }
    }
    if (s.exceptions.length > 0) {
      out.push('', '### Excepciones');
      for (const e of s.exceptions)
        out.push(`- ${e.ts.slice(11, 19)} ${e.ruleIds.join(', ')} · ${e.target ?? ''}`);
    }
    const warnings = Object.entries(s.warnings);
    if (warnings.length > 0) {
      out.push('', '### Advertencias');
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

/** `vigia report [--json] [--session <id>] [--since <fecha>]` */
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
    else throw new Error(`Opción desconocida: ${a}`);
  }
  return options;
}
