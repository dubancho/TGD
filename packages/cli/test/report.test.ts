import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LogEntry } from '@vigia/contracts';
import { JsonlLog } from '@vigia/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildReport, parseReportArgs, report } from '../src/commands/report.js';

const e = (over: Partial<LogEntry> & Pick<LogEntry, 'ts'>): LogEntry => ({
  sessionId: 's1',
  ide: 'copilot',
  kind: 'pre-shell',
  action: 'allow',
  ruleIds: [],
  suppressedRuleIds: [],
  latencyMs: 10,
  ...over,
});

const session: LogEntry[] = [
  e({
    ts: '2026-12-07T15:00:00Z',
    target: 'npm i lodahs',
    action: 'deny',
    ruleIds: ['typosquat/near-popular'],
    latencyMs: 40,
  }),
  e({ ts: '2026-12-07T15:00:20Z', target: 'npm i lodash', latencyMs: 30 }),
  e({
    ts: '2026-12-07T15:05:00Z',
    target: 'npm i fresco',
    action: 'deny',
    ruleIds: ['pkg/too-new'],
    latencyMs: 900,
  }),
  e({ ts: '2026-12-07T15:30:00Z', target: 'npm i fresco@1.9.0' }),
  e({ ts: '2026-12-07T15:31:00Z', target: 'npm i esbuild', ruleIds: ['pkg/install-scripts'] }),
  e({ ts: '2026-12-07T15:32:00Z', target: 'npm i left-pad', suppressedRuleIds: ['pkg/too-new'] }),
  e({
    ts: '2026-12-07T15:33:00Z',
    kind: 'pre-edit',
    target: 'src/db.ts',
    action: 'deny',
    ruleIds: ['js/sql-concat'],
  }),
  e({ ts: '2026-12-07T15:33:30Z', kind: 'pre-edit', target: 'src/db.ts' }),
];

describe('buildReport', () => {
  const r = buildReport(session);

  it('lista bloqueos, autocorrecciones y excepciones de la sesión', () => {
    expect(r.totals).toEqual({
      events: 8,
      blocks: 3,
      selfCorrected: 1,
      exceptions: 1,
      escapeCandidates: 2,
    });
    const [s] = r.sessions;
    expect(s?.blocks.map((b) => [b.ruleIds[0], b.correctedBy])).toEqual([
      ['typosquat/near-popular', 'npm i lodash'],
      // Pasó media hora: fuera de la ventana, no cuenta como autocorrección.
      ['pkg/too-new', undefined],
      // Misma ruta: el agente reescribió el archivo; no se puede afirmar que corrigió desde el log.
      ['js/sql-concat', undefined],
    ]);
    expect(s?.exceptions).toEqual([
      { ts: '2026-12-07T15:32:00Z', target: 'npm i left-pad', ruleIds: ['pkg/too-new'] },
    ]);
    expect(s?.warnings).toEqual({ 'pkg/install-scripts': 1 });
  });

  it('calcula latencia por sesión', () => {
    expect(r.sessions[0]?.latency).toEqual({ p50: 10, p95: 900, max: 900 });
  });

  it('sin sessionId agrupa por IDE y día', () => {
    const rr = buildReport([
      e({ ts: '2026-12-07T10:00:00Z', sessionId: undefined, ide: 'cursor' }),
      e({ ts: '2026-12-08T10:00:00Z', sessionId: undefined, ide: 'cursor' }),
    ]);
    expect(rr.sessions.map((s) => s.sessionId)).toEqual(['cursor-2026-12-07', 'cursor-2026-12-08']);
  });
});

describe('vigia report', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'vigia-report-'));
    const log = new JsonlLog(root);
    for (const entry of [...session, e({ ts: '2026-12-08T09:00:00Z', sessionId: 's2' })])
      await log.append(entry);
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('imprime un resumen legible', async () => {
    const text = await report({ cwd: root });
    expect(text).toContain('Bloqueos: 3 · Autocorregidos: 1 (33 %) · Excepciones: 1');
    expect(text).toContain('✓ corrigió con: npm i lodash');
    expect(text).toContain('## Sesión s2');
  });

  it('filtra por sesión y por fecha, y exporta JSON', async () => {
    expect(
      JSON.parse(await report({ cwd: root, json: true, session: 's2' })).sessions,
    ).toHaveLength(1);
    expect(
      JSON.parse(await report({ cwd: root, json: true, since: '2026-12-08' })).totals.events,
    ).toBe(1);
  });

  it('sin log no falla', async () => {
    expect(await report({ cwd: join(root, 'vacio') })).toContain('Eventos: 0');
  });

  it('parsea argumentos', () => {
    expect(parseReportArgs(['--json', '--session', 'x', '--since', '2026-12-01'], '/p')).toEqual({
      cwd: '/p',
      json: true,
      session: 'x',
      since: '2026-12-01',
    });
    expect(() => parseReportArgs(['--nope'], '/p')).toThrow(/desconocida/);
  });
});
