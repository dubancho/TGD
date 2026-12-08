import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HookEvent } from '@vigia/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decide, JsonlLog, LOG_DIR, redactTarget, toLogEntry } from '../src/index.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-log-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const event: HookEvent = {
  ide: 'cursor',
  kind: 'pre-shell',
  cwd: '/p',
  sessionId: 's1',
  command: 'npm i lodahs',
  raw: {},
};

describe('log JSONL', () => {
  it('writes one event per line with IDE, event, decision and latency', async () => {
    const log = new JsonlLog(root);
    const deny = decide([{ ruleId: 'pkg/typosquat', severity: 'critical', message: 'x' }], 42);
    await log.append(toLogEntry(event, deny, new Date('2026-12-07T15:00:00Z')));
    await log.append(
      toLogEntry(
        { ...event, command: 'npm i lodash' },
        decide([], 3),
        new Date('2026-12-07T15:01:00Z'),
      ),
    );

    const lines = (await readFile(join(root, LOG_DIR, '2026-12-07.jsonl'), 'utf8'))
      .trim()
      .split('\n');
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      ts: '2026-12-07T15:00:00.000Z',
      sessionId: 's1',
      ide: 'cursor',
      kind: 'pre-shell',
      target: 'npm i lodahs',
      action: 'deny',
      ruleIds: ['pkg/typosquat'],
      suppressedRuleIds: [],
      latencyMs: 42,
    });
  });

  it('reads in order and tolerates corrupt lines', async () => {
    const log = new JsonlLog(root);
    await log.append(toLogEntry(event, decide([]), new Date('2026-12-08T00:00:00Z')));
    await log.append(toLogEntry(event, decide([]), new Date('2026-12-07T00:00:00Z')));
    await writeFile(join(root, LOG_DIR, '2026-12-08.jsonl'), '{roto\n', { flag: 'a' });
    const all = await log.readAll();
    expect(all.map((e) => e.ts.slice(0, 10))).toEqual(['2026-12-07', '2026-12-08']);
  });

  it('without a log folder returns empty', async () => {
    expect(await new JsonlLog(root).readAll()).toEqual([]);
  });

  it('leaves no secrets in the target and never stores the content', () => {
    expect(redactTarget('GITHUB_TOKEN=ghp_abc123 npm publish')).toBe(
      'GITHUB_TOKEN=*** npm publish',
    );
    expect(redactTarget('mysql --password=hunter2 -u root')).toBe('mysql --password=*** -u root');
    expect(redactTarget('x'.repeat(500))).toHaveLength(200);
    const entry = toLogEntry(
      { ...event, command: undefined, filePath: 'src/a.ts', content: 'AKIA…' },
      decide([]),
    );
    expect(JSON.stringify(entry)).not.toContain('AKIA');
  });
});

describe('commands with secrets', () => {
  it("doesn't leave the command in the log", () => {
    const entry = toLogEntry(
      { ide: 'cursor', kind: 'pre-shell', cwd: '/p', command: 'echo valor-privado > a', raw: {} },
      {
        action: 'deny',
        findings: [{ ruleId: 'secret/generic', severity: 'critical', message: 'x', fix: 'y' }],
        suppressed: [],
        latencyMs: 1,
      },
    );
    expect(entry.target).not.toContain('valor-privado');
  });
});
