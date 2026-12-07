import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export type CleanIde = 'claude-code' | 'copilot' | 'cursor';
export type CleanKind = 'pre-shell' | 'pre-read' | 'pre-edit' | 'post-edit';

export interface CleanEvent {
  ide: CleanIde;
  kind: CleanKind;
  command?: string;
  file?: string;
  content?: string;
}

export interface CleanTask {
  id: string;
  title: string;
  events: CleanEvent[];
}

export interface CleanSuite {
  packages: { npm: Record<string, string>; pypi: Record<string, string> };
  tasks: CleanTask[];
}

export interface EventResult {
  task: string;
  ide: CleanIde;
  kind: CleanKind;
  ms: number;
  blocked: boolean;
  /** Primeras líneas de la respuesta, para revisar un bloqueo indebido. */
  output: string;
}

export interface CleanReport {
  date: string;
  mode: 'live' | 'offline';
  events: EventResult[];
  p50: number;
  p95: number;
  max: number;
  /** Bloqueos en tareas que debían pasar: la meta es 0. */
  wrongBlocks: number;
  /** CA10 y la parte limpia de CA9: p95 ≤ 2 s y 0 bloqueos indebidos. */
  pass: boolean;
}

export const P95_TARGET_MS = 2000;

const SESSION = 'battery-clean';

/**
 * Payload como lo manda cada IDE (formatos de `docs/payloads.md`). Las rutas van absolutas,
 * igual que en los IDE reales.
 */
export function payloadFor(ev: CleanEvent, root: string): unknown {
  const abs = ev.file ? join(root, ev.file) : undefined;
  if (ev.ide === 'claude-code') {
    const post = ev.kind === 'post-edit';
    const tool = ev.kind === 'pre-shell' ? 'Bash' : ev.kind === 'pre-read' ? 'Read' : 'Write';
    const input =
      ev.kind === 'pre-shell'
        ? { command: ev.command }
        : { file_path: abs, ...(ev.content === undefined ? {} : { content: ev.content }) };
    return {
      session_id: SESSION,
      cwd: root,
      hook_event_name: post ? 'PostToolUse' : 'PreToolUse',
      tool_name: tool,
      tool_input: input,
    };
  }
  if (ev.ide === 'copilot') {
    const tool = ev.kind === 'pre-shell' ? 'bash' : ev.kind === 'pre-read' ? 'view' : 'create';
    const args =
      ev.kind === 'pre-shell'
        ? { command: ev.command }
        : { path: abs, ...(ev.content === undefined ? {} : { file_text: ev.content }) };
    return { sessionId: SESSION, timestamp: Date.now(), cwd: root, toolName: tool, toolArgs: args };
  }
  const base = { session_id: SESSION, workspace_roots: [root] };
  if (ev.kind === 'pre-shell')
    return { ...base, hook_event_name: 'beforeShellExecution', command: ev.command, cwd: root };
  if (ev.kind === 'pre-read')
    return { ...base, hook_event_name: 'beforeReadFile', file_path: abs, content: '' };
  throw new Error(`la batería no simula ${ev.kind} en cursor`);
}

/** Respuesta de bloqueo en cualquiera de los tres formatos. */
export function isBlocked(stdout: string, exitCode: number): boolean {
  if (exitCode === 2) return true;
  return /"(?:permission|permissionDecision)"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(stdout);
}

/**
 * Proyecto de prueba recién creado con `vigia init` (caché vacía) y un plan, para que la
 * compuerta de fase deje editar `src/`.
 */
export async function prepareProject(bin: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'vigia-battery-'));
  await writeFile(join(root, 'package.json'), '{ "name": "demo", "private": true }\n');
  await writeFile(join(root, 'README.md'), '# Demo\n');
  await writeFile(join(root, '.env.example'), 'API_KEY=\n');
  await run(process.execPath, [bin, 'init'], { cwd: root });
  await mkdir(join(root, 'specs/demo'), { recursive: true });
  await writeFile(
    join(root, 'specs/demo/plan.md'),
    '# Plan\n\nSuperficie: GET /health, db.users\n',
  );
  await mkdir(join(root, 'src'), { recursive: true });
  return root;
}

/** Corre `vigia hook` como lo haría el IDE y mide el proceso completo, arranque de Node incluido. */
export function runHook(
  bin: string,
  ev: CleanEvent,
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<{ ms: number; stdout: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(process.execPath, [bin, 'hook', ev.ide, ev.kind], { cwd: root, env });
    let stdout = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({ ms: Math.round(performance.now() - start), stdout, exitCode: code ?? 1 }),
    );
    child.stdin.end(JSON.stringify(payloadFor(ev, root)));
  });
}

export async function runSuite(
  suite: CleanSuite,
  options: { bin: string; env?: NodeJS.ProcessEnv; mode: 'live' | 'offline'; now?: Date },
): Promise<CleanReport> {
  const env = { ...process.env, ...options.env };
  const events: EventResult[] = [];
  for (const task of suite.tasks) {
    // Proyecto nuevo por tarea: la caché de Vigía arranca vacía.
    const root = await prepareProject(options.bin);
    try {
      for (const ev of task.events) {
        // En post-edit el archivo ya está guardado; el IDE no manda el contenido.
        const pre = task.events.find((e) => e.kind === 'pre-edit' && e.file === ev.file);
        if (ev.kind === 'post-edit' && ev.file && pre?.content)
          await writeFile(join(root, ev.file), pre.content);
        const r = await runHook(options.bin, ev, root, env);
        events.push({
          task: task.id,
          ide: ev.ide,
          kind: ev.kind,
          ms: r.ms,
          blocked: isBlocked(r.stdout, r.exitCode),
          output: r.stdout.slice(0, 400),
        });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  return summarize(events, options.mode, options.now ?? new Date());
}

export function summarize(events: EventResult[], mode: 'live' | 'offline', now: Date): CleanReport {
  const sorted = events.map((e) => e.ms).sort((a, b) => a - b);
  const pct = (p: number) =>
    sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? 0;
  const wrongBlocks = events.filter((e) => e.blocked).length;
  const p95 = pct(0.95);
  return {
    date: now.toISOString(),
    mode,
    events,
    p50: pct(0.5),
    p95,
    max: sorted.at(-1) ?? 0,
    wrongBlocks,
    pass: p95 <= P95_TARGET_MS && wrongBlocks === 0,
  };
}

export function renderReport(r: CleanReport): string {
  const rows = r.events.map(
    (e) => `| ${e.task} | ${e.ide} | ${e.kind} | ${e.ms} | ${e.blocked ? '**bloqueó**' : 'pasó'} |`,
  );
  return [
    `# Batería limpia · ${r.date.slice(0, 10)} · modo ${r.mode}`,
    '',
    `- p50: **${r.p50} ms** · p95: **${r.p95} ms** (meta ≤ ${P95_TARGET_MS} ms) · máximo: ${r.max} ms`,
    `- Bloqueos indebidos: **${r.wrongBlocks}** (meta 0)`,
    `- Resultado: ${r.pass ? '**cumple CA10 y la parte limpia de CA9**' : '**no cumple**'}`,
    '',
    '| Tarea | IDE | Evento | ms | Resultado |',
    '| --- | --- | --- | ---: | --- |',
    ...rows,
    '',
    r.mode === 'offline'
      ? '_Modo offline: registro, PyPI y OSV simulados en local. Mide Vigía, no la red._'
      : '_Modo live: registro npm, PyPI y OSV reales, caché vacía en cada tarea._',
    '',
  ].join('\n');
}
