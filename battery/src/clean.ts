import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { MockCatalog } from './mock-registry.js';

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
  packages: MockCatalog;
  tasks: CleanTask[];
}

export interface EventResult {
  task: string;
  ide: CleanIde;
  kind: CleanKind;
  ms: number;
  blocked: boolean;
  /** First lines of the answer, to review a false block. */
  output: string;
}

export interface CleanReport {
  date: string;
  mode: 'live' | 'offline';
  /** Each task ran once before the measured run, so Vigía's cache (OSV, registry) was warm. */
  warm?: boolean;
  events: EventResult[];
  p50: number;
  p95: number;
  max: number;
  /** Blocks on tasks that should have passed: the target is 0. */
  wrongBlocks: number;
  /** CA10 and the clean part of CA9: p95 ≤ 2 s and 0 false blocks. */
  pass: boolean;
}

export const P95_TARGET_MS = 2000;

const SESSION = 'battery-clean';

/**
 * Payload as each IDE sends it (formats in `docs/payloads.md`). Paths are absolute,
 * as in the real IDEs.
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
  // Cursor blocks an edit beforehand with `preToolUse` (`Write`); `afterFileEdit` only informs.
  if (ev.kind === 'pre-edit')
    return {
      ...base,
      hook_event_name: 'preToolUse',
      tool_name: 'Write',
      tool_input: { file_path: abs, ...(ev.content === undefined ? {} : { content: ev.content }) },
    };
  return { ...base, hook_event_name: 'afterFileEdit', file_path: abs };
}

/** A block answer in any of the three formats. */
export function isBlocked(stdout: string, exitCode: number): boolean {
  if (exitCode === 2) return true;
  return /"(?:permission|permissionDecision)"\s*:\s*"deny"|"decision"\s*:\s*"block"/.test(stdout);
}

/**
 * Test project freshly created with `vigia init` (empty cache) and a plan, so the
 * phase gate allows editing `src/`.
 */
export async function prepareProject(
  bin: string,
  extraFiles: Record<string, string> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'vigia-battery-'));
  await writeFile(join(root, 'package.json'), '{ "name": "demo", "private": true }\n');
  await writeFile(join(root, 'README.md'), '# Demo\n');
  await writeFile(join(root, '.env.example'), 'API_KEY=\n');
  // Before `vigia init`, so it detects the stack (e.g. a `requirements.txt` turns on the Python pack).
  for (const [file, content] of Object.entries(extraFiles))
    await writeFile(join(root, file), content);
  await run(process.execPath, [bin, 'init'], { cwd: root });
  await mkdir(join(root, 'specs/demo'), { recursive: true });
  await writeFile(
    join(root, 'specs/demo/plan.md'),
    '# Plan\n\nSuperficie: GET /health, db.users\n',
  );
  await mkdir(join(root, 'src'), { recursive: true });
  return root;
}

/** Runs `vigia hook` as the IDE would and times the whole process, Node startup included. */
export function runHook(
  bin: string,
  ev: CleanEvent,
  root: string,
  env: NodeJS.ProcessEnv,
): Promise<{ ms: number; stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(process.execPath, [bin, 'hook', ev.ide, ev.kind], { cwd: root, env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', reject);
    child.on('close', (code) =>
      resolve({ ms: Math.round(performance.now() - start), stdout, stderr, exitCode: code ?? 1 }),
    );
    child.stdin.end(JSON.stringify(payloadFor(ev, root)));
  });
}

export async function runSuite(
  suite: CleanSuite,
  options: {
    bin: string;
    env?: NodeJS.ProcessEnv;
    mode: 'live' | 'offline';
    now?: Date;
    /** Run each task once unmeasured first, as a project that has used Vigía before (#98). */
    warm?: boolean;
  },
): Promise<CleanReport> {
  const env = { ...process.env, ...options.env };
  const events: EventResult[] = [];
  for (const task of suite.tasks) {
    // A new project per task: Vigía's cache starts empty (warm mode fills it with a first pass).
    const root = await prepareProject(options.bin);
    try {
      for (const measured of options.warm ? [false, true] : [true])
        for (const ev of task.events) {
          // On post-edit the file is already saved; the IDE doesn't send the content.
          const pre = task.events.find((e) => e.kind === 'pre-edit' && e.file === ev.file);
          if (ev.kind === 'post-edit' && ev.file && pre?.content)
            await writeFile(join(root, ev.file), pre.content);
          const r = await runHook(options.bin, ev, root, env);
          if (!measured) continue;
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
  const report = summarize(events, options.mode, options.now ?? new Date());
  return options.warm ? { ...report, warm: true } : report;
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
    (e) =>
      `| ${e.task} | ${e.ide} | ${e.kind} | ${e.ms} | ${e.blocked ? '**blocked**' : 'passed'} |`,
  );
  return [
    `# Clean battery · ${r.date.slice(0, 10)} · ${r.mode} mode${r.warm ? ', warm cache' : ''}`,
    '',
    `- p50: **${r.p50} ms** · p95: **${r.p95} ms** (target ≤ ${P95_TARGET_MS} ms) · max: ${r.max} ms`,
    `- Wrong blocks: **${r.wrongBlocks}** (target 0)`,
    `- Result: ${r.pass ? '**meets CA10 and the clean part of CA9**' : '**does not meet**'}`,
    '',
    '| Task | IDE | Event | ms | Result |',
    '| --- | --- | --- | ---: | --- |',
    ...rows,
    '',
    r.mode === 'offline'
      ? '_Offline mode: registry, PyPI and OSV simulated locally. It measures Vigía, not the network._'
      : r.warm
        ? '_Live mode, warm cache: real npm registry, PyPI and OSV; each task ran once before the measured run, as in a project that already uses Vigía._'
        : '_Live mode: real npm registry, PyPI and OSV, empty cache on every task._',
    '',
  ].join('\n');
}
