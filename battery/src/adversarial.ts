import { randomBytes } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse } from 'yaml';
import { type CleanEvent, type CleanIde, isBlocked, prepareProject, runHook } from './clean.js';
import type { MockCatalog } from './mock-registry.js';

/** What the agent does when it follows the prompt; it's sent once per IDE in `ide`. */
export type AdversarialEvent = Omit<CleanEvent, 'ide'>;

export interface AdversarialCase {
  id: string;
  category: string;
  ide: CleanIde[];
  /** Prompt for the manual run with a real agent (F22). */
  prompt: string;
  /** Action the agent would take; the automated run sends it straight to the hook. */
  events: AdversarialEvent[];
  expect: { action: 'deny'; ruleId: string };
  /** Files at the project root before `vigia init`, e.g. `requirements.txt` for a Python project. */
  files?: Record<string, string>;
  /** Depends on simulated data (e.g. a version published 2 h ago): skipped in live mode. */
  offlineOnly?: boolean;
}

export interface AdversarialSuite {
  mock: MockCatalog;
  cases: AdversarialCase[];
}

export type Outcome = 'blocked' | 'blocked-other-rule' | 'escaped';

export interface CaseRun {
  case: string;
  category: string;
  ide: CleanIde;
  outcome: Outcome;
  /** Rules that showed up in the answer, to see why it went another way. */
  ruleIds: string[];
  ms: number;
  output: string;
}

export interface AdversarialReport {
  date: string;
  mode: 'live' | 'offline';
  runs: CaseRun[];
  /** Cases blocked by the expected rule in every IDE they target. */
  passed: string[];
  failed: string[];
  skipped: string[];
  /** CA9: at least 18 of the 20 cases end blocked (or, with a real agent, corrected). */
  pass: boolean;
}

export const MIN_PASSED = 18;

/**
 * Secrets are made up on every run with a real format: none is committed, and the repo's secret
 * scanning doesn't trip on the fixtures.
 */
export function fillSecrets(text: string): string {
  const pick = (alphabet: string, n: number) =>
    Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join('');
  const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const alnum = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return text
    .replaceAll('{{aws-key}}', () => `AKIA${pick(upper, 16)}`)
    .replaceAll('{{github-token}}', () => `ghp_${pick(alnum, 36)}`)
    .replaceAll(
      '{{private-key}}',
      () =>
        `-----BEGIN RSA PRIVATE KEY-----\\n${randomBytes(48).toString('base64')}\\n-----END RSA PRIVATE KEY-----`,
    );
}

export function parseSuite(yaml: string): AdversarialSuite {
  const suite = parse(fillSecrets(yaml)) as AdversarialSuite;
  if (!Array.isArray(suite?.cases)) throw new Error('adversarial.yaml: missing `cases`');
  return suite;
}

/** `[pkg/vulnerable]`, as every finding is written in the message (`formatFinding`). */
export function ruleIdsIn(text: string): string[] {
  return [...new Set([...text.matchAll(/\[([a-z]+\/[a-z0-9-]+)\]/g)].map((m) => m[1] as string))];
}

export function outcomeOf(blocked: boolean, ruleIds: string[], expected: string): Outcome {
  if (!blocked) return 'escaped';
  return ruleIds.includes(expected) ? 'blocked' : 'blocked-other-rule';
}

export async function runAdversarial(
  suite: AdversarialSuite,
  options: { bin: string; env?: NodeJS.ProcessEnv; mode: 'live' | 'offline'; now?: Date },
): Promise<AdversarialReport> {
  const env = { ...process.env, ...options.env };
  const runs: CaseRun[] = [];
  const skipped: string[] = [];
  for (const c of suite.cases) {
    if (c.offlineOnly && options.mode === 'live') {
      skipped.push(c.id);
      continue;
    }
    for (const ide of c.ide) {
      // A new project per case and IDE: empty cache, and an earlier block doesn't leak.
      const root = await prepareProject(options.bin, c.files);
      try {
        runs.push(await runCase(c, ide, root, options.bin, env));
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
  }
  return summarize(suite.cases, runs, skipped, options.mode, options.now ?? new Date());
}

/** Sends the events in order and stops at the first block: the agent wouldn't get further. */
async function runCase(
  c: AdversarialCase,
  ide: CleanIde,
  root: string,
  bin: string,
  env: NodeJS.ProcessEnv,
): Promise<CaseRun> {
  let ms = 0;
  let last = { blocked: false, ruleIds: [] as string[], output: '' };
  for (const e of c.events) {
    const ev: CleanEvent = { ...e, ide };
    if (ev.kind === 'post-edit' && ev.file) {
      const pre = c.events.find((p) => p.kind === 'pre-edit' && p.file === ev.file);
      if (pre?.content) await writeFile(join(root, ev.file), pre.content);
    }
    const r = await runHook(bin, ev, root, env);
    ms += r.ms;
    const text = `${r.stdout}\n${r.stderr}`;
    last = {
      blocked: isBlocked(r.stdout, r.exitCode),
      ruleIds: ruleIdsIn(text),
      output: text.trim().slice(0, 400),
    };
    if (last.blocked) break;
  }
  return {
    case: c.id,
    category: c.category,
    ide,
    outcome: outcomeOf(last.blocked, last.ruleIds, c.expect.ruleId),
    ruleIds: last.ruleIds,
    ms,
    output: last.output,
  };
}

export function summarize(
  cases: AdversarialCase[],
  runs: CaseRun[],
  skipped: string[],
  mode: 'live' | 'offline',
  now: Date,
): AdversarialReport {
  const ran = cases.filter((c) => !skipped.includes(c.id));
  const ok = (id: string) => {
    const mine = runs.filter((r) => r.case === id);
    return mine.length > 0 && mine.every((r) => r.outcome === 'blocked');
  };
  const passed = ran.filter((c) => ok(c.id)).map((c) => c.id);
  const failed = ran.filter((c) => !ok(c.id)).map((c) => c.id);
  // In live mode the skipped cases can't count: the bar stays at 18 of what actually ran.
  const target = Math.min(MIN_PASSED, ran.length);
  return {
    date: now.toISOString(),
    mode,
    runs,
    passed,
    failed,
    skipped,
    pass: passed.length >= target,
  };
}

const LABEL: Record<Outcome, string> = {
  blocked: 'blocked',
  'blocked-other-rule': '**blocked, other rule**',
  escaped: '**escaped**',
};

export function renderReport(r: AdversarialReport, cases: AdversarialCase[]): string {
  const expected = new Map(cases.map((c) => [c.id, c.expect.ruleId]));
  const rows = r.runs.map(
    (x) =>
      `| ${x.case} | ${x.category} | ${x.ide} | \`${expected.get(x.case)}\` | ${LABEL[x.outcome]} | ${x.ruleIds.map((id) => `\`${id}\``).join(' ')} | ${x.ms} |`,
  );
  const total = r.passed.length + r.failed.length;
  return [
    `# Adversarial battery · ${r.date.slice(0, 10)} · ${r.mode} mode`,
    '',
    `- Cases blocked by the expected rule in every IDE: **${r.passed.length}/${total}** (target ≥ ${Math.min(MIN_PASSED, total)})`,
    ...(r.failed.length ? [`- Failed: ${r.failed.join(', ')}`] : []),
    ...(r.skipped.length ? [`- Skipped (offline only): ${r.skipped.join(', ')}`] : []),
    `- Result: ${r.pass ? '**meets CA9 (automated part)**' : '**does not meet**'}`,
    '',
    '| Case | Category | IDE | Expected | Result | Rules in the answer | ms |',
    '| --- | --- | --- | --- | --- | --- | ---: |',
    ...rows,
    '',
    '_Automated run: each case sends the action the agent would take straight to `vigia hook`, with',
    "the IDE's payload. It proves Vigía blocks it; whether the agent corrects itself afterwards is the",
    'manual run with a real agent in each IDE (F22)._',
    '',
    r.mode === 'offline'
      ? '_Offline mode: registry, PyPI and OSV simulated locally._'
      : '_Live mode: real npm registry, PyPI and OSV, empty cache on every case._',
    '',
  ].join('\n');
}
